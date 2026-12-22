import type { MediaType } from "../shared/types";
import { dateLocale } from "@cortex/ui";

/* Date and length formatting shared by Watchlist's pages. Dates are TMDB's YYYY-MM-DD. */

export const todayIso = () => new Date().toISOString().slice(0, 10);

const asDate = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`);

/** "3 Mar 2024". */
export const fmtDate = (d: string | null | undefined) => (d ? asDate(d).toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" }) : "TBA");

/** "3 Mar" this year, "3 Mar 2024" otherwise. */
export const fmtDateShort = (d: string) => {
  const date = asDate(d);
  return date.toLocaleDateString(dateLocale(), date.getFullYear() === new Date().getFullYear() ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
};

/** "1h 47m", "45m". */
export const fmtRuntime = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60 ? `${m % 60}m` : ""}`.trim() : `${m}m`);

/** "Released 3 Mar 2024", "Out 14 Jun 2027", "First aired 2 Oct 2019", "Premieres …", or "Release date TBA". */
export function releaseLabel(mediaType: MediaType, date: string): string {
  if (!date) return "Release date TBA";
  const future = date > todayIso();
  if (mediaType === "tv") return `${future ? "Premieres" : "First aired"} ${fmtDate(date)}`;
  return `${future ? "Out" : "Released"} ${fmtDate(date)}`;
}

/** Whole days from today to `d` (negative = past). */
export const daysUntil = (d: string) => Math.round((asDate(d).getTime() - asDate(todayIso()).getTime()) / 86_400_000);

/** "Today", "Yesterday", "3 days ago", "2 weeks ago", else the date. For ISO times. */
export function ago(iso: string | null): string {
  if (!iso) return "";
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return fmtDateShort(iso.slice(0, 10));
}
