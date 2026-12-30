import {
  createContext,
  Fragment,
  useContext,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type ReactNode,
} from "react";
import { Icon } from "@cortex/icons";
import { isFolder, isSimple, type AnyList, type DbItem, type Folder } from "../types";
import type { Store } from "../store";
import { useDialog } from "@cortex/core";
import { InlineRename } from "./InlineRename";
import { Popover } from "./Popover";

type DropZone = "before" | "inside" | "after";

interface DndState {
  draggingId: string | null;
  /** Whether the dragged item is a folder (folders can't be nested). */
  draggingFolder: boolean;
  target: { id: string; zone: DropZone } | null;
  begin: (id: string, isFolder: boolean) => void;
  /** Puts a list in a project, or in none (when it was in none already, nothing happens). */
  place: (listId: string, projectId: string | null, index?: number) => void;
  hover: (id: string, zone: DropZone) => void;
  clear: (id: string) => void;
  end: () => void;
}

const DbDnd = createContext<DndState | null>(null);

interface Props {
  store: Store;
  selectedId: string | null;
  onOpenDatabase: (id: string) => void;
  /** Folder id whose name should open in inline-rename (freshly created). */
  renamingId?: string | null;
  onRenameEnd?: () => void;
  /** Open items per simple list, shown after the name. */
  counts?: Record<string, number>;
  /** Lists shown elsewhere in the sidebar (under a project), left out here. */
  hide?: ReadonlySet<string>;
}

const CountsContext = createContext<Record<string, number> | undefined>(undefined);
const HideContext = createContext<ReadonlySet<string> | undefined>(undefined);

/** A list's icon: its chosen one, else a default per type. */
export function ListGlyph({ list, size = 14 }: { list: AnyList; size?: number }) {
  return <Icon name={list.icon || (isSimple(list) ? "list-todo" : "table")} size={size} color={list.iconColor} className="tree-icon" />;
}

/**
 * One drag across the whole sidebar: the lists and folders above and the
 * projects below, so a list can go from one to the other. `onPlace` puts a
 * list in a project, or in none.
 */
export function ListDnd({ onPlace, children }: { onPlace: (listId: string, projectId: string | null, index?: number) => void; children: ReactNode }) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [draggingFolder, setDraggingFolder] = useState(false);
  const [target, setTarget] = useState<{ id: string; zone: DropZone } | null>(null);
  const dnd: DndState = {
    draggingId,
    draggingFolder,
    target,
    place: onPlace,
    // After the browser has taken its picture of the row: changing the page during dragstart can cancel the drag.
    begin: (id, isF) => {
      setTimeout(() => {
        setDraggingId(id);
        setDraggingFolder(isF);
      });
    },
    hover: (id, zone) => setTarget({ id, zone }),
    clear: (id) => setTarget((t) => (t?.id === id ? null : t)),
    end: () => {
      setDraggingId(null);
      setTarget(null);
    },
  };
  return <DbDnd.Provider value={dnd}>{children}</DbDnd.Provider>;
}

export function ListTree({
  store,
  selectedId,
  onOpenDatabase,
  renamingId = null,
  onRenameEnd,
  counts,
  hide,
}: Props) {
  const dnd = useContext(DbDnd)!;
  const items = hide?.size ? store.topLevelDbItems.filter((i) => !hide.has(i.id)) : store.topLevelDbItems;

  if (items.length === 0) {
    return (
      <p
        className={`empty-hint${dnd.target?.id === "top" ? " is-target" : ""}`}
        onDragOver={(e) => dnd.draggingId && (e.preventDefault(), dnd.hover("top", "inside"))}
        onDragLeave={() => dnd.clear("top")}
        onDrop={(e) => {
          e.preventDefault();
          const id = dnd.draggingId;
          dnd.end();
          if (!id) return;
          dnd.place(id, null);
          store.moveDbItem(id, null, 0);
        }}
      >
        {dnd.draggingId ? "Drop here to take it out of its project." : hide?.size ? "No other lists." : "No lists yet."}
      </p>
    );
  }

  return (
    <CountsContext.Provider value={counts}>
    <HideContext.Provider value={hide}>
      <ul className="db-list">
        {items.map((item) =>
          isFolder(item) ? (
            <FolderRow
              key={item.id}
              store={store}
              folder={item}
              selectedId={selectedId}
              onOpenDatabase={onOpenDatabase}
              autoRename={renamingId === item.id}
              onRenameEnd={onRenameEnd}
            />
          ) : (
            <DbRow
              key={item.id}
              store={store}
              db={item}
              selectedId={selectedId}
              onOpenDatabase={onOpenDatabase}
            />
          )
        )}
      </ul>
    </HideContext.Provider>
    </CountsContext.Provider>
  );
}

const CLOSED_KEY = "cortex.lists.closedProjects";
const readClosed = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]");
  } catch {
    return [];
  }
};

/**
 * The sidebar's Projects: each project folds like a folder and takes lists
 * dropped on it. Projects without lists show only while a list is dragged.
 */
export function ProjectTree({ store, groups, selectedId, onOpenDatabase, onOpenProject, counts }: { store: Store; groups: ListProject[]; selectedId: string | null; onOpenDatabase: (id: string) => void; onOpenProject: (id: string) => void; counts?: Record<string, number> }) {
  const dnd = useContext(DbDnd)!;
  const [closed, setClosed] = useState(() => new Set(readClosed()));
  const toggle = (id: string, open = closed.has(id)) => {
    const next = new Set(closed);
    if (open) next.delete(id);
    else next.add(id);
    setClosed(next);
    try {
      localStorage.setItem(CLOSED_KEY, JSON.stringify([...next]));
    } catch {
      /* storage unavailable: it still folds for this visit */
    }
  };
  const dragging = !!dnd.draggingId && !dnd.draggingFolder;
  const has = (g: ListProject) => g.listIds.some((id) => store.getList(id));
  // The rest go last, so the rows above don't move under the pointer.
  const shown = [...groups.filter(has), ...(dragging ? groups.filter((g) => !has(g)) : [])];
  return (
    <CountsContext.Provider value={counts}>
      <ul className="db-list">
        {shown.map((g) => {
          const lists = g.listIds.map((id) => store.getList(id)).filter((l): l is AnyList => !!l);
          const open = !closed.has(g.id);
          return (
            <Fragment key={g.id}>
              <li
                className={`db-list-row db-folder-row${dnd.target?.id === g.id ? " drop-inside" : ""}`}
                aria-expanded={open}
                onClick={() => toggle(g.id)}
                onDragOver={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  dnd.hover(g.id, "inside");
                }}
                onDragLeave={() => dnd.clear(g.id)}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = dnd.draggingId;
                  dnd.end();
                  if (!id || !dragging) return;
                  dnd.place(id, g.id);
                  toggle(g.id, true);
                }}
              >
                <span className="tree-toggle db-folder-toggle">{open ? "▼" : "▶"}</span>
                <span className="tree-icon lists-project-dot" style={{ background: g.colour ? `var(--sel-${g.colour})` : "var(--ink-300)" }} aria-hidden />
                <span className="db-list-name">{g.name}</span>
                <span className="tree-actions">
                  <button
                    type="button"
                    className="row-btn row-btn-menu"
                    title={`Open ${g.name} in Projects`}
                    aria-label={`Open ${g.name} in Projects`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenProject(g.id);
                    }}
                  >
                    ↗
                  </button>
                </span>
              </li>
              {open && lists.map((l) => <DbRow key={l.id} store={store} db={l} selectedId={selectedId} onOpenDatabase={onOpenDatabase} inFolder project={g} />)}
              {open && lists.length === 0 && <li className="db-folder-empty">Empty. Drop a list here.</li>}
            </Fragment>
          );
        })}
      </ul>
    </CountsContext.Provider>
  );
}

/** A project as the Lists sidebar needs it (from the `projects.groups` share). */
export interface ListProject {
  id: string;
  name: string;
  colour: string;
  listIds: string[];
}

/** Where a list's "Move to…" can put it: every project (undefined without Projects). */
export const ListProjects = createContext<ListProject[] | undefined>(undefined);

/** Common before/after drop math for a top-level row. */
function topLevelDrop(dnd: DndState, store: Store, targetItem: DbItem, zone: "before" | "after", dragId: string) {
  const items = store.topLevelDbItems;
  let idx = items.findIndex((it) => it.id === targetItem.id);
  if (zone === "after") idx += 1;
  dnd.place(dragId, null);
  store.moveDbItem(dragId, null, idx);
}

function DbRow({
  store,
  db,
  selectedId,
  onOpenDatabase,
  inFolder,
  project,
}: {
  store: Store;
  db: AnyList;
  selectedId: string | null;
  onOpenDatabase: (id: string) => void;
  inFolder?: boolean;
  /** The project it's shown under. */
  project?: ListProject;
}) {
  const dnd = useContext(DbDnd)!;
  const dialog = useDialog();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLSpanElement>(null);
  const [renaming, setRenaming] = useState(false);
  const projects = useContext(ListProjects);
  // The way to move a list without dragging: phones, keyboards.
  const moveTo = async () => {
    const pick = await dialog.choose(`Move "${db.name || "Untitled"}" to`, [
      ...(project || db.folderId ? [{ label: "Lists", value: "top" }] : []),
      ...store.folders.filter((f) => project || f.id !== db.folderId).map((f) => ({ label: `Folder: ${f.name}`, value: `f:${f.id}` })),
      ...(projects ?? []).filter((p) => p.id !== project?.id).map((p) => ({ label: `Project: ${p.name}`, value: `p:${p.id}` })),
    ]);
    if (!pick) return;
    if (pick.startsWith("p:")) return dnd.place(db.id, pick.slice(2));
    if (project) dnd.place(db.id, null);
    const folder = pick === "top" ? null : pick.slice(2);
    store.moveDbItem(db.id, folder, folder ? store.listsInFolder(folder).length : store.topLevelDbItems.length);
  };
  const canMove = !!project || !!db.folderId || store.folders.length > 0 || !!projects?.length;
  const count = useContext(CountsContext)?.[db.id];
  const dragging = dnd.draggingId === db.id;
  const zone = dnd.target?.id === db.id ? dnd.target.zone : null;
  // Databases never accept an "inside" drop (no nesting under a database).
  const showZone = zone === "inside" ? null : zone;

  function onDragOver(e: ReactDragEvent) {
    if (!dnd.draggingId || dnd.draggingId === db.id || (project && dnd.draggingFolder)) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.height) return;
    const z: DropZone = (e.clientY - rect.top) / rect.height < 0.5 ? "before" : "after";
    dnd.hover(db.id, z);
  }

  function onDrop(e: ReactDragEvent) {
    e.preventDefault();
    const dragId = dnd.draggingId;
    const z = dnd.target?.id === db.id ? dnd.target.zone : null;
    dnd.end();
    if (!dragId || dragId === db.id || z === "inside" || !z) return;
    if (project) {
      if (dnd.draggingFolder) return;
      // Its place among the project's other lists, not counting itself.
      const rest = project.listIds.filter((x) => x !== dragId);
      dnd.place(dragId, project.id, rest.indexOf(db.id) + (z === "after" ? 1 : 0));
    } else if (inFolder && db.folderId) {
      dnd.place(dragId, null);
      // Reorder within the same folder.
      const list = store.listsInFolder(db.folderId);
      let idx = list.findIndex((d) => d.id === db.id);
      if (z === "after") idx += 1;
      store.moveDbItem(dragId, db.folderId, idx);
    } else {
      topLevelDrop(dnd, store, db, z, dragId);
    }
  }

  return (
    <li
      className={
        `db-list-row${selectedId === db.id ? " selected" : ""}` +
        `${inFolder ? " db-in-folder" : ""}` +
        `${dragging ? " tree-dragging" : ""}` +
        `${showZone ? ` drop-${showZone}` : ""}`
      }
      draggable={!renaming}
      onClick={() => {
        if (!renaming) onOpenDatabase(db.id);
      }}
      onDragStart={(e) => {
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", db.id);
        dnd.begin(db.id, false);
      }}
      onDragEnd={() => dnd.end()}
      onDragOver={onDragOver}
      onDragLeave={() => dnd.clear(db.id)}
      onDrop={onDrop}
    >
      <span className="db-list-icon">
        <ListGlyph list={db} />
      </span>
      {renaming ? (
        <InlineRename
          value={db.name}
          className="db-list-name db-rename-input"
          onCommit={(name) => {
            store.renameDatabase(db.id, name);
            setRenaming(false);
          }}
          onCancel={() => setRenaming(false)}
        />
      ) : (
        <span
          className="db-list-name"
          title="Double-click to rename"
          onDoubleClick={(e) => {
            e.stopPropagation();
            setRenaming(true);
          }}
        >
          {db.name || "Untitled"}
        </span>
      )}
      {!!count && <span className="lists-count">{count}</span>}
      <span className="tree-actions">
        <span className="tree-menu-wrap" ref={menuRef}>
          <button
            className="row-btn row-btn-menu"
            title="List menu"
            draggable={false}
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((o) => !o);
            }}
          >
            ⋯
          </button>
          {menuOpen && (
            <Popover anchor={menuRef} onClose={() => setMenuOpen(false)} placement="bottom-end" className="ls-menu" role="menu" aria-label="List menu">
                <button
                  type="button"
                  role="menuitem"
                  className="ls-menu__item"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuOpen(false);
                    setRenaming(true);
                  }}
                >
                  Rename
                </button>
                {canMove && (
                  <button
                    type="button"
                    role="menuitem"
                    className="ls-menu__item"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuOpen(false);
                      void moveTo();
                    }}
                  >
                    Move to…
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="ls-menu__item is-danger"
                  onClick={async (e) => {
                    e.stopPropagation();
                    setMenuOpen(false);
                    const ok = await dialog.confirm(
                      `Delete list "${db.name || "Untitled"}" and everything in it?`,
                      { confirmLabel: "Delete", danger: true }
                    );
                    if (ok) store.deleteDatabase(db.id);
                  }}
                >
                  Delete
                </button>
            </Popover>
          )}
        </span>
      </span>
    </li>
  );
}

function FolderRow({
  store,
  folder,
  selectedId,
  onOpenDatabase,
  autoRename = false,
  onRenameEnd,
}: {
  store: Store;
  folder: Folder;
  selectedId: string | null;
  onOpenDatabase: (id: string) => void;
  autoRename?: boolean;
  onRenameEnd?: () => void;
}) {
  const dnd = useContext(DbDnd)!;
  const dialog = useDialog();
  const [open, setOpen] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLSpanElement>(null);
  const [renaming, setRenaming] = useState(false);
  const editing = renaming || autoRename;
  const endRename = () => {
    setRenaming(false);
    onRenameEnd?.();
  };
  const hide = useContext(HideContext);
  const children = hide?.size ? store.listsInFolder(folder.id).filter((l) => !hide.has(l.id)) : store.listsInFolder(folder.id);
  const dragging = dnd.draggingId === folder.id;
  const zone = dnd.target?.id === folder.id ? dnd.target.zone : null;
  // A folder can't be dropped inside another folder — only databases can nest.
  const allowInside = !dnd.draggingFolder;
  const showZone = zone === "inside" && !allowInside ? null : zone;

  function onDragOver(e: ReactDragEvent) {
    if (!dnd.draggingId || dnd.draggingId === folder.id) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.height) return;
    const frac = (e.clientY - rect.top) / rect.height;
    let z: DropZone = frac < 0.3 ? "before" : frac > 0.7 ? "after" : "inside";
    if (z === "inside" && !allowInside) z = frac < 0.5 ? "before" : "after";
    dnd.hover(folder.id, z);
  }

  function onDrop(e: ReactDragEvent) {
    e.preventDefault();
    const dragId = dnd.draggingId;
    const z = dnd.target?.id === folder.id ? dnd.target.zone : null;
    dnd.end();
    if (!dragId || dragId === folder.id || !z) return;
    if (z === "inside") {
      if (!allowInside) return;
      dnd.place(dragId, null);
      store.moveDbItem(dragId, folder.id, store.listsInFolder(folder.id).length);
      setOpen(true);
      return;
    }
    topLevelDrop(dnd, store, folder, z, dragId);
  }

  const menuItems = [
    {
      key: "rename",
      label: "Rename",
      danger: false,
      async action() {
        setMenuOpen(false);
        setRenaming(true);
      },
    },
    {
      key: "delete",
      label: "Delete",
      danger: true,
      async action() {
        setMenuOpen(false);
        const ok = await dialog.confirm(
          children.length
            ? `Delete folder "${folder.name}"? Its ${children.length} list${
                children.length === 1 ? "" : "s"
              } will move back to the top level.`
            : `Delete folder "${folder.name}"?`,
          { confirmLabel: "Delete", danger: true }
        );
        if (ok) store.deleteFolder(folder.id);
      },
    },
  ];

  return (
    <>
      <li
        className={
          `db-list-row db-folder-row${dragging ? " tree-dragging" : ""}` +
          `${showZone ? ` drop-${showZone}` : ""}`
        }
        draggable={!editing}
        onClick={() => {
          if (!editing) setOpen((o) => !o);
        }}
        onDragStart={(e) => {
          e.stopPropagation();
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", folder.id);
          dnd.begin(folder.id, true);
        }}
        onDragEnd={() => dnd.end()}
        onDragOver={onDragOver}
        onDragLeave={() => dnd.clear(folder.id)}
        onDrop={onDrop}
      >
        <span className="tree-toggle db-folder-toggle">{open ? "▼" : "▶"}</span>
        <Icon name={open ? "folder-open" : "folder"} size={14} className="tree-icon" />
        {editing ? (
          <InlineRename
            value={folder.name}
            className="db-list-name db-rename-input"
            onCommit={(name) => {
              store.renameFolder(folder.id, name);
              endRename();
            }}
            onCancel={endRename}
          />
        ) : (
          <span
            className="db-list-name"
            title="Double-click to rename"
            onDoubleClick={(e) => {
              e.stopPropagation();
              setRenaming(true);
            }}
          >
            {folder.name}
          </span>
        )}
        <span className="tree-actions">
          <span className="tree-menu-wrap" ref={menuRef}>
            <button
              className="row-btn row-btn-menu"
              title="Folder menu"
              draggable={false}
              onClick={(e) => {
                e.stopPropagation();
                setMenuOpen((o) => !o);
              }}
            >
              ⋯
            </button>
            {menuOpen && (
              <Popover anchor={menuRef} onClose={() => setMenuOpen(false)} placement="bottom-end" className="ls-menu" role="menu" aria-label="Folder menu">
                  {menuItems.map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      role="menuitem"
                      className={`ls-menu__item${item.danger ? " is-danger" : ""}`}
                      onClick={item.action}
                    >
                      {item.label}
                    </button>
                  ))}
              </Popover>
            )}
          </span>
        </span>
      </li>
      {open &&
        children.map((db) => (
          <DbRow
            key={db.id}
            store={store}
            db={db}
            selectedId={selectedId}
            onOpenDatabase={onOpenDatabase}
            inFolder
          />
        ))}
      {open && children.length === 0 && (
        <li className="db-folder-empty">Empty. Drop a list here.</li>
      )}
    </>
  );
}
