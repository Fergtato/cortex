import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Page, PageMap } from "./types";
import { notesAdapter, type CollectionDelta } from "./storage/adapter";

/**
 * Assign a sequential `order` to every page that lacks one, grouped by parent
 * and seeded from the existing createdAt sort. Identity-preserving: pages that
 * already have an order keep their exact object, so the debounced diff-save
 * only re-persists the ones this actually numbered.
 */
function normalizePageOrder(map: PageMap): PageMap {
  const byParent = new Map<string | null, Page[]>();
  for (const p of Object.values(map)) {
    const list = byParent.get(p.parentId) ?? [];
    list.push(p);
    byParent.set(p.parentId, list);
  }
  let changed = false;
  const next: PageMap = { ...map };
  for (const siblings of byParent.values()) {
    if (siblings.every((p) => p.order !== undefined)) continue;
    siblings.sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt));
    siblings.forEach((p, i) => {
      if (p.order !== i) {
        next[p.id] = { ...p, order: i };
        changed = true;
      }
    });
  }
  return changed ? next : map;
}

function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/**
 * Diff a previously-persisted snapshot against the current map. Because the
 * store is strictly immutable (every update produces a new object for the
 * changed entity and preserves identity for the rest), a reference comparison
 * is enough to find exactly what changed. Returns null when nothing changed.
 */
function diffMap<T>(
  prev: Record<string, T>,
  next: Record<string, T>
): CollectionDelta<T> | null {
  const upserts: Record<string, T> = {};
  let changed = false;
  for (const id in next) {
    if (next[id] !== prev[id]) {
      upserts[id] = next[id];
      changed = true;
    }
  }
  const deletes: string[] = [];
  for (const id in prev) {
    if (!(id in next)) {
      deletes.push(id);
      changed = true;
    }
  }
  return changed ? { upserts, deletes } : null;
}

export interface NotesData {
  pages: PageMap;
}

export interface Store {
  /** Raw page map for backup and routing. */
  snapshot: () => NotesData;
  /**
   * Replace the whole workspace (backup import). The normal debounced
   * diff-save then persists exactly the upserts and deletes this implies.
   */
  replaceAll: (data: NotesData) => void;
  /** False until the initial load from the server has completed. Saving is blocked until then. */
  loaded: boolean;
  /** Set when the initial load failed (the store stays read-only and empty). */
  loadError: string | null;
  pages: PageMap;
  /** Top-level projects, sorted oldest-first. */
  roots: Page[];
  childrenOf: (parentId: string | null) => Page[];
  createPage: (parentId: string | null, title?: string) => string;
  /** Reorder/re-parent a page: place `id` under `newParentId` at `index`. */
  movePage: (id: string, newParentId: string | null, index: number) => void;
  updatePage: (
    id: string,
    patch: Partial<Pick<Page, "title" | "content" | "icon" | "iconColor" | "cover" | "fullWidth">>
  ) => void;
  deletePage: (id: string) => void;
}

export function useStore(): Store {
  const adapter = notesAdapter;

  const [pages, setPages] = useState<PageMap>({});
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Snapshots of what is currently persisted, used to diff for incremental
  // saves. Kept in sync with the backend: seeded on load, advanced after each
  // successful flush. On a failed save they are left untouched so the next
  // flush re-sends the same delta (plus anything new).
  const savedPages = useRef<PageMap>({});

  // Initial load from the configured data source.
  useEffect(() => {
    let cancelled = false;
    adapter
      .load()
      .then(({ pages: p }) => {
        if (cancelled) return;
        // One-time page-order normalization. The saved snapshot keeps the
        // *raw* map so the first debounced flush persists exactly what changed.
        setPages(normalizePageOrder(p));
        savedPages.current = p;
      })
      .then(() => {
        if (!cancelled) setLoaded(true);
      })
      // Stay unloaded on failure: saving is blocked until a real load succeeds,
      // so an empty store can never overwrite the server's data.
      .catch((err) => {
        console.error("[cortex] failed to load notes:", err);
        if (!cancelled) setLoadError(String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [adapter]);

  // Debounced persistence. Guarded by `loaded` so the empty initial state is
  // never written back over real data before the load finishes. Only the
  // entities that changed since the last save are sent (see `diffMap`), so a
  // single edit never re-serializes the whole collection.
  const pagesTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!loaded) return;
    window.clearTimeout(pagesTimer.current);
    pagesTimer.current = window.setTimeout(() => {
      const delta = diffMap(savedPages.current, pages);
      if (!delta) return;
      adapter
        .savePages(delta)
        .then(() => {
          savedPages.current = pages;
        })
        .catch((err) => console.error("[cortex] failed to save pages:", err));
    }, 250);
    return () => window.clearTimeout(pagesTimer.current);
  }, [pages, loaded, adapter]);

  /* ------------------------------- pages ------------------------------- */

  const childrenOf = useCallback(
    (parentId: string | null) =>
      Object.values(pages)
        .filter((p) => p.parentId === parentId)
        // `order` is authoritative once assigned (normalizePageOrder / moves);
        // createdAt is the fallback for any not-yet-numbered page.
        .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt)),
    [pages]
  );

  const createPage = useCallback((parentId: string | null, title = "Untitled") => {
    const id = uid();
    const now = Date.now();
    setPages((prev) => {
      // Append after existing siblings.
      const maxOrder = Object.values(prev)
        .filter((p) => p.parentId === parentId)
        .reduce((m, p) => Math.max(m, p.order ?? -1), -1);
      const page: Page = {
        id,
        title,
        content: "",
        parentId,
        order: maxOrder + 1,
        createdAt: now,
        updatedAt: now,
      };
      return { ...prev, [id]: page };
    });
    return id;
  }, []);

  const movePage = useCallback(
    (id: string, newParentId: string | null, index: number) => {
      setPages((prev) => {
        const moved = prev[id];
        if (!moved) return prev;
        if (newParentId === id) return prev;
        // Cycle guard: can't drop a page inside its own subtree.
        if (newParentId !== null) {
          let cursor: string | null = newParentId;
          while (cursor !== null) {
            if (cursor === id) return prev;
            cursor = prev[cursor]?.parentId ?? null;
          }
        }
        // Ordered siblings of the destination, excluding the moved page.
        const siblings = Object.values(prev)
          .filter((p) => p.parentId === newParentId && p.id !== id)
          .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt));
        const clamped = Math.max(0, Math.min(index, siblings.length));
        siblings.splice(clamped, 0, moved);

        const next = { ...prev };
        siblings.forEach((p, i) => {
          if (p.id === id) {
            next[id] = { ...moved, parentId: newParentId, order: i, updatedAt: Date.now() };
          } else if (p.order !== i) {
            next[p.id] = { ...p, order: i };
          }
        });
        return next;
      });
    },
    []
  );

  const updatePage = useCallback(
    (
      id: string,
      patch: Partial<Pick<Page, "title" | "content" | "icon" | "iconColor" | "cover" | "fullWidth">>
    ) => {
      setPages((prev) => {
        const existing = prev[id];
        if (!existing) return prev;
        return { ...prev, [id]: { ...existing, ...patch, updatedAt: Date.now() } };
      });
    },
    []
  );

  const deletePage = useCallback((id: string) => {
    const removed: string[] = [];
    setPages((prev) => {
      const next = { ...prev };
      const walk = (pid: string) => {
        removed.push(pid);
        for (const p of Object.values(next)) {
          if (p.parentId === pid) walk(p.id);
        }
      };
      walk(id);
      for (const rid of removed) delete next[rid];

      // Strip subpage links to deleted pages from remaining pages' content.
      for (const page of Object.values(next)) {
        let content = page.content;
        let changed = false;
        for (const rid of removed) {
          const re = new RegExp(
            `<a\\b[^>]*data-subpage-link[^>]*data-page-id="${rid}"[^>]*>.*?</a>`,
            "gi"
          );
          if (re.test(content)) {
            content = content.replace(re, "");
            changed = true;
          }
        }
        if (changed) {
          next[page.id] = { ...next[page.id], content, updatedAt: Date.now() };
        }
      }

      return next;
    });
  }, []);

  const roots = childrenOf(null);

  // Memoized so callers get a stable object until an entity map changes.
  const snapshotData = useMemo(() => ({ pages }), [pages]);
  const snapshot = useCallback(() => snapshotData, [snapshotData]);

  const replaceAll = useCallback(
    (data: NotesData) => {
      setPages(normalizePageOrder(data.pages ?? {}));
    },
    []
  );

  return {
    snapshot,
    replaceAll,
    loaded,
    loadError,
    pages,
    roots,
    childrenOf,
    createPage,
    movePage,
    updatePage,
    deletePage,
  };
}
