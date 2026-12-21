import type { TriggerDef } from "@cortex/core/server";

/* Recipes in Flows: events fired when a meal is cooked or planned. */

export const recipesTriggers: TriggerDef[] = [
  {
    type: "recipes.meal_cooked",
    label: "Meal cooked",
    phrase: "a meal is cooked",
    description: "You mark a recipe as cooked.",
    outputs: [
      { key: "title", label: "Recipe", type: "text" },
      { key: "date", label: "Cooked on", type: "date" },
      { key: "cookCount", label: "Times cooked", type: "number" },
      { key: "url", label: "Link", type: "text" },
      { key: "recipeId", label: "Recipe id", type: "text" },
    ],
  },
  {
    type: "recipes.meal_planned",
    label: "Meal planned",
    phrase: "a meal is planned",
    description: "You add a recipe or a note to the week plan.",
    outputs: [
      { key: "title", label: "Meal", type: "text" },
      { key: "date", label: "Planned for", type: "date" },
      { key: "note", label: "Note", type: "text" },
      { key: "url", label: "Link", type: "text" },
      { key: "recipeId", label: "Recipe id", type: "text" },
    ],
  },
];
