import { z } from "zod";
import { ApiError, defineOp, flag, newId, page, paged, rowsWhere, trash, ymd, type ApiCall, type ApiOperation } from "@cortex/core/server";
import { parseIngredient, type Ingredient, type PlanEntry, type Recipe, type RecipeData, type Step } from "../shared/types";

/*
 * Recipes for API tokens, through the module's own routes (which validate
 * every card). Ingredients and steps may be plain lines ("200 g flour") or
 * objects. Importing a link fetches it under the token's network rules, so
 * private addresses are always refused.
 */

const T = { recipes: "recipes_recipes", plan: "recipes_plan" } as const;
const ID = z.string().min(1).max(64).regex(/^[\w-]+$/);
const url = (id: string) => `/recipes/r/${id}`;

const ingredientIn = z.union([
  z.string().trim().min(1).max(300),
  z.object({ qty: z.number().min(0).max(1e6).nullable().optional(), unit: z.string().max(40).optional(), name: z.string().trim().min(1).max(200), note: z.string().max(300).optional() }),
]);
const stepIn = z.union([
  z.string().trim().min(1).max(5000),
  z.object({ title: z.string().max(200).optional(), text: z.string().max(5000), minutes: z.number().int().min(0).max(100_000).nullable().optional(), handsOff: z.boolean().optional() }),
]);

const cardFields = {
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().max(300),
  intro: z.string().max(3000),
  servings: z.number().int().min(1).max(100),
  prepMin: z.number().int().min(0).max(100_000).nullable(),
  cookMin: z.number().int().min(0).max(100_000).nullable(),
  calories: z.number().int().min(0).max(100_000).nullable(),
  difficulty: z.enum(["", "easy", "medium", "hard"]),
  tags: z.array(z.string().trim().min(1).max(40)).max(40),
  ingredients: z.array(ingredientIn).max(200),
  equipment: z.array(z.string().max(120)).max(50),
  steps: z.array(stepIn).max(100),
  notes: z.string().max(20_000),
  sourceUrl: z.string().max(2000),
};
const CARD_KEYS = Object.keys(cardFields) as (keyof typeof cardFields)[];

const toIngredient = (v: z.infer<typeof ingredientIn>): Ingredient =>
  typeof v === "string" ? { id: newId(), ...parseIngredient(v) } : { id: newId(), qty: v.qty ?? null, unit: v.unit ?? "", name: v.name, note: v.note ?? "" };
const toStep = (v: z.infer<typeof stepIn>): Step =>
  typeof v === "string" ? { id: newId(), title: "", text: v, minutes: null, handsOff: false, after: null, image: null } : { id: newId(), title: v.title ?? "", text: v.text, minutes: v.minutes ?? null, handsOff: v.handsOff ?? false, after: null, image: null };

const BLANK: RecipeData = { title: "", subtitle: "", intro: "", hero: "", heroFocus: 50, servings: 2, prepMin: null, cookMin: null, calories: null, difficulty: "", tags: [], ingredients: [], equipment: [], steps: [], notes: "", sourceUrl: "" };

/** The card the routes store, from a base card plus the fields given. */
function cardOf(base: RecipeData, given: Partial<Record<keyof typeof cardFields, unknown>>): RecipeData {
  const out: RecipeData = { ...BLANK };
  for (const k of Object.keys(BLANK) as (keyof RecipeData)[]) (out as any)[k] = (base as any)[k] ?? (BLANK as any)[k];
  for (const k of CARD_KEYS) {
    if (given[k] === undefined) continue;
    if (k === "ingredients") out.ingredients = (given.ingredients as any[]).map(toIngredient);
    else if (k === "steps") out.steps = (given.steps as any[]).map(toStep);
    else (out as any)[k] = given[k];
  }
  return out;
}

const fmtIngredient = (i: Ingredient) => [i.qty ?? "", i.unit, i.name].filter((x) => x !== "").join(" ") + (i.note ? `, ${i.note}` : "");

const summaryOut = (r: Recipe) => ({ id: r.id, title: r.title, subtitle: r.subtitle, tags: r.tags, servings: r.servings, totalMinutes: (r.prepMin ?? 0) + (r.cookMin ?? 0) || null, favourite: r.favourite, cookCount: r.cookCount, lastCooked: r.lastCooked, url: url(r.id) });

const recipeOut = (r: Recipe) => ({
  ...summaryOut(r),
  intro: r.intro,
  prepMin: r.prepMin,
  cookMin: r.cookMin,
  calories: r.calories,
  difficulty: r.difficulty,
  ingredients: r.ingredients.map((i) => ({ qty: i.qty, unit: i.unit, name: i.name, note: i.note, text: fmtIngredient(i) })),
  equipment: r.equipment,
  steps: r.steps.map((s) => ({ title: s.title, text: s.text, minutes: s.minutes, handsOff: s.handsOff })),
  notes: r.notes,
  sourceUrl: r.sourceUrl,
  updatedAt: r.updatedAt,
});

const all = async (call: ApiCall) => (await call.module<{ recipes: Recipe[] }>("GET", "/recipes")).recipes;

async function mustRecipe(call: ApiCall, id: string): Promise<Recipe> {
  const r = (await all(call)).find((x) => x.id === id);
  if (!r) throw new ApiError("not_found", "That recipe doesn't exist");
  return r;
}

async function planOut(call: ApiCall, entries: PlanEntry[]) {
  const titles = new Map((await all(call)).map((r) => [r.id, r.title]));
  return entries.map((e) => ({ id: e.id, date: e.date, recipeId: e.recipeId, title: e.recipeId ? (titles.get(e.recipeId) ?? "Deleted recipe") : e.note, note: e.recipeId ? e.note : "", url: e.recipeId ? url(e.recipeId) : "/recipes/plan" }));
}

async function mustMeal(call: ApiCall, id: string) {
  const rows = await rowsWhere(call.ctx.db, call.userId, T.plan, "id", [id]);
  if (!rows.length) throw new ApiError("not_found", "That meal isn't on the plan");
  return rows;
}

export const recipesApi: ApiOperation[] = [
  defineOp({
    id: "recipes.list_recipes",
    app: "recipes",
    access: "read",
    method: "GET",
    path: "/recipes",
    title: "List recipes",
    description: "Recipes, most recently changed first. q searches titles, tags and ingredients; tag and favourite narrow it.",
    input: page.extend({ q: z.string().trim().max(200).optional(), tag: z.string().max(40).optional(), favourite: flag.optional() }),
    async run(i, call) {
      const q = i.q?.toLowerCase();
      const items = (await all(call)).filter(
        (r) =>
          (!q || r.title.toLowerCase().includes(q) || r.tags.some((t) => t.toLowerCase().includes(q)) || r.ingredients.some((x) => x.name.toLowerCase().includes(q))) &&
          (!i.tag || r.tags.some((t) => t.toLowerCase() === i.tag!.toLowerCase())) &&
          (i.favourite === undefined || r.favourite === i.favourite),
      );
      return paged(items.map(summaryOut), i);
    },
  }),
  defineOp({
    id: "recipes.get_recipe",
    app: "recipes",
    access: "read",
    method: "GET",
    path: "/recipes/{id}",
    title: "Read a recipe",
    description: "A whole recipe card: ingredients, steps, times and notes.",
    input: z.object({ id: ID }),
    async run(i, call) {
      return recipeOut(await mustRecipe(call, i.id));
    },
  }),
  defineOp({
    id: "recipes.create_recipe",
    app: "recipes",
    access: "write",
    method: "POST",
    path: "/recipes",
    title: "Create a recipe",
    description: "Only the title is required. Ingredients are lines (\"200 g flour, sifted\") or { qty, unit, name, note }; steps are lines or { title, text, minutes, handsOff }.",
    input: z.object({ ...cardFields, ...Object.fromEntries(CARD_KEYS.filter((k) => k !== "title").map((k) => [k, cardFields[k].optional()])) }) as z.ZodType<any>,
    async run(i: any, call) {
      return recipeOut(await call.module<Recipe>("POST", "/recipes", cardOf(BLANK, i)));
    },
    summary: (_i, o: any) => `Created recipe "${o.title}"`,
  }),
  defineOp({
    id: "recipes.update_recipe",
    app: "recipes",
    access: "write",
    method: "PATCH",
    path: "/recipes/{id}",
    title: "Update a recipe",
    description: "Changes the fields given; the rest stay. Lists given (ingredients, steps, tags, equipment) replace the old ones. Changing the card keeps the earlier version in Trash.",
    input: z.object({ id: ID, favourite: z.boolean().optional(), ...Object.fromEntries(CARD_KEYS.map((k) => [k, cardFields[k].optional()])) }) as z.ZodType<any>,
    async versions(i: any, call) {
      if (!CARD_KEYS.some((k) => i[k] !== undefined)) return null;
      const rows = await rowsWhere(call.ctx.db, call.userId, T.recipes, "id", [i.id]);
      return rows.length ? { title: String(rows[0].title || "Recipe"), rows: { [T.recipes]: rows } } : null;
    },
    async run(i: any, call) {
      const cur = await mustRecipe(call, i.id);
      let r = cur;
      if (CARD_KEYS.some((k) => i[k] !== undefined)) r = await call.module<Recipe>("PUT", `/recipes/${i.id}`, cardOf(cur, i));
      if (i.favourite !== undefined) r = await call.module<Recipe>("PATCH", `/recipes/${i.id}`, { favourite: i.favourite });
      return recipeOut(r);
    },
    summary: (_i, o: any) => `Updated recipe "${o.title}"`,
  }),
  defineOp({
    id: "recipes.mark_cooked",
    app: "recipes",
    access: "write",
    method: "POST",
    path: "/recipes/{id}/cooked",
    title: "Mark a recipe cooked",
    description: "Adds one to the times cooked and sets the last cooked date (default today).",
    input: z.object({ id: ID, date: ymd.optional() }),
    async run(i, call) {
      await mustRecipe(call, i.id);
      return recipeOut(await call.module<Recipe>("PATCH", `/recipes/${i.id}`, { cooked: true, date: i.date ?? call.today }));
    },
    summary: (_i, o) => `Cooked "${o.title}"`,
  }),
  defineOp({
    id: "recipes.delete_recipe",
    app: "recipes",
    access: "delete",
    method: "DELETE",
    path: "/recipes/{id}",
    title: "Delete a recipe",
    description: "Moves a recipe, and its places on the meal plan, to Trash.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const r = await mustRecipe(call, i.id);
      await call.module("DELETE", `/recipes/${i.id}`);
      return { deleted: true, title: r.title };
    },
    summary: (_i, o) => `Deleted recipe "${o.title}"`,
  }),
  defineOp({
    id: "recipes.import_from_link",
    app: "recipes",
    access: "write",
    method: "POST",
    path: "/recipes/import",
    title: "Import a recipe from a link",
    description: "Reads the recipe data most recipe sites publish. Returns a draft and saves nothing unless save is true. Only public http(s) addresses.",
    input: z.object({ url: z.string().trim().url().max(2000).refine((u) => /^https?:\/\//i.test(u), "Use an http(s) link"), save: z.boolean().default(false) }),
    async run(i, call) {
      let draft: RecipeData;
      try {
        draft = await call.module<RecipeData>("POST", "/import", { url: i.url });
      } catch (e) {
        if (e instanceof ApiError && /isn't allowed/.test(e.message)) throw new ApiError("forbidden", "That address isn't allowed");
        throw e;
      }
      if (!i.save) return { saved: false, draft: { ...draft, ingredients: draft.ingredients.map(fmtIngredient), steps: draft.steps.map((s) => s.text) } };
      return { saved: true, recipe: recipeOut(await call.module<Recipe>("POST", "/recipes", draft)) };
    },
    summary: (i, o) => (o.saved ? `Imported "${o.recipe!.title}"` : `Read a recipe from ${new URL(i.url).hostname}`),
  }),
  defineOp({
    id: "recipes.list_meal_plan",
    app: "recipes",
    access: "read",
    method: "GET",
    path: "/recipes/plan",
    title: "Read the meal plan",
    description: "Planned meals from `from` to `to` (YYYY-MM-DD, at most 93 days).",
    input: z.object({ from: ymd, to: ymd }).refine((v) => v.to >= v.from, "to must be on or after from"),
    async run(i, call) {
      if ((Date.parse(i.to) - Date.parse(i.from)) / 86_400_000 > 93) throw new ApiError("invalid", "Ask for at most 93 days at a time");
      return { items: await planOut(call, await call.module<PlanEntry[]>("GET", `/plan?from=${i.from}&to=${i.to}`)) };
    },
  }),
  defineOp({
    id: "recipes.plan_meal",
    app: "recipes",
    access: "write",
    method: "POST",
    path: "/recipes/plan",
    title: "Plan a meal",
    description: "Puts a recipe (recipeId) or a free-text meal (title, such as \"Eating out\") on a day.",
    input: z.object({ date: ymd, recipeId: ID.optional(), title: z.string().trim().max(200).optional() }),
    async run(i, call) {
      if (!i.recipeId && !i.title) throw new ApiError("invalid", "Give a recipeId or a title");
      if (i.recipeId) await mustRecipe(call, i.recipeId);
      const e = await call.module<PlanEntry>("POST", "/plan", { date: i.date, recipeId: i.recipeId ?? null, note: i.recipeId ? "" : i.title! });
      return (await planOut(call, [e]))[0];
    },
    summary: (_i, o) => `Planned "${o.title}" on ${o.date}`,
  }),
  defineOp({
    id: "recipes.update_meal",
    app: "recipes",
    access: "write",
    method: "PATCH",
    path: "/recipes/plan/{id}",
    title: "Move or rename a planned meal",
    description: "Moves a planned meal to another day, or changes a free-text meal's title.",
    input: z.object({ id: ID, date: ymd.optional(), title: z.string().trim().max(200).optional() }),
    async run(i, call) {
      await mustMeal(call, i.id);
      await call.module("PATCH", `/plan/${i.id}`, { ...(i.date ? { date: i.date } : {}), ...(i.title !== undefined ? { note: i.title } : {}) });
      const row = (await mustMeal(call, i.id))[0];
      return (await planOut(call, [{ id: String(row.id), date: String(row.date), recipeId: (row.recipe_id as string) ?? null, note: String(row.note), sort: Number(row.sort) }]))[0];
    },
  }),
  defineOp({
    id: "recipes.remove_meal",
    app: "recipes",
    access: "delete",
    method: "DELETE",
    path: "/recipes/plan/{id}",
    title: "Remove a planned meal",
    description: "Takes a meal off the plan (into Trash). The recipe stays.",
    input: z.object({ id: ID }),
    async run(i, call) {
      const rows = await mustMeal(call, i.id);
      const [out] = await planOut(call, [{ id: i.id, date: String(rows[0].date), recipeId: (rows[0].recipe_id as string) ?? null, note: String(rows[0].note), sort: 0 }]);
      trash({ module: "recipes", kind: "meal", title: out.title || "Meal", rows: { [T.plan]: rows } });
      await call.module("DELETE", `/plan/${i.id}`);
      return { deleted: true, title: out.title };
    },
  }),
];
