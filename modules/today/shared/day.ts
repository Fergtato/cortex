import type { AgendaItem } from "@cortex/core/server";
import { DEFAULT_HIDDEN, TODAY_SOURCES, type TodayData, type TodayPrefs } from "./types";

/** Source ids to show: every Today source, minus hidden ones (defaults if unset) and apps turned off. */
export function shownSources(prefs: TodayPrefs | undefined, disabled: string[]): string[] {
  const hidden = new Set(Array.isArray(prefs?.hidden) ? prefs.hidden : DEFAULT_HIDDEN);
  return TODAY_SOURCES.map((s) => s.id as string).filter((id) => !hidden.has(id) && !disabled.includes(id));
}

const ORDER = new Map<string, number>(TODAY_SOURCES.map((s, i) => [s.id, i]));
const rank = (s: string) => ORDER.get(s) ?? ORDER.size;

/** Overdue order: newest first, then title. */
export function sortOverdue(items: AgendaItem[]): AgendaItem[] {
  return [...items].sort((a, b) => (a.date === b.date ? a.title.localeCompare(b.title) : a.date < b.date ? 1 : -1));
}

/** The day's order: timed by time, then untimed by app (TODAY_SOURCES), then open before done, then title. */
export function sortDay(items: AgendaItem[]): AgendaItem[] {
  return [...items].sort((a, b) => {
    const ta = a.time || "";
    const tb = b.time || "";
    if (!!ta !== !!tb) return ta ? -1 : 1;
    if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
    if (!ta && rank(a.source) !== rank(b.source)) return rank(a.source) - rank(b.source);
    if (!!a.done !== !!b.done) return a.done ? 1 : -1;
    return a.title.localeCompare(b.title);
  });
}

/** Splits a day's agenda: open things from before `today` are overdue; the rest is ordered for the page. */
export function buildDay(all: AgendaItem[], today: string): TodayData {
  return {
    date: today,
    overdue: sortOverdue(all.filter((a) => a.date < today && !a.done)),
    items: sortDay(all.filter((a) => a.date >= today)),
  };
}
