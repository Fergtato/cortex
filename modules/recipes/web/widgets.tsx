import { useMemo } from "react";
import { boolConf, oneOf, SettingSegmented, SettingSelect, SettingToggle, strConf, useRouter, useWidgetChrome, useWidgetSize, useWidgetTitle, WidgetEmpty, WidgetHeader, WidgetSkeleton, type WidgetProps } from "@cortex/core";
import "./recipes.css";
import "./widgets.css";
import { formatMinutes, totalMinutes, type Recipe } from "../shared/types";
import { Hero } from "./hero";
import { recipePath } from "./components";
import { addDays, today, usePlan, useRecipeMap, useRecipes, weekStart } from "./data";
import { dateLocale } from "@cortex/ui";

/* Recipes widgets for Home dashboards: tonight's meal and the week's plan. */

/* ----------------------------------------------------------------- Week */

export function WeekWidget({ widget }: WidgetProps) {
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  const from = oneOf(widget.config, "from", ["monday", "today"] as const);
  const hidePast = boolConf(widget.config, "hidePast", false);
  const now = today();
  const start = from === "today" ? now : weekStart(now);
  const plan = usePlan(start, addDays(start, 6));
  const recipes = useRecipeMap();
  const { width, height } = useWidgetSize();
  const showHead = useWidgetTitle("x") !== null;
  // Each day needs ~30px; when short, keep today and the days after it.
  const fit = Math.max(1, Math.floor(((height || 300) - (showHead ? 36 : 8) - 8) / 30));
  let days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  if (hidePast) days = days.filter((d) => d >= now);
  if (days.length > fit) days = days.filter((d) => d >= now).slice(0, fit);
  const across = width >= 640 && height >= 150;
  const open = (r: Recipe) => !preview && navigate(recipePath(r));
  if (!plan.data) return <WidgetSkeleton />;
  const planned = (plan.data ?? []).length;
  return (
    <>
      <WidgetHeader title={from === "today" ? "Next 7 days" : "This week's meals"} to="/recipes" meta={planned ? `${planned} planned` : undefined} />
      <ul className={`rcw-week${across ? " rcw-week--across" : ""}`} style={across ? { gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` } : undefined}>
        {days.map((d) => {
          const items = plan.data.filter((e) => e.date === d).sort((a, b) => a.sort - b.sort);
          return (
            <li key={d} className={d === now ? "is-today" : d < now ? "is-past" : undefined}>
              <span className="rcw-week__day">{new Date(`${d}T00:00:00`).toLocaleDateString(dateLocale(), { weekday: "short" })}</span>
              <span className="rcw-week__meals">
                {items.length ? (
                  items.map((e) => {
                    const r = e.recipeId ? recipes.get(e.recipeId) : null;
                    return r ? (
                      <button key={e.id} type="button" className="rcw-week__meal" onClick={() => open(r)}>
                        {across && <Hero hero={r.hero} focus={r.heroFocus} className="rcw-week__pic" />}
                        <span>{r.title}</span>
                      </button>
                    ) : (
                      <span key={e.id} className="rcw-week__note">
                        {e.note}
                      </span>
                    );
                  })
                ) : (
                  <span className="rcw-week__none">Nothing planned</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function WeekConfig({ widget, dash }: WidgetProps) {
  return (
    <>
      <SettingSegmented label="Start from" value={oneOf(widget.config, "from", ["monday", "today"] as const)} onChange={(v) => dash.patchWidget(widget.id, { from: v })} options={[{ value: "monday", label: "Monday" }, { value: "today", label: "Today" }]} />
      <SettingToggle label="Hide past days" checked={boolConf(widget.config, "hidePast", false)} onChange={(v) => dash.patchWidget(widget.id, { hidePast: v })} />
    </>
  );
}

/* -------------------------------------------------------------- Tonight */

const FALLBACKS = ["favourite", "any", "none"] as const;

/** A stable pick for the day: the same suggestion all day, a new one tomorrow. */
function dailyPick<T>(pool: T[], d: string, salt = 0): T | null {
  return pool.length ? pool[(Number(d.replace(/-/g, "")) + salt) % pool.length]! : null;
}

export function TonightWidget({ widget }: WidgetProps) {
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  const mode = oneOf(widget.config, "mode", ["tonight", "daily"] as const);
  const fallback = oneOf(widget.config, "fallback", FALLBACKS);
  const tag = strConf(widget.config, "tag");
  const photo = boolConf(widget.config, "photo", true);
  const d = today();
  const plan = usePlan(d, d);
  const map = useRecipeMap();
  const all = useRecipes().data?.recipes;
  const { width, height } = useWidgetSize();
  const planned = mode === "tonight" ? (plan.data ?? []).map((e) => (e.recipeId ? map.get(e.recipeId) : null)).find(Boolean) : null;
  const idea = useMemo(() => {
    if (!all) return null;
    const tagged = tag ? all.filter((r) => r.tags.includes(tag)) : all;
    if (mode === "daily") return dailyPick(tagged, d, 7);
    if (fallback === "none") return null;
    const favs = tagged.filter((r) => r.favourite);
    return dailyPick(fallback === "favourite" && favs.length ? favs : tagged, d);
  }, [all, tag, mode, fallback, d]);
  const label = mode === "daily" ? "Recipe of the day" : planned ? "Tonight" : "Idea for tonight";
  const title = useWidgetTitle(label);
  if (!all || (mode === "tonight" && !plan.data)) return <WidgetSkeleton />;
  const r = planned ?? idea;
  if (!r)
    return (
      <>
        <WidgetHeader title={label} to="/recipes" />
        <WidgetEmpty icon="pot" title={all.length ? "Nothing planned tonight" : "No recipes yet"} hint={all.length ? "Plan a meal for today in Recipes." : "Add or import a recipe to get ideas here."} />
      </>
    );
  const meta = [formatMinutes(totalMinutes(r)), r.servings ? `Serves ${r.servings}` : ""].filter(Boolean).join(" · ");
  // Wide boxes put the photo beside the text; tall ones put it behind.
  const side = photo && width >= height * 1.5 && width >= 320;
  const behind = photo && !side && height >= 150;
  return (
    <button type="button" className={`rcw-tonight${side ? " rcw-tonight--side" : ""}${behind ? " rcw-tonight--behind" : ""}`} onClick={() => !preview && navigate(recipePath(r))}>
      {(side || behind) && <Hero hero={r.hero} focus={r.heroFocus} className="rcw-tonight__pic" />}
      <span className="rcw-tonight__body">
        {title && <span className="rcw-tonight__label">{title}</span>}
        <span className="rcw-tonight__title">{r.title}</span>
        {meta && <span className="rcw-tonight__meta">{meta}</span>}
      </span>
    </button>
  );
}

export function TonightConfig({ widget, dash }: WidgetProps) {
  const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
  const all = useRecipes().data?.recipes ?? [];
  const tags = [...new Set(all.flatMap((r) => r.tags))].sort();
  const mode = oneOf(widget.config, "mode", ["tonight", "daily"] as const);
  return (
    <>
      <SettingSegmented label="Show" value={mode} onChange={(v) => set({ mode: v })} options={[{ value: "tonight", label: "Tonight's plan" }, { value: "daily", label: "Recipe of the day" }]} />
      {mode === "tonight" && <SettingSelect label="When nothing is planned" value={oneOf(widget.config, "fallback", FALLBACKS)} onChange={(v) => set({ fallback: v })} options={[{ value: "favourite", label: "Suggest a favourite" }, { value: "any", label: "Suggest any recipe" }, { value: "none", label: "Show nothing planned" }]} />}
      <SettingSelect label="Suggest from" value={strConf(widget.config, "tag")} onChange={(v) => set({ tag: v })} options={[{ value: "", label: "All recipes" }, ...tags.map((t) => ({ value: t, label: t }))]} />
      <SettingToggle label="Photo" checked={boolConf(widget.config, "photo", true)} onChange={(v) => set({ photo: v })} />
    </>
  );
}
