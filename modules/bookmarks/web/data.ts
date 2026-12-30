import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useModulePrefs, useOnRestored } from "@cortex/core";
import type { FoundLink } from "../shared/links";
import type { Bookmark, Capabilities, Category, CopyMode, DownloadPace, DownloadPlan, PinterestBoard, PinterestState, StorageUse, Unfurled } from "../shared/types";

/* Bookmarks data: TanStack queries under ["bookmarks", …]. The whole library loads at once; filters run here. */

export const KEY = ["bookmarks"] as const;
const B = "/bookmarks";
export const BASE = "/bookmarks";

export interface Library {
  items: Bookmark[];
  categories: Category[];
}

const inFlight = (lib: Library | undefined) => lib?.items.filter((i) => i.copy && (i.copy.status === "queued" || i.copy.status === "saving")).length ?? 0;

export function useLibrary() {
  const qc = useQueryClient();
  useOnRestored("bookmarks", () => void qc.invalidateQueries({ queryKey: KEY }));
  return useQuery({
    queryKey: [...KEY, "library"],
    queryFn: () => api<Library>(`${B}/library`),
    // poll while a copy is on its way, so progress and "done" show up by themselves;
    // a scheduled batch runs for minutes, so it polls gently (the library can be thousands of items)
    refetchInterval: (q) => {
      const n = inFlight(q.state.data);
      if (q.state.data?.items.some((i) => i.reading)) return q.state.data.items.length > 2000 ? 10_000 : 4000;
      return n === 0 ? false : n > 3 ? 20_000 : 1500;
    },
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
    /** Puts links in the inbox, a thousand at a time. */
    importLinks: async (links: FoundLink[]) => {
      const total = { added: 0, existing: 0 };
      try {
        for (let i = 0; i < links.length; i += 1000) {
          const r = await run(() => api<{ added: number; existing: number }>(`${B}/inbox/import`, { method: "POST", json: { links: links.slice(i, i + 1000) } }));
          total.added += r.added;
          total.existing += r.existing;
        }
      } finally {
        await refresh();
      }
      return total;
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
      for (let i = 0; i < b.ids.length; i += 500) await run(() => api(`${B}/items/bulk`, { method: "POST", json: { ...b, ids: b.ids.slice(i, i + 500) } }));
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
    patchCategory: async (id: string, patch: Partial<Pick<Category, "name" | "parentId" | "icon" | "color" | "position" | "download">>) => {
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

/* ------------------------------------------------------- pinterest */

const PIN = [...KEY, "pinterest"];

export function usePinterest() {
  return useQuery({
    queryKey: PIN,
    queryFn: () => api<PinterestState>(`${B}/pinterest`),
    refetchInterval: (q) => (q.state.data?.sync.status === "running" ? 2000 : q.state.data?.sync.status === "waiting" ? 60_000 : false),
  });
}

export function usePinterestBoards(enabled: boolean) {
  return useQuery({ queryKey: [...PIN, "boards"], queryFn: () => api<PinterestBoard[]>(`${B}/pinterest/boards`), enabled });
}

export function usePinterestActions() {
  const qc = useQueryClient();
  const setState = (s: PinterestState) => qc.setQueryData(PIN, s);
  const after = () => {
    void qc.invalidateQueries({ queryKey: PIN });
    void qc.invalidateQueries({ queryKey: [...KEY, "library"] });
  };
  return {
    saveApp: async (clientId: string, clientSecret: string) => setState(await api<PinterestState>(`${B}/pinterest/app`, { method: "PUT", json: { clientId, clientSecret } })),
    removeApp: async () => setState(await api<PinterestState>(`${B}/pinterest/app`, { method: "DELETE" })),
    connect: async () => {
      const { url } = await api<{ url: string }>(`${B}/pinterest/connect`, { method: "POST" });
      window.location.assign(url);
    },
    disconnect: async () => setState(await api<PinterestState>(`${B}/pinterest/disconnect`, { method: "POST" })),
    refreshBoards: async () => qc.setQueryData([...PIN, "boards"], await api<PinterestBoard[]>(`${B}/pinterest/boards/refresh`, { method: "POST" })),
    sync: async (boardIds?: string[]) => {
      setState(await api<PinterestState>(`${B}/pinterest/sync`, { method: "POST", json: boardIds ? { boardIds } : {} }));
      void qc.invalidateQueries({ queryKey: [...PIN, "boards"] });
    },
    daily: async (on: boolean, newBoards: boolean) => setState(await api<PinterestState>(`${B}/pinterest/daily`, { method: "PUT", json: { on, newBoards } })),
    cancel: async () => {
      setState(await api<PinterestState>(`${B}/pinterest/sync/cancel`, { method: "POST" }));
      after();
    },
    after,
  };
}

/* ------------------------------------------------- downloads, storage */

export function useDownloads() {
  return useQuery({ queryKey: [...KEY, "downloads"], queryFn: () => api<DownloadPlan>(`${B}/downloads`), refetchInterval: (q) => (q.state.data?.inFlight ? 10_000 : q.state.data?.enabled ? 60_000 : false) });
}

export function useDownloadActions() {
  const qc = useQueryClient();
  const set = (p: DownloadPlan) => qc.setQueryData([...KEY, "downloads"], p);
  const lib = () => qc.invalidateQueries({ queryKey: [...KEY, "library"] });
  return {
    setPlan: async (enabled: boolean, pace: DownloadPace) => set(await api<DownloadPlan>(`${B}/downloads`, { method: "PUT", json: { enabled, pace } })),
    runNow: async () => {
      const r = await api<{ queued: number; plan: DownloadPlan }>(`${B}/downloads/run`, { method: "POST" });
      set(r.plan);
      void lib();
      return r.queued;
    },
    retry: async () => {
      const r = await api<{ reset: number; plan: DownloadPlan }>(`${B}/downloads/retry`, { method: "POST" });
      set(r.plan);
      void lib();
      return r.reset;
    },
  };
}

export function useStorage() {
  return useQuery({ queryKey: [...KEY, "storage"], queryFn: () => api<StorageUse>(`${B}/storage`), staleTime: 60_000, refetchInterval: 5 * 60_000 });
}
