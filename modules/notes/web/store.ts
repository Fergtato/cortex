import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Folder, FolderMap, Page, PageMap } from "./types";
import { notesAdapter, type CollectionDelta } from "./storage/adapter";
import { missingFrom, useOnRestored } from "@cortex/core";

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
  folders?: FolderMap;
}

export type PagePatch = Partial<Pick<Page, "title" | "content" | "icon" | "iconColor" | "cover" | "fullWidth" | "favourite" | "template">>;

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
  /** Top-level pages in a folder (null = outside every folder). */
  rootsIn: (folderId: string | null) => Page[];
  createPage: (parentId: string | null, title?: string, init?: Partial<Page>) => string;
  /**
   * Reorder/re-parent a page: place `id` under `newParentId` at `index`. For
   * a top-level spot, `folderId` says which folder (null = none).
   */
  movePage: (id: string, newParentId: string | null, index: number, folderId?: string | null) => void;
  updatePage: (id: string, patch: PagePatch) => void;
  folders: Folder[];
  createFolder: (name?: string) => string;
  renameFolder: (id: string, name: string) => void;
  /** Deletes a folder; its pages move out to the top level. */
  deleteFolder: (id: string) => void;
  deletePage: (id: string) => void;
  /** Saves pending page changes now (after React applies them); rejects if the save fails. */
  flush: () => Promise<void>;
  /** Puts `before` back as a page's content, only if it still holds `changed` (nothing typed since). */
  restoreContent: (id: string, changed: string, before: string) => void;
}

export function useStore(): Store {
  const adapter = notesAdapter;

  const [pages, setPages] = useState<PageMap>({});
  const [folders, setFolders] = useState<FolderMap>({});
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Snapshots of what is currently persisted, used to diff for incremental
  // saves. Kept in sync with the backend: seeded on load, advanced after each
  // successful flush. On a failed save they are left untouched so the next
  // flush re-sends the same delta (plus anything new).
  const savedPages = useRef<PageMap>({});
  const savedFolders = useRef<FolderMap>({});

  // Initial load from the configured data source.
  useEffect(() => {
    let cancelled = false;
    adapter
      .load()
      .then(({ pages: p, folders: f }) => {
        if (cancelled) return;
        setFolders(f ?? {});
        savedFolders.current = f ?? {};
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

  // Pages and folders restored from the trash join what's here (local edits kept).
  useOnRestored("notes", () => {
    void adapter.load().then(({ pages: p, folders: f }) => {
      const addP = missingFrom(p, savedPages.current);
      const addF = missingFrom(f ?? {}, savedFolders.current);
      savedPages.current = { ...savedPages.current, ...addP };
      savedFolders.current = { ...savedFolders.current, ...addF };
      setPages((prev) => ({ ...prev, ...addP }));
      setFolders((prev) => ({ ...prev, ...addF }));
    });
  });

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

  // flush(): wait for the next commit (so changes made just before are in
  // `pages`), then save what's pending without waiting for the debounce.
  const latestPages = useRef(pages);
  latestPages.current = pages;
  const [flushTick, setFlushTick] = useState(0);
  const flushWaiters = useRef<(() => void)[]>([]);
  useEffect(() => {
    const w = flushWaiters.current;
    flushWaiters.current = [];
    w.forEach((f) => f());
  }, [pages, flushTick]);
  const flush = useCallback(async () => {
    if (!loaded) throw new Error("Notes hasn't loaded yet. Try again in a moment.");
    await new Promise<void>((r) => {
      flushWaiters.current.push(r);
      setFlushTick((t) => t + 1);
    });
    const now = latestPages.current;
    const delta = diffMap(savedPages.current, now);
    if (!delta) return;
    window.clearTimeout(pagesTimer.current);
    await adapter.savePages(delta);
    savedPages.current = now;
  }, [loaded, adapter]);

  const foldersTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!loaded) return;
    window.clearTimeout(foldersTimer.current);
    foldersTimer.current = window.setTimeout(() => {
      const delta = diffMap(savedFolders.current, folders);
      if (!delta) return;
      adapter
        .saveFolders(delta)
        .then(() => {
          savedFolders.current = folders;
        })
        .catch((err) => console.error("[cortex] failed to save folders:", err));
    }, 250);
    return () => window.clearTimeout(foldersTimer.current);
  }, [folders, loaded, adapter]);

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

  const createPage = useCallback((parentId: string | null, title = "Untitled", init: Partial<Page> = {}) => {
    const id = uid();
    const now = Date.now();
    const folderId = parentId === null ? (init.folderId ?? null) : null;
    setPages((prev) => {
      // Append after existing siblings (in the same folder, at the top level).
      const maxOrder = Object.values(prev)
        .filter((p) => p.parentId === parentId && (parentId !== null || (p.folderId ?? null) === folderId))
        .reduce((m, p) => Math.max(m, p.order ?? -1), -1);
      const page: Page = {
        content: "",
        ...init,
        id,
        title,
        parentId,
        folderId,
        favourite: false,
        template: false,
        order: maxOrder + 1,
        createdAt: now,
        updatedAt: now,
      };
      return { ...prev, [id]: page };
    });
    return id;
  }, []);

  const movePage = useCallback(
    (id: string, newParentId: string | null, index: number, folderId: string | null = null) => {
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
        const inFolder = newParentId === null ? folderId : null;
        const siblings = Object.values(prev)
          .filter((p) => p.parentId === newParentId && p.id !== id && (newParentId !== null || (p.folderId ?? null) === inFolder))
          .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt));
        const clamped = Math.max(0, Math.min(index, siblings.length));
        siblings.splice(clamped, 0, moved);

        const next = { ...prev };
        siblings.forEach((p, i) => {
          if (p.id === id) {
            next[id] = { ...moved, parentId: newParentId, folderId: inFolder, order: i, updatedAt: Date.now() };
          } else if (p.order !== i) {
            next[p.id] = { ...p, order: i };
          }
        });
        return next;
      });
    },
    []
  );

  const updatePage = useCallback((id: string, patch: PagePatch) => {
    setPages((prev) => {
      const existing = prev[id];
      if (!existing) return prev;
      // Toggling a flag isn't an edit: Recents shouldn't reorder for it.
      const flagsOnly = Object.keys(patch).every((k) => k === "favourite" || k === "template" || k === "fullWidth");
      return { ...prev, [id]: { ...existing, ...patch, updatedAt: flagsOnly ? existing.updatedAt : Date.now() } };
    });
  }, []);

  const restoreContent = useCallback((id: string, changed: string, before: string) => {
    setPages((prev) => (prev[id] && prev[id].content === changed ? { ...prev, [id]: { ...prev[id], content: before } } : prev));
  }, []);

  const rootsIn = useCallback(
    (folderId: string | null) =>
      Object.values(pages)
        .filter((p) => p.parentId === null && (p.folderId ?? null) === folderId && (folderId === null || folders[folderId]))
        .concat(folderId === null ? Object.values(pages).filter((p) => p.parentId === null && p.folderId && !folders[p.folderId]) : [])
        .sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt)),
    [pages, folders]
  );

  const folderList = useMemo(() => Object.values(folders).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt), [folders]);

  const createFolder = useCallback((name = "New folder") => {
    const id = uid();
    setFolders((prev) => ({ ...prev, [id]: { id, name, order: Object.values(prev).reduce((m, f) => Math.max(m, f.order), -1) + 1, createdAt: Date.now() } }));
    return id;
  }, []);

  const renameFolder = useCallback((id: string, name: string) => {
    setFolders((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], name } } : prev));
  }, []);

  const deleteFolder = useCallback((id: string) => {
    setFolders((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setPages((prev) => {
      let next = prev;
      let top = Object.values(prev).filter((p) => p.parentId === null && !p.folderId).reduce((m, p) => Math.max(m, p.order ?? -1), -1);
      for (const p of Object.values(prev)) {
        if (p.folderId === id) {
          if (next === prev) next = { ...prev };
          next[p.id] = { ...p, folderId: null, order: ++top };
        }
      }
      return next;
    });
  }, []);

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
  const snapshotData = useMemo(() => ({ pages, folders }), [pages, folders]);
  const snapshot = useCallback(() => snapshotData, [snapshotData]);

  const replaceAll = useCallback(
    (data: NotesData) => {
      setPages(normalizePageOrder(data.pages ?? {}));
      setFolders(data.folders ?? {});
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
    rootsIn,
    createPage,
    movePage,
    updatePage,
    deletePage,
    flush,
    restoreContent,
    folders: folderList,
    createFolder,
    renameFolder,
    deleteFolder,
  };
}
