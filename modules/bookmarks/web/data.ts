import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useModulePrefs, useOnRestored } from "@cortex/core";
import type { Bookmark, Capabilities, Category, CopyMode, Unfurled } from "../shared/types";

/* Bookmarks data: TanStack queries under ["bookmarks", …]. The whole library loads at once; filters run here. */

export const KEY = ["bookmarks"] as const;
const B = "/bookmarks";
export const BASE = "/bookmarks";

export interface Library {
  items: Bookmark[];
  categories: Category[];
}

const busy = (lib: Library | undefined) => !!lib?.items.some((i) => i.copy && (i.copy.status === "queued" || i.copy.status === "saving"));

export function useLibrary() {
  const qc = useQueryClient();
  useOnRestored("bookmarks", () => void qc.invalidateQueries({ queryKey: KEY }));
  return useQuery({
    queryKey: [...KEY, "library"],
    queryFn: () => api<Library>(`${B}/library`),
    // poll while a copy is on its way, so progress and "done" show up by themselves
    refetchInterval: (q) => (busy(q.state.data) ? 1500 : false),
  });
}

export function useCapabilities() {
  return useQuery({ queryKey: [...KEY, "caps"], queryFn: () => api<Capabilities>(`${B}/capabilities`), staleTime: 5 * 60_000 });
}

/** Items by id, categories by id, and every tag with its count. */
export function useIndex() {
  const q = useLibrary();
  return useMemo(() => {
    const items = q.data?.items ?? [];
    const categories = q.data?.categories ?? [];
    const byId = new Map(items.map((i) => [i.id, i]));
    const catById = new Map(categories.map((c) => [c.id, c]));
    const tagCounts = new Map<string, number>();
    for (const i of items) for (const t of i.tags) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    const tags = [...tagCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { items, categories, byId, catById, tags, loaded: q.isSuccess, error: q.isError, query: q };
  }, [q.data, q.isSuccess, q.isError, q]);
}

export interface Prefs extends Record<string, unknown> {
  view: "grid" | "list";
  size: "s" | "m" | "l";
  autoCopy: boolean;
  showDesc: boolean;
  /** Grid cards: details on the picture when you hover (overlay), or below it (footer). */
  cardStyle: "overlay" | "footer";
}
export const DEFAULT_PREFS: Prefs = { view: "grid", size: "m", autoCopy: false, showDesc: true, cardStyle: "overlay" };
export const usePrefs = () => useModulePrefs<Prefs>("bookmarks", DEFAULT_PREFS);

export type ItemPatch = Partial<Pick<Bookmark, "title" | "description" | "kind" | "note" | "favourite" | "status" | "tags" | "categoryIds" | "url">>;

export interface Bulk {
  ids: string[];
  status?: Bookmark["status"];
  favourite?: boolean;
  addTags?: string[];
  removeTags?: string[];
  addCategoryIds?: string[];
  removeCategoryIds?: string[];
}

/** Every write, with the library patched in place first so the UI answers at once. */
export function useActions() {
  const qc = useQueryClient();
  const libKey = [...KEY, "library"];
  const refresh = () => qc.invalidateQueries({ queryKey: libKey });
  const setItems = (fn: (items: Bookmark[]) => Bookmark[]) => qc.setQueryData<Library>(libKey, (d) => (d ? { ...d, items: fn(d.items) } : d));
  const replace = (item: Bookmark) => setItems((items) => (items.some((i) => i.id === item.id) ? items.map((i) => (i.id === item.id ? item : i)) : [item, ...items]));
  const m = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn() });
  const run = <T,>(fn: () => Promise<T>) => m.mutateAsync(fn) as Promise<T>;

  return {
    busy: m.isPending,
    refresh,
    unfurl: (url: string) => api<Unfurled>(`${B}/unfurl`, { method: "POST", json: { url } }),
    create: async (input: { url?: string; image?: string; title?: string; kind?: Bookmark["kind"]; tags?: string[]; categoryIds?: string[]; status?: Bookmark["status"]; note?: string; copy?: boolean }) => {
      const r = await run(() => api<{ item: Bookmark; existing: boolean }>(`${B}/items`, { method: "POST", json: input }));
      replace(r.item);
      return r;
    },
    patch: async (id: string, patch: ItemPatch) => {
      setItems((items) => items.map((i) => (i.id === id ? { ...i, ...patch } : i)));
      try {
        replace(await api<Bookmark>(`${B}/items/${id}`, { method: "PATCH", json: patch }));
      } catch (e) {
        void refresh();
        throw e;
      }
    },
    bulk: async (b: Bulk) => {
      await run(() => api(`${B}/items/bulk`, { method: "POST", json: b }));
      await refresh();
    },
    remove: async (ids: string[]) => {
      const gone = new Set(ids);
      setItems((items) => items.filter((i) => !gone.has(i.id)));
      try {
        if (ids.length === 1) await api(`${B}/items/${ids[0]}`, { method: "DELETE" });
        else await api(`${B}/items/bulk-delete`, { method: "POST", json: { ids } });
      } finally {
        void refresh();
      }
    },
    reread: async (id: string) => replace(await run(() => api<Bookmark>(`${B}/items/${id}/refresh`, { method: "POST" }))),
    copy: async (id: string, mode: CopyMode) => replace(await run(() => api<Bookmark>(`${B}/items/${id}/copy`, { method: "POST", json: { mode } }))),
    clearCopy: async (id: string) => replace(await run(() => api<Bookmark>(`${B}/items/${id}/copy`, { method: "DELETE" }))),
    createCategory: async (c: { name: string; parentId?: string | null; icon?: string; color?: string }) => {
      const cat = await run(() => api<Category>(`${B}/categories`, { method: "POST", json: c }));
      qc.setQueryData<Library>(libKey, (d) => (d ? { ...d, categories: [...d.categories, cat] } : d));
      return cat;
    },
    patchCategory: async (id: string, patch: Partial<Pick<Category, "name" | "parentId" | "icon" | "color" | "position">>) => {
      qc.setQueryData<Library>(libKey, (d) => (d ? { ...d, categories: d.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)) } : d));
      try {
        await api(`${B}/categories/${id}`, { method: "PATCH", json: patch });
      } finally {
        void refresh();
      }
    },
    removeCategory: async (id: string) => {
      await run(() => api(`${B}/categories/${id}`, { method: "DELETE" }));
      await refresh();
    },
    reorderCategories: async (ids: string[]) => {
      qc.setQueryData<Library>(libKey, (d) => (d ? { ...d, categories: d.categories.map((c) => ({ ...c, position: ids.indexOf(c.id) >= 0 ? ids.indexOf(c.id) + 1 : c.position })) } : d));
      await api(`${B}/categories/reorder`, { method: "POST", json: { ids } });
    },
    renameTag: async (from: string, to: string) => {
      await run(() => api(`${B}/tags/rename`, { method: "POST", json: { from, to } }));
      await refresh();
    },
    removeTag: async (tag: string) => {
      await run(() => api(`${B}/tags/delete`, { method: "POST", json: { tag } }));
      await refresh();
    },
  };
}

export function useContent(id: string, enabled: boolean) {
  return useQuery({ queryKey: [...KEY, "content", id], queryFn: () => api<{ html: string; words: number; createdAt: string }>(`${B}/items/${id}/content`), enabled, staleTime: 60_000, retry: false });
}
