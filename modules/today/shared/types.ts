import type { AgendaItem } from "@cortex/core/server";

/** The apps Today can show, in display order, with the label each goes by. */
export const TODAY_SOURCES = [
  { id: "calendar", label: "Events" },
  { id: "lists", label: "Lists" },
  { id: "health", label: "Health" },
  { id: "recipes", label: "Meals" },
  { id: "outfits", label: "Outfits" },
  { id: "projects", label: "Deadlines" },
  { id: "finance", label: "Payments" },
  { id: "watchlist", label: "Releases" },
] as const;

/** Off until the person turns them on. */
export const DEFAULT_HIDDEN: string[] = ["finance", "watchlist"];

/** `UserSettings.modules.today`. */
export interface TodayPrefs {
  /** Source ids not shown; undefined means `DEFAULT_HIDDEN`. */
  hidden?: string[];
  /** The list quick add puts to-dos on. */
  listId?: string;
}

export interface TodayData {
  date: string;
  /** Open things from earlier days, newest first. */
  overdue: AgendaItem[];
  /** Today: timed by time, then untimed by app. */
  items: AgendaItem[];
}
