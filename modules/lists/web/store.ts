import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, missingFrom, useOnRestored } from "@cortex/core";
import type {
  AnyList,
  CellValue,
  Database,
  DatabaseMap,
  DatabaseView,
  DbItem,
  Folder,
  PropertyDef,
  PropertyType,
  SelectColor,
  SelectOption,
  SimpleList,
  ViewType,
} from "./types";
import { isDatabase, isFolder, isList } from "./types";
import { colorForIndex, migrateDatabases } from "./storage/migrateDatabases";

/*
 * The lists collection: folders, simple-list headers and whole advanced
 * lists, held in memory and diff-saved to /api/lists/sync (moved from the
 * Notes store, same rules: strict immutability so `diffMap` finds changes by
 * identity; saves are blocked until the load succeeds). Simple-list items,
 * sections and labels are server rows, read with TanStack Query (simple/).
 */

/**
 * Assign a sequential `order` to top-level items lacking one, seeded from the
 * current createdAt sort. Identity-preserving (same as pages). Folders always
 * carry an order.
 */
function normalizeItemOrder<T extends DbItem>(
  map: Record<string, T>
): Record<string, T> {
  const topLevel = Object.values(map).filter(
    (it) => isFolder(it) || ((it as Database).folderId ?? null) === null
  );
  if (topLevel.every((it) => it.order !== undefined)) return map;
  topLevel.sort((a, b) => (a.order ?? a.createdAt) - (b.order ?? b.createdAt));
  let changed = false;
  const next: Record<string, T> = { ...map };
  topLevel.forEach((it, i) => {
    if (it.order !== i) {
      next[it.id] = { ...it, order: i } as T;
      changed = true;
    }
  });
  return changed ? next : map;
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

export interface ListsData {
  lists: DatabaseMap;
}

export type ListPatch = Partial<Pick<SimpleList, "name" | "icon" | "iconColor" | "layout" | "showCompleted">>;

export interface CollectionDelta<T> {
  upserts: Record<string, T>;
  deletes: string[];
}

export interface Store {
  snapshot: () => ListsData;
  replaceAll: (data: ListsData) => void;
  /** False until the initial load has completed. Saving is blocked until then. */
  loaded: boolean;
  loadError: string | null;
  /** Saves pending changes now (e.g. before creating rows in a new list). */
  flush: () => Promise<void>;
  /** Reloads from the server (after a backup import). */
  reload: () => Promise<void>;

  /** Every list of both types, in sidebar order. */
  lists: AnyList[];
  /** Advanced lists only. */
  databases: Database[];
  /** Interleaved top-level sidebar items (folders + lists outside folders). */
  topLevelDbItems: DbItem[];
  folders: Folder[];
  listsInFolder: (folderId: string) => AnyList[];
  getList: (id: string) => AnyList | undefined;
  getDatabase: (id: string) => Database | undefined;
  createDatabase: (folderId?: string | null) => string;
  createSimple: (init?: Partial<Pick<SimpleList, "name" | "icon" | "iconColor" | "layout" | "folderId">>) => string;
  updateList: (id: string, patch: ListPatch) => void;
  adopt: (entity: DbItem) => void;
  createFolder: (name?: string) => string;
  renameFolder: (folderId: string, name: string) => void;
  /** Deletes the folder; its lists move to the top level. */
  deleteFolder: (folderId: string) => void;
  /** Reorder / move a list into a folder (or a folder at the top level). */
  moveDbItem: (id: string, folderId: string | null, index: number) => void;
  renameDatabase: (id: string, name: string) => void;
  deleteDatabase: (id: string) => void;
  setActiveView: (dbId: string, viewId: string) => void;
  addView: (dbId: string, type: ViewType) => void;
  deleteView: (dbId: string, viewId: string) => void;
  renameView: (dbId: string, viewId: string, name: string) => void;
  /** Adds a property (at `at`, else last; never before the title) and returns its id. */
  addProperty: (dbId: string, name: string, type: PropertyType, at?: number) => string;
  /** Copies a property, its options and every row's value, right after it. */
  duplicateProperty: (dbId: string, propId: string) => string;
  updateProperty: (dbId: string, propId: string, patch: Partial<PropertyDef>) => void;
  deleteProperty: (dbId: string, propId: string) => void;
  reorderProperties: (dbId: string, from: number, to: number) => void;
  addSelectOption: (dbId: string, propId: string, name: string, color?: SelectColor) => string;
  updateSelectOption: (dbId: string, propId: string, optId: string, patch: Partial<Pick<SelectOption, "name" | "color">>) => void;
  deleteSelectOption: (dbId: string, propId: string, optId: string) => void;
  updateView: (dbId: string, viewId: string, patch: Partial<DatabaseView>) => void;
  addRow: (dbId: string, cells?: Record<string, CellValue>) => string;
  updateCell: (dbId: string, rowId: string, propId: string, value: CellValue) => void;
  deleteRow: (dbId: string, rowId: string) => void;
  updateDatabase: (dbId: string, fn: (db: Database) => Database) => void;
}

/** Next `order` at the end of a container (top level or a folder). */
function endOf(map: DatabaseMap, folderId: string | null): number {
  return (
    Object.values(map)
      .filter((it) => (folderId === null ? isFolder(it) || ((it as AnyList).folderId ?? null) === null : isList(it) && it.folderId === folderId))
      .reduce((m, it) => Math.max(m, it.order ?? -1), -1) + 1
  );
}

function uid(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function useStore(): Store {
  const [databases, setDatabases] = useState<DatabaseMap>({});
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  // What the server holds (seeded on load, advanced after each successful
  // save); a failed save leaves it so the next one re-sends the delta.
  const savedDbs = useRef<DatabaseMap>({});
  const current = useRef<DatabaseMap>({});
  current.current = databases;

  const load = useCallback(async () => {
    const { lists } = await api<{ lists: DatabaseMap }>("/lists");
    savedDbs.current = lists;
    setDatabases(normalizeItemOrder(migrateDatabases(lists)));
  }, []);

  useEffect(() => {
    let cancelled = false;
    load()
      .then(() => {
        if (!cancelled) setLoaded(true);
      })
      // Stay unloaded on failure: saving is blocked until a real load succeeds.
      .catch((err) => {
        console.error("[cortex] failed to load lists:", err);
        if (!cancelled) setLoadError(String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [load]);

  // A list restored from the trash joins the collection (local edits kept).
  useOnRestored("lists", () => {
    void api<{ lists: DatabaseMap }>("/lists").then(({ lists }) => {
      const add = missingFrom(lists, savedDbs.current);
      savedDbs.current = { ...savedDbs.current, ...add };
      setDatabases((prev) => ({ ...prev, ...migrateDatabases(add) }));
    });
  });

  const saving = useRef<Promise<void>>(Promise.resolve());
  const save = useCallback((): Promise<void> => {
    const run = saving.current.then(async () => {
      const next = current.current;
      const delta = diffMap(savedDbs.current, next);
      if (!delta) return;
      await api<void>("/lists/sync", { method: "POST", json: delta });
      savedDbs.current = next;
    });
    saving.current = run.catch((err) => console.error("[cortex] failed to save lists:", err));
    return run;
  }, []);

  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!loaded) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void save(), 250);
    return () => window.clearTimeout(timer.current);
  }, [databases, loaded, save]);

  const flush = useCallback(async () => {
    if (!loaded) return;
    window.clearTimeout(timer.current);
    // Let React commit any state set in the same tick before diffing.
    await new Promise((r) => setTimeout(r, 0));
    await save();
  }, [loaded, save]);

  /* ----------------------------- databases ----------------------------- */

  // Immutably patch a single database through the updater. No-op on folders.
  const patchDb = useCallback((dbId: string, fn: (db: Database) => Database) => {
    setDatabases((prev) => {
      const db = prev[dbId];
      if (!db || !isDatabase(db)) return prev;
      return { ...prev, [dbId]: { ...fn(db), updatedAt: Date.now() } };
    });
  }, []);

  const byOrder = (a: DbItem, b: DbItem) =>
    (a.order ?? a.createdAt) - (b.order ?? b.createdAt);

  const databasesList = useCallback(
    () => Object.values(databases).filter(isDatabase).sort(byOrder),
    [databases]
  );

  const foldersList = useCallback(
    () => Object.values(databases).filter(isFolder).sort(byOrder),
    [databases]
  );

  // Interleaved top level: folders + databases with no folderId, by order.
  const topLevelDbItems = useCallback(
    () =>
      Object.values(databases)
        .filter((it) => isFolder(it) || (it.folderId ?? null) === null)
        .sort(byOrder),
    [databases]
  );

  const listsInFolder = useCallback(
    (folderId: string) =>
      Object.values(databases)
        .filter((it): it is AnyList => isList(it) && it.folderId === folderId)
        .sort(byOrder),
    [databases]
  );

  const allLists = useCallback(() => Object.values(databases).filter(isList).sort(byOrder), [databases]);

  const getList = useCallback(
    (id: string) => {
      const it = databases[id];
      return it && isList(it) ? it : undefined;
    },
    [databases]
  );

  const getDatabase = useCallback(
    (id: string) => {
      const it = databases[id];
      return it && isDatabase(it) ? it : undefined;
    },
    [databases]
  );

  const createDatabase = useCallback((folderId: string | null = null) => {
    const id = uid();
    const now = Date.now();
    const titleProp: PropertyDef = { id: uid(), name: "Name", type: "text" };
    const statusProp: PropertyDef = {
      id: uid(),
      name: "Status",
      type: "select",
      options: [
        { id: uid(), name: "To do", color: "red" },
        { id: uid(), name: "Doing", color: "yellow" },
        { id: uid(), name: "Done", color: "green" },
      ],
    };
    const dateProp: PropertyDef = { id: uid(), name: "Date", type: "date" };
    const tableView = { id: uid(), name: "Table", type: "table" as ViewType };
    const db: Database = {
      id,
      name: "Untitled list",
      properties: [titleProp, statusProp, dateProp],
      rows: [
        { id: uid(), cells: { [titleProp.id]: "First item" }, createdAt: now, updatedAt: now, seq: 1 },
      ],
      views: [tableView],
      activeViewId: tableView.id,
      nextSeq: 2,
      folderId,
      icon: "table",
      createdAt: now,
      updatedAt: now,
    };
    setDatabases((prev) => ({ ...prev, [id]: { ...db, order: endOf(prev, folderId) } }));
    return id;
  }, []);

  const createSimple = useCallback((init: Partial<Pick<SimpleList, "name" | "icon" | "iconColor" | "layout" | "folderId">> = {}) => {
    const id = uid();
    const now = Date.now();
    const folderId = init.folderId ?? null;
    setDatabases((prev) => {
      const list: SimpleList = {
        kind: "simple",
        id,
        name: init.name ?? "Untitled list",
        icon: init.icon ?? "list-todo",
        ...(init.iconColor ? { iconColor: init.iconColor } : {}),
        layout: init.layout ?? "checklist",
        showCompleted: false,
        folderId,
        order: endOf(prev, folderId),
        createdAt: now,
        updatedAt: now,
      };
      return { ...prev, [id]: list };
    });
    return id;
  }, []);

  /** Header fields of either list type (name, icon, simple-list layout…). */
  const updateList = useCallback((id: string, patch: ListPatch) => {
    setDatabases((prev) => {
      const it = prev[id];
      if (!it || !isList(it)) return prev;
      const next = { ...it, ...patch, updatedAt: Date.now() } as AnyList;
      if (patch.iconColor === undefined && "iconColor" in patch) delete next.iconColor;
      return { ...prev, [id]: next };
    });
  }, []);

  /** Takes an entity the server just wrote (a converted list) as saved. */
  const adopt = useCallback((entity: DbItem) => {
    savedDbs.current = { ...savedDbs.current, [entity.id]: entity };
    setDatabases((prev) => ({ ...prev, [entity.id]: entity }));
  }, []);

  const createFolder = useCallback((name = "New folder") => {
    const id = uid();
    const now = Date.now();
    setDatabases((prev) => {
      const maxOrder = Object.values(prev)
        .filter((it) => isFolder(it) || (it.folderId ?? null) === null)
        .reduce((m, it) => Math.max(m, it.order ?? -1), -1);
      const folder: Folder = {
        kind: "folder",
        id,
        name,
        order: maxOrder + 1,
        createdAt: now,
      };
      return { ...prev, [id]: folder };
    });
    return id;
  }, []);

  const renameFolder = useCallback((folderId: string, name: string) => {
    setDatabases((prev) => {
      const f = prev[folderId];
      if (!f || !isFolder(f)) return prev;
      return { ...prev, [folderId]: { ...f, name } };
    });
  }, []);

  const deleteFolder = useCallback((folderId: string) => {
    setDatabases((prev) => {
      const f = prev[folderId];
      if (!f || !isFolder(f)) return prev;
      const next = { ...prev };
      delete next[folderId];
      // Pop contained databases back to the top level, appended after existing.
      let maxTop = Object.values(next)
        .filter((it) => isFolder(it) || (it.folderId ?? null) === null)
        .reduce((m, it) => Math.max(m, it.order ?? -1), -1);
      for (const it of Object.values(prev)) {
        if (isList(it) && it.folderId === folderId) {
          maxTop += 1;
          next[it.id] = { ...it, folderId: null, order: maxTop };
        }
      }
      return next;
    });
  }, []);

  const moveDbItem = useCallback(
    (id: string, folderId: string | null, index: number) => {
      setDatabases((prev) => {
        const moved = prev[id];
        if (!moved) return prev;
        // Folders can only live at the top level (no nesting).
        if (isFolder(moved) && folderId !== null) return prev;
        // A database's target folder must actually be a folder.
        if (folderId !== null && !isFolder(prev[folderId])) return prev;

        const inContainer = (it: DbItem) =>
          folderId === null
            ? isFolder(it) || (it.folderId ?? null) === null
            : isList(it) && it.folderId === folderId;

        const siblings = Object.values(prev)
          .filter((it) => it.id !== id && inContainer(it))
          .sort(byOrder);
        const clamped = Math.max(0, Math.min(index, siblings.length));
        siblings.splice(clamped, 0, moved);

        const next = { ...prev };
        siblings.forEach((it, i) => {
          if (it.id === id) {
            next[id] = isFolder(moved)
              ? { ...moved, order: i }
              : { ...(moved as AnyList), folderId, order: i, updatedAt: Date.now() };
          } else if (it.order !== i) {
            next[it.id] = { ...it, order: i } as DbItem;
          }
        });
        return next;
      });
    },
    []
  );

  const renameDatabase = useCallback((id: string, name: string) => updateList(id, { name }), [updateList]);

  const deleteDatabase = useCallback((dbId: string) => {
    setDatabases((prev) => {
      const next = { ...prev };
      delete next[dbId];
      return next;
    });
  }, []);

  const setActiveView = useCallback(
    (dbId: string, viewId: string) => patchDb(dbId, (db) => ({ ...db, activeViewId: viewId })),
    [patchDb]
  );

  const addView = useCallback(
    (dbId: string, type: ViewType) =>
      patchDb(dbId, (db) => {
        const view = {
          id: uid(),
          name: type[0].toUpperCase() + type.slice(1),
          type,
        };
        return { ...db, views: [...db.views, view], activeViewId: view.id };
      }),
    [patchDb]
  );

  const deleteView = useCallback(
    (dbId: string, viewId: string) =>
      patchDb(dbId, (db) => {
        if (db.views.length <= 1) return db; // keep at least one view
        const views = db.views.filter((v) => v.id !== viewId);
        const activeViewId = db.activeViewId === viewId ? views[0].id : db.activeViewId;
        return { ...db, views, activeViewId };
      }),
    [patchDb]
  );

  const renameView = useCallback(
    (dbId: string, viewId: string, name: string) =>
      patchDb(dbId, (db) => ({
        ...db,
        views: db.views.map((v) => (v.id === viewId ? { ...v, name } : v)),
      })),
    [patchDb]
  );

  const addProperty = useCallback(
    (dbId: string, name: string, type: PropertyType, at?: number) => {
      const id = uid();
      patchDb(dbId, (db) => {
        const prop: PropertyDef = {
          id,
          name,
          type,
          ...(type === "select" ? { options: [] } : {}),
        };
        const properties = [...db.properties];
        const i = at === undefined ? properties.length : Math.max(1, Math.min(at, properties.length));
        properties.splice(i, 0, prop);
        return { ...db, properties };
      });
      return id;
    },
    [patchDb]
  );

  const duplicateProperty = useCallback(
    (dbId: string, propId: string) => {
      const id = uid();
      patchDb(dbId, (db) => {
        const i = db.properties.findIndex((p) => p.id === propId);
        if (i < 0) return db;
        const src = db.properties[i];
        const copy: PropertyDef = { ...src, id, name: `${src.name} copy`, ...(src.options ? { options: src.options.map((o) => ({ ...o })) } : {}) };
        const properties = [...db.properties];
        properties.splice(i + 1, 0, copy);
        return {
          ...db,
          properties,
          rows: db.rows.map((r) => (propId in r.cells ? { ...r, cells: { ...r.cells, [id]: r.cells[propId] } } : r)),
        };
      });
      return id;
    },
    [patchDb]
  );

  const updateProperty = useCallback(
    (dbId: string, propId: string, patch: Partial<PropertyDef>) =>
      patchDb(dbId, (db) => {
        const prev = db.properties.find((p) => p.id === propId);
        if (!prev) return db;
        const isSelectType = (t?: PropertyType) => t === "select" || t === "multiselect";
        const next = {
          ...prev,
          ...patch,
          // Ensure select-ish properties always have an options array.
          ...(isSelectType(patch.type) && !prev.options ? { options: [] } : {}),
        };
        let rows = db.rows;
        // Converting between select and multiselect reshapes cell values.
        if (patch.type && patch.type !== prev.type) {
          if (prev.type === "select" && patch.type === "multiselect") {
            rows = db.rows.map((r) => {
              const v = r.cells[propId];
              return typeof v === "string" && v
                ? { ...r, cells: { ...r.cells, [propId]: [v] } }
                : r;
            });
          } else if (prev.type === "multiselect" && patch.type === "select") {
            rows = db.rows.map((r) => {
              const v = r.cells[propId];
              return Array.isArray(v)
                ? { ...r, cells: { ...r.cells, [propId]: v[0] ?? null } }
                : r;
            });
          }
        }
        return {
          ...db,
          properties: db.properties.map((p) => (p.id === propId ? next : p)),
          rows,
        };
      }),
    [patchDb]
  );

  const reorderProperties = useCallback(
    (dbId: string, from: number, to: number) =>
      patchDb(dbId, (db) => {
        // The title property is pinned at index 0.
        if (from === to || from === 0 || to === 0) return db;
        if (from < 0 || from >= db.properties.length) return db;
        if (to < 0 || to >= db.properties.length) return db;
        const properties = [...db.properties];
        const [moved] = properties.splice(from, 1);
        properties.splice(to, 0, moved);
        return { ...db, properties };
      }),
    [patchDb]
  );

  const addSelectOption = useCallback(
    (dbId: string, propId: string, name: string, color?: SelectColor) => {
      const id = uid();
      patchDb(dbId, (db) => ({
        ...db,
        properties: db.properties.map((p) => {
          if (p.id !== propId) return p;
          const options = p.options ?? [];
          return {
            ...p,
            options: [...options, { id, name, color: color ?? colorForIndex(options.length) }],
          };
        }),
      }));
      return id;
    },
    [patchDb]
  );

  const updateSelectOption = useCallback(
    (
      dbId: string,
      propId: string,
      optId: string,
      patch: Partial<Pick<SelectOption, "name" | "color">>
    ) =>
      patchDb(dbId, (db) => ({
        ...db,
        properties: db.properties.map((p) =>
          p.id === propId
            ? {
                ...p,
                options: (p.options ?? []).map((o) =>
                  o.id === optId ? { ...o, ...patch } : o
                ),
              }
            : p
        ),
      })),
    [patchDb]
  );

  const deleteSelectOption = useCallback(
    (dbId: string, propId: string, optId: string) =>
      patchDb(dbId, (db) => ({
        ...db,
        properties: db.properties.map((p) =>
          p.id === propId
            ? {
                ...p,
                options: (p.options ?? []).filter((o) => o.id !== optId),
                defaultOptionId: p.defaultOptionId === optId ? undefined : p.defaultOptionId,
              }
            : p
        ),
        // Strip the deleted option from every row that referenced it.
        rows: db.rows.map((r) => {
          const v = r.cells[propId];
          if (v === optId) return { ...r, cells: { ...r.cells, [propId]: null } };
          if (Array.isArray(v) && v.includes(optId)) {
            return { ...r, cells: { ...r.cells, [propId]: v.filter((x) => x !== optId) } };
          }
          return r;
        }),
      })),
    [patchDb]
  );

  const updateView = useCallback(
    (dbId: string, viewId: string, patch: Partial<DatabaseView>) =>
      patchDb(dbId, (db) => ({
        ...db,
        views: db.views.map((v) => (v.id === viewId ? { ...v, ...patch } : v)),
      })),
    [patchDb]
  );

  const deleteProperty = useCallback(
    (dbId: string, propId: string) =>
      patchDb(dbId, (db) => {
        // The first (title) property is protected.
        if (db.properties[0]?.id === propId) return db;
        return {
          ...db,
          properties: db.properties.filter((p) => p.id !== propId),
          rows: db.rows.map((r) => {
            const cells = { ...r.cells };
            delete cells[propId];
            return { ...r, cells };
          }),
        };
      }),
    [patchDb]
  );

  const addRow = useCallback(
    (dbId: string, cells: Record<string, CellValue> = {}) => {
      const id = uid();
      patchDb(dbId, (db) => {
        const seq = db.nextSeq ?? db.rows.length + 1;
        const now = Date.now();
        // Pre-fill select defaults; explicitly passed cells (e.g. a kanban
        // column's group value) win.
        const filled = { ...cells };
        for (const p of db.properties) {
          const def = p.defaultOptionId;
          if (!def || p.id in filled) continue;
          if (!(p.options ?? []).some((o) => o.id === def)) continue;
          if (p.type === "select") filled[p.id] = def;
          else if (p.type === "multiselect") filled[p.id] = [def];
        }
        return {
          ...db,
          nextSeq: seq + 1,
          rows: [...db.rows, { id, cells: filled, createdAt: now, updatedAt: now, seq }],
        };
      });
      return id;
    },
    [patchDb]
  );

  const updateCell = useCallback(
    (dbId: string, rowId: string, propId: string, value: CellValue) =>
      patchDb(dbId, (db) => ({
        ...db,
        rows: db.rows.map((r) =>
          r.id === rowId
            ? { ...r, cells: { ...r.cells, [propId]: value }, updatedAt: Date.now() }
            : r
        ),
      })),
    [patchDb]
  );

  const deleteRow = useCallback(
    (dbId: string, rowId: string) =>
      patchDb(dbId, (db) => ({ ...db, rows: db.rows.filter((r) => r.id !== rowId) })),
    [patchDb]
  );

  const updateDatabase = useCallback(
    (dbId: string, fn: (db: Database) => Database) => patchDb(dbId, fn),
    [patchDb]
  );

  const snapshotData = useMemo(() => ({ lists: databases }), [databases]);
  const snapshot = useCallback(() => snapshotData, [snapshotData]);
  const replaceAll = useCallback((data: ListsData) => setDatabases(normalizeItemOrder(migrateDatabases(data.lists ?? {}))), []);

  return {
    snapshot,
    replaceAll,
    loaded,
    loadError,
    flush,
    reload: load,
    lists: allLists(),
    databases: databasesList(),
    topLevelDbItems: topLevelDbItems(),
    folders: foldersList(),
    listsInFolder,
    getList,
    getDatabase,
    createDatabase,
    createSimple,
    updateList,
    adopt,
    createFolder,
    renameFolder,
    deleteFolder,
    moveDbItem,
    renameDatabase,
    deleteDatabase,
    setActiveView,
    addView,
    deleteView,
    renameView,
    addProperty,
    duplicateProperty,
    updateProperty,
    deleteProperty,
    reorderProperties,
    addSelectOption,
    updateSelectOption,
    deleteSelectOption,
    updateView,
    addRow,
    updateCell,
    deleteRow,
    updateDatabase,
  };
}
