import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useModulePrefs, useOnRestored, useSettings } from "@cortex/core";
import { dateLocale } from "@cortex/ui";
import { wearStats, type Item, type ItemData, type Laundry, type Outfit, type OutfitData, type Plan, type Trip, type Wardrobe, type Wear } from "../shared/types";

/*
 * The whole wardrobe loads in one request and every view filters it in the
 * browser. Writes go to the API and then update the cached wardrobe, so the
 * page doesn't wait for a refetch.
 */

export const KEY = ["outfits", "wardrobe"] as const;
const O = "/outfits";

export function useWardrobe() {
  const qc = useQueryClient();
  useOnRestored("outfits", () => void qc.invalidateQueries({ queryKey: KEY }));
  return useQuery({ queryKey: KEY, queryFn: () => api<Wardrobe>(`${O}/wardrobe`), staleTime: 60_000 });
}

const EMPTY: Wardrobe = { items: [], outfits: [], wears: [], plans: [], trips: [] };

/** The wardrobe plus lookups and wear stats, recomputed only when it changes. */
export function useCloset() {
  const q = useWardrobe();
  const w = q.data ?? EMPTY;
  const derived = useMemo(() => {
    const itemById = new Map(w.items.map((i) => [i.id, i]));
    const outfitById = new Map(w.outfits.map((o) => [o.id, o]));
    const stats = wearStats(w.wears);
    const tags = new Map<string, number>();
    for (const o of w.outfits) for (const t of o.tags) tags.set(t, (tags.get(t) ?? 0) + 1);
    return { itemById, outfitById, stats, tags: [...tags.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])) };
  }, [w]);
  return { ...w, ...derived, loaded: q.isSuccess, error: q.error as Error | null };
}

export function useOutfitActions() {
  const qc = useQueryClient();
  const patchCache = (fn: (w: Wardrobe) => Wardrobe) => qc.setQueryData<Wardrobe>(KEY, (w) => (w ? fn(w) : w));
  const swap = <T extends { id: string }>(list: T[], next: T) => (list.some((x) => x.id === next.id) ? list.map((x) => (x.id === next.id ? next : x)) : [...list, next]);
  const drop = <T extends { id: string }>(list: T[], id: string) => list.filter((x) => x.id !== id);
  const refetch = () => qc.invalidateQueries({ queryKey: KEY });

  return {
    createItem: async (data: Partial<ItemData>, favourite = false) => {
      const item = await api<Item>(`${O}/items`, { method: "POST", json: { data, favourite } });
      patchCache((w) => ({ ...w, items: swap(w.items, item) }));
      return item;
    },
    updateItem: async (id: string, patch: Partial<ItemData> & { favourite?: boolean }) => {
      // Shown at once; the server's copy replaces it.
      patchCache((w) => ({ ...w, items: w.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
      try {
        const item = await api<Item>(`${O}/items/${id}`, { method: "PATCH", json: patch });
        patchCache((w) => ({ ...w, items: swap(w.items, item) }));
        return item;
      } catch (e) {
        void refetch();
        throw e;
      }
    },
    deleteItem: async (id: string) => {
      await api(`${O}/items/${id}`, { method: "DELETE" });
      patchCache((w) => ({ ...w, items: drop(w.items, id) }));
    },
    setLaundry: async (ids: string[], laundry: Laundry) => {
      patchCache((w) => ({ ...w, items: w.items.map((i) => (ids.includes(i.id) ? { ...i, laundry } : i)) }));
      await api(`${O}/items/laundry`, { method: "POST", json: { ids, laundry } }).catch((e) => {
        void refetch();
        throw e;
      });
    },
    createOutfit: async (data: Partial<OutfitData>, favourite = false) => {
      const o = await api<Outfit>(`${O}/outfits`, { method: "POST", json: { data, favourite } });
      patchCache((w) => ({ ...w, outfits: swap(w.outfits, o) }));
      return o;
    },
    updateOutfit: async (id: string, patch: Partial<OutfitData> & { favourite?: boolean }) => {
      patchCache((w) => ({ ...w, outfits: w.outfits.map((o) => (o.id === id ? { ...o, ...patch } : o)) }));
      try {
        const o = await api<Outfit>(`${O}/outfits/${id}`, { method: "PATCH", json: patch });
        patchCache((w) => ({ ...w, outfits: swap(w.outfits, o) }));
        return o;
      } catch (e) {
        void refetch();
        throw e;
      }
    },
    deleteOutfit: async (id: string) => {
      await api(`${O}/outfits/${id}`, { method: "DELETE" });
      patchCache((w) => ({ ...w, outfits: drop(w.outfits, id), plans: w.plans.filter((p) => p.outfitId !== id) }));
    },
    wear: async (input: { date: string; outfitId?: string | null; itemIds?: string[]; note?: string }) => {
      const wear = await api<Wear>(`${O}/wears`, { method: "POST", json: input });
      patchCache((w) => ({ ...w, wears: [wear, ...w.wears].sort((a, b) => b.date.localeCompare(a.date)) }));
      return wear;
    },
    unwear: async (id: string) => {
      await api(`${O}/wears/${id}`, { method: "DELETE" });
      patchCache((w) => ({ ...w, wears: drop(w.wears, id) }));
    },
    plan: async (input: { date: string; outfitId?: string | null; note?: string }) => {
      const p = await api<Plan>(`${O}/plans`, { method: "POST", json: input });
      patchCache((w) => ({ ...w, plans: [...w.plans, p].sort((a, b) => a.date.localeCompare(b.date)) }));
      return p;
    },
    updatePlan: async (id: string, patch: Partial<Omit<Plan, "id">>) => {
      const p = await api<Plan>(`${O}/plans/${id}`, { method: "PATCH", json: patch });
      patchCache((w) => ({ ...w, plans: swap(w.plans, p).sort((a, b) => a.date.localeCompare(b.date)) }));
    },
    deletePlan: async (id: string) => {
      await api(`${O}/plans/${id}`, { method: "DELETE" });
      patchCache((w) => ({ ...w, plans: drop(w.plans, id) }));
    },
    wearPlan: async (id: string) => {
      const wear = await api<Wear>(`${O}/plans/${id}/wear`, { method: "POST" });
      patchCache((w) => ({ ...w, plans: drop(w.plans, id), wears: [wear, ...w.wears].sort((a, b) => b.date.localeCompare(a.date)) }));
    },
    createTrip: async (input: Omit<Trip, "id">) => {
      const t = await api<Trip>(`${O}/trips`, { method: "POST", json: input });
      patchCache((w) => ({ ...w, trips: swap(w.trips, t) }));
      return t;
    },
    updateTrip: async (id: string, patch: Partial<Omit<Trip, "id">>) => {
      patchCache((w) => ({ ...w, trips: w.trips.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
      try {
        const t = await api<Trip>(`${O}/trips/${id}`, { method: "PATCH", json: patch });
        patchCache((w) => ({ ...w, trips: swap(w.trips, t) }));
      } catch (e) {
        void refetch();
        throw e;
      }
    },
    deleteTrip: async (id: string) => {
      await api(`${O}/trips/${id}`, { method: "DELETE" });
      patchCache((w) => ({ ...w, trips: drop(w.trips, id) }));
    },
  };
}

/** Today as a local YYYY-MM-DD. */
export function today(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** "Today", "Yesterday", "Tomorrow", else "Mon 22 Dec" (with the year when it isn't this year). */
export function dayLabel(date: string, ref = today()): string {
  if (date === ref) return "Today";
  if (date === today(-1)) return "Yesterday";
  if (date === today(1)) return "Tomorrow";
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(y, m - 1, d);
  return t.toLocaleDateString(dateLocale(), { weekday: "short", day: "numeric", month: "short", ...(String(y) !== ref.slice(0, 4) ? { year: "numeric" } : {}) }).replace(/,/g, "");
}

/** For running text: "today", "yesterday", "tomorrow", else "on Mon 22 Dec". */
export function dayPhrase(date: string): string {
  const l = dayLabel(date);
  return l === "Today" || l === "Yesterday" || l === "Tomorrow" ? l.toLowerCase() : `on ${l}`;
}

export interface OutfitsPrefs extends Record<string, unknown> {
  currency: string;
  /** Wearing something puts its items in the wash. */
  wearToWash: boolean;
}

/** Outfits' prefs; the currency defaults to Finance's, else euro. */
export function usePrefs() {
  const { settings } = useSettings();
  const finance = settings.modules?.finance as { baseCurrency?: string } | undefined;
  return useModulePrefs<OutfitsPrefs>("outfits", { currency: finance?.baseCurrency || "EUR", wearToWash: false });
}

const digitsOf = (currency: string) => {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
};

export function formatPrice(minor: number | null | undefined, currency: string): string {
  if (minor === null || minor === undefined) return "";
  const digits = digitsOf(currency);
  try {
    return new Intl.NumberFormat(dateLocale(), { style: "currency", currency, minimumFractionDigits: minor % 10 ** digits ? digits : 0, maximumFractionDigits: digits }).format(minor / 10 ** digits);
  } catch {
    return `${(minor / 10 ** digits).toFixed(digits)} ${currency}`;
  }
}

/** "24.99" → 2499 (in the currency's minor units); "" → null; NaN → undefined (invalid). */
export function parsePrice(text: string, currency: string): number | null | undefined {
  const t = text.trim().replace(/[^\d.,-]/g, "");
  if (!t) return null;
  // Accept "24,99" and "1.234,50" as well as "1,234.50".
  const lastSep = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  const whole = lastSep >= 0 && t.length - lastSep - 1 <= 2 ? t.slice(0, lastSep).replace(/[.,]/g, "") + "." + t.slice(lastSep + 1) : t.replace(/[.,]/g, "");
  const n = Number(whole);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.round(n * 10 ** digitsOf(currency));
}

export function priceText(minor: number | null, currency: string): string {
  if (minor === null) return "";
  const digits = digitsOf(currency);
  return (minor / 10 ** digits).toFixed(minor % 10 ** digits ? digits : 0);
}
