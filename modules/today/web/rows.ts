import type { AgendaItem } from "@cortex/core/server";
import { dateLocale } from "@cortex/ui/dates";

/* Today's pure pieces: wording and the untick rule. */

const DAY_MS = 86_400_000;
const dayMs = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));

/** A local `YYYY-MM-DD`. */
export function localDay(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDays(day: string, n: number): string {
  return new Date(dayMs(day) + n * DAY_MS).toISOString().slice(0, 10);
}

/** How long ago an overdue item was due: "Yesterday", "3 days ago", then the date. */
export function overdueLabel(date: string, today: string): string {
  const days = Math.round((dayMs(today) - dayMs(date)) / DAY_MS);
  if (days <= 1) return "Yesterday";
  if (days <= 6) return `${days} days ago`;
  return new Date(dayMs(date)).toLocaleDateString(dateLocale(), { day: "numeric", month: "short", timeZone: "UTC" });
}

/**
 * How to undo a tick. A repeating to-do was moved to its next date and left
 * open (`repeated` in Lists' response), so undoing moves it back to the date
 * it had; anything else is unticked.
 */
export function undoTick(item: AgendaItem, response: unknown): { complete: boolean; moveTo?: string } {
  const repeated = !!response && typeof response === "object" && (response as { repeated?: unknown }).repeated === true;
  return repeated && item.move ? { complete: false, moveTo: item.date } : { complete: true };
}

export function captureLine(n: number): string | null {
  if (!n) return null;
  return `${n} capture${n === 1 ? "" : "s"} to sort`;
}

/**
 * What the page shows. A refresh that fails after a day has loaded keeps
 * that day on screen ("stale": a short line says so) instead of the error.
 */
export function pageState(q: { isPending: boolean; isError: boolean; hasData: boolean }): "loading" | "error" | "stale" | "ready" {
  if (q.hasData) return q.isError ? "stale" : "ready";
  if (q.isError) return "error";
  return "loading";
}
