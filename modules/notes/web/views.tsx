import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { pageHtml, pageMarkdown } from "./lib/exportPage";
import { AiOff, downloadFile, fileName, useHideFromAi, useProjectGroups, ProjectGroupHead, uses12Hour, PageFrame, StoredImg, useDialog, useRouter, type ModuleViewProps } from "@cortex/core";
import { dateLocale, Button, InlineRename, Sidebar, OverflowMenu, usePhone } from "hexium";
import "./notes.css";
import "./editor.css";
import { useStoreContext } from "./context";
import type { Folder, Page } from "./types";
import { buildPath, buildRouteTable, parsePath, selectionTitle, type Selection } from "./lib/routes";
import { pickImage } from "./lib/image";
import { PageDndProvider, PageTree, usePageDnd } from "./components/PageTree";
import { Editor, setToolbarPref, useToolbarPref } from "./components/Editor";
import { Icon, isIconName } from "./components/Icon";
import { IconPicker } from "./components/IconPicker";
import { LinkedFrom } from "./components/LinkedFrom";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { BASE, LastSelection } from "./selection";

/*
 * Notes views (sidebar + pages). Loaded on demand: this file pulls
 * in Tiptap and the full icon set, which only Notes needs.
 */

/** Route data (path ↔ entity) for the current store contents. */
function useRoutes() {
  const store = useStoreContext();
  const data = store.snapshot();
  const table = useMemo(() => buildRouteTable(data), [data]);
  return { data, table };
}

/**
 * Current selection, read from the URL. Paths are built from names, so a
 * rename makes the current path stale for a moment: if it no longer
 * resolves but the last selected item still exists, keep that item (the page
 * then rewrites the address bar to its new path).
 */
function useSelection(subpath: string): Selection {
  const store = useStoreContext();
  const { data, table } = useRoutes();
  const last = useContext(LastSelection);
  return useMemo(() => {
    if (subpath === "/" || smartOf(subpath)) return (last.current = null);
    const hit = parsePath(subpath, data, table);
    if (hit) return (last.current = hit);
    const prev = last.current;
    if (prev && store.pages[prev.id]) return prev;
    return null;
  }, [subpath, data, table, last, store]);
}

/**
 * Opens an item once it has a route. A just-created page isn't in
 * the route table until the store re-renders, so navigation waits for it.
 */
function useOpenWhenRouted(): (s: Selection) => void {
  const { navigate } = useRouter();
  const { table } = useRoutes();
  const [pending, setPending] = useState<Selection>(null);
  useEffect(() => {
    if (pending && table.pathOf.has(`${pending.kind}:${pending.id}`)) {
      navigate(BASE + buildPath(pending, table));
      setPending(null);
    }
  }, [pending, table, navigate]);
  return setPending;
}

function SectionHead({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="notes-side-head">
      <span className="cx-label">{label}</span>
      <span className="notes-side-actions">{children}</span>
    </div>
  );
}

/** Smart views at /notes/<id>. */
const SMART = [
  { id: "recents", label: "Recents", icon: "clock", subtitle: "Pages you edited most recently." },
  { id: "favourites", label: "Favourites", icon: "star", subtitle: "Pages you starred. Star a page from its top bar." },
  { id: "templates", label: "Templates", icon: "layout-template", subtitle: "Pages offered when you make a new page." },
] as const;
type SmartId = (typeof SMART)[number]["id"];
const smartOf = (subpath: string) => SMART.find((v) => `/${v.id}` === subpath.replace(/\/$/, ""));

function smartPages(pages: Page[], id: SmartId): Page[] {
  if (id === "recents") return [...pages].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20);
  if (id === "favourites") return pages.filter((p) => p.favourite).sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  return pages.filter((p) => p.template).sort((a, b) => (a.title || "").localeCompare(b.title || ""));
}

/** New page: blank, or a copy of a template (content, icon, cover). */
function useNewPage() {
  const store = useStoreContext();
  const dialog = useDialog();
  const setPending = useOpenWhenRouted();
  return async (folderId: string | null = null) => {
    const templates = smartPages(Object.values(store.pages), "templates");
    let from: Page | undefined;
    if (templates.length) {
      const choice = await dialog.choose("New page", [{ label: "Blank page", value: "" }, ...templates.map((t) => ({ label: t.title || "Untitled", value: t.id }))]);
      if (choice === null) return;
      from = choice ? store.pages[choice] : undefined;
    }
    const id = store.createPage(null, from ? from.title || "Untitled" : "Untitled", {
      folderId,
      ...(from ? { content: from.content, icon: from.icon, iconColor: from.iconColor, cover: from.cover, fullWidth: from.fullWidth } : {}),
    });
    setPending({ kind: "page", id });
  };
}

export function NotesSidebar({ subpath }: ModuleViewProps) {
  const store = useStoreContext();
  const { navigate } = useRouter();
  const sel = useSelection(subpath);
  const { table } = useRoutes();
  const open = (s: Selection) => navigate(BASE + buildPath(s, table));
  const setPending = useOpenWhenRouted();
  const newPage = useNewPage();
  const smart = smartOf(subpath);
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null);
  const all = Object.values(store.pages);
  const projects = useProjectGroups("pageIds", (id) => !!store.pages[id] && !store.pages[id].parentId);
  const tree = (folderId: string | null, root = false, only?: string[]) => (
    <PageTree
      store={store}
      parentId={null}
      folderId={folderId}
      root={root}
      hide={projects.hidden}
      only={only}
      depth={folderId ? 1 : 0}
      selectedId={sel?.kind === "page" ? sel.id : null}
      onSelect={(id) => open({ kind: "page", id })}
      onCreatedSelect={(id) => setPending({ kind: "page", id })}
    />
  );

  return (
    <Sidebar
      title="Notes"
      className="notes-side"
      actions={<Button size="sm" variant="ghost" icon="plus" aria-label="New page" title="New page" onClick={() => void newPage()} />}
      footer={<span className="notes-side-count">{all.length} pages</span>}
    >
      <ul className="cx-side__list">
        {SMART.map((v) => {
          const n = v.id === "recents" ? undefined : smartPages(all, v.id).length;
          return (
            <li key={v.id}>
              <button type="button" className="cx-nav" aria-current={smart?.id === v.id ? "page" : undefined} onClick={() => navigate(`${BASE}/${v.id}`)}>
                <Icon name={v.icon} size={16} />
                <span className="cx-nav__label">{v.label}</span>
                {!!n && <span className="cx-nav__count">{n}</span>}
              </button>
            </li>
          );
        })}
      </ul>
      <SectionHead label="Pages">
        <Button size="sm" variant="ghost" icon="plus" aria-label="New page" title="New page" onClick={() => void newPage()} />
        <Button size="sm" variant="ghost" icon="folder" aria-label="New folder" title="New folder" onClick={() => setRenamingFolder(store.createFolder())} />
      </SectionHead>
      {!store.loaded ? null : all.length === 0 && store.folders.length === 0 ? (
        <p className="notes-side-empty">No pages yet.</p>
      ) : (
        <PageDndProvider>
          {store.folders.map((f) => (
            <FolderRow key={f.id} folder={f} onNewPage={() => void newPage(f.id)} renaming={renamingFolder === f.id} onRenameEnd={() => setRenamingFolder(null)}>
              {tree(f.id)}
            </FolderRow>
          ))}
          {tree(null, true)}
          {projects.hidden.size > 0 && store.folders.length === 0 && store.rootsIn(null).every((pg) => projects.hidden.has(pg.id)) && <p className="notes-side-empty">No other pages.</p>}
          {projects.groups.length > 0 && (
            <>
              <SectionHead label="Projects" />
              {projects.groups.map((g) => (
                <div key={g.id}>
                  <ProjectGroupHead group={g} />
                  {tree(null, false, g.ids)}
                </div>
              ))}
            </>
          )}
        </PageDndProvider>
      )}
    </Sidebar>
  );
}

/** A sidebar folder: drop pages on it, rename, delete (its pages move out). Looks and behaves like a Lists folder. */
function FolderRow({ folder, onNewPage, renaming, onRenameEnd, children }: { folder: Folder; onNewPage: () => void; renaming: boolean; onRenameEnd: () => void; children: ReactNode }) {
  const store = useStoreContext();
  const dialog = useDialog();
  const dnd = usePageDnd();
  const [open, setOpen] = useState(true);
  const [over, setOver] = useState(false);
  const [menu, setMenu] = useState(false);
  const [renamingHere, setRenamingHere] = useState(false);
  const editing = renaming || renamingHere;
  const endRename = () => (setRenamingHere(false), onRenameEnd());
  const count = store.rootsIn(folder.id).length;
  return (
    <div className="notes-folder">
      <div
        className={`tree-row notes-folder__row${over ? " drop-inside" : ""}`}
        onClick={() => !editing && setOpen(!open)}
        onDragOver={(e) => {
          if (!dnd?.draggingId) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (dnd?.draggingId) store.movePage(dnd.draggingId, null, store.rootsIn(folder.id).length, folder.id);
          dnd?.end();
          setOpen(true);
        }}
      >
        <span className="tree-toggle">{open ? "▼" : "▶"}</span>
        <span className="tree-title">
          <Icon name={open ? "folder-open" : "folder"} size={14} className="tree-icon" />
          {editing ? (
            <InlineRename
              value={folder.name}
              className="db-rename-input"
              onCommit={(name) => {
                store.renameFolder(folder.id, name);
                endRename();
              }}
              onCancel={endRename}
            />
          ) : (
            <span title="Double-click to rename" onDoubleClick={(e) => (e.stopPropagation(), setRenamingHere(true))}>
              {folder.name || "Untitled folder"}
            </span>
          )}
        </span>
        <span className="tree-actions">
          <button className="row-btn" title="New page in this folder" onClick={(e) => (e.stopPropagation(), onNewPage())}>
            +
          </button>
          <span className="tree-menu-wrap">
            <button className="row-btn row-btn-menu" title="Folder menu" onClick={(e) => (e.stopPropagation(), setMenu(!menu))}>
              ⋯
            </button>
            {menu && (
              <>
                <div className="tree-menu-backdrop" onClick={(e) => (e.stopPropagation(), setMenu(false))} />
                <div className="tree-menu">
                  <button
                    className="tree-menu-item"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenu(false);
                      setRenamingHere(true);
                    }}
                  >
                    Rename
                  </button>
                  <button
                    className="tree-menu-item danger"
                    onClick={async (e) => {
                      e.stopPropagation();
                      setMenu(false);
                      const msg = count ? `Delete folder "${folder.name}"? Its ${count} page${count === 1 ? "" : "s"} move out of the folder.` : `Delete folder "${folder.name}"?`;
                      if (await dialog.confirm(msg, { confirmLabel: "Delete", danger: true })) store.deleteFolder(folder.id);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </>
            )}
          </span>
        </span>
      </div>
      {open && (count ? children : <p className="db-folder-empty">Empty. Drop a page here.</p>)}
    </div>
  );
}

/** Recents, Favourites or Templates. */
function SmartPage({ id }: { id: SmartId }) {
  const store = useStoreContext();
  const { navigate } = useRouter();
  const { table } = useRoutes();
  const newPage = useNewPage();
  const v = SMART.find((x) => x.id === id)!;
  const pages = smartPages(Object.values(store.pages), id);
  const trail = (p: Page) => {
    const out: string[] = [];
    let cur = p.parentId ? store.pages[p.parentId] : undefined;
    while (cur) {
      out.unshift(cur.title || "Untitled");
      cur = cur.parentId ? store.pages[cur.parentId] : undefined;
    }
    const f = p.parentId === null && p.folderId ? store.folders.find((x) => x.id === p.folderId) : undefined;
    return [...(f ? [f.name] : []), ...out].join(" / ");
  };
  return (
    <PageFrame
      crumbs={["Notes", v.label]}
      title={v.label}
      subtitle={v.subtitle}
      actions={id === "templates" && pages.length > 0 ? <Button size="sm" variant="secondary" icon="plus" onClick={() => void newPage()}>New page</Button> : undefined}
    >
      {pages.length === 0 ? (
        <p className="notes-side-empty">{id === "templates" ? "Mark a page as a template from its top bar." : "Nothing here yet."}</p>
      ) : (
        <ul className="notes-smart">
          {pages.map((p) => (
            <li key={p.id}>
              <button type="button" className="notes-smart__row" onClick={() => navigate(BASE + buildPath({ kind: "page", id: p.id }, table))}>
                {isIconName(p.icon) ? <Icon name={p.icon} size={18} color={p.iconColor} /> : <Icon name="file-text" size={18} />}
                <span className="notes-smart__title">{p.title || "Untitled"}</span>
                {trail(p) && <span className="notes-smart__trail">{trail(p)}</span>}
                <span className="notes-smart__when">{new Date(p.updatedAt).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" })}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </PageFrame>
  );
}

export function NotesPage({ subpath }: ModuleViewProps) {
  const store = useStoreContext();
  const { navigate } = useRouter();
  const { data, table } = useRoutes();
  const sel = useSelection(subpath);
  const openWhenRouted = useOpenWhenRouted();

  // Lists moved to their own app: old /notes/database/… links go there.
  const legacyList = subpath.startsWith("/database/") ? subpath.slice("/database".length) : null;
  useEffect(() => {
    if (legacyList) navigate(`/lists/l${legacyList}`, { replace: true });
  }, [legacyList, navigate]);

  // Search results link by id (the server doesn't know name-based paths).
  const byId = subpath.startsWith("/id/") ? subpath.slice(4).replace(/\/$/, "") : null;
  useEffect(() => {
    if (!byId || !store.loaded) return;
    const ok = store.pages[byId];
    navigate(ok ? BASE + buildPath({ kind: "page", id: byId }, table) : BASE, { replace: true });
  }, [byId, store.loaded, store.pages, table, navigate]);

  // Renames and moves change an item's path: rewrite the address bar in place.
  const canonical = sel ? buildPath(sel, table) : null;
  useEffect(() => {
    if (canonical && canonical !== subpath) navigate(BASE + canonical, { replace: true });
  }, [canonical, subpath, navigate]);

  const docTitle = selectionTitle(sel, data);
  useEffect(() => {
    document.title = docTitle ? `${docTitle} · Cortex` : "Notes · Cortex";
    return () => {
      document.title = "Cortex";
    };
  }, [docTitle]);

  if (store.loadError) {
    return (
      <PageFrame crumbs={["Notes"]} title="Couldn't load notes" subtitle={store.loadError}>
        <Button variant="secondary" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </PageFrame>
    );
  }
  if (!store.loaded) return <PageFrame crumbs={["Notes"]} />;
  const smartView = smartOf(subpath);
  if (smartView) return <SmartPage id={smartView.id} />;

  const page = sel?.kind === "page" ? store.pages[sel.id] : undefined;

  if (page) return <PageView page={page} />;
  return (
    <PageFrame
      crumbs={["Notes"]}
      title={subpath === "/" ? "Notes" : "Not found"}
      subtitle={subpath === "/" ? "Pick a page in the sidebar, or start a new one." : "This page doesn't exist. It may have been renamed or deleted."}
    >
      <div className="notes-empty-actions">
        {subpath === "/" ? (
          <Button variant="primary" icon="plus" onClick={() => openWhenRouted({ kind: "page", id: store.createPage(null, "Untitled") })}>
            New page
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => navigate(BASE)}>
            Back to Notes
          </Button>
        )}
      </div>
    </PageFrame>
  );
}

function PageView({ page }: { page: Page }) {
  const store = useStoreContext();
  const { navigate } = useRouter();
  const { table } = useRoutes();
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const justCreated = useRef(false);
  const openPage = (id: string) => navigate(BASE + buildPath({ kind: "page", id }, table));

  // A freshly created page opens with its title selected, ready to type.
  useEffect(() => {
    if (justCreated.current || page.title === "Untitled") {
      justCreated.current = false;
      if (Date.now() - page.createdAt < 3000) {
        titleRef.current?.focus();
        titleRef.current?.select();
      }
    }
  }, [page.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const trail = useMemo(() => {
    const out: Page[] = [];
    let cur: Page | undefined = page;
    while (cur) {
      out.unshift(cur);
      cur = cur.parentId ? store.pages[cur.parentId] : undefined;
    }
    return out;
  }, [page, store.pages]);

  const crumbs = [
    "Notes",
    ...trail.map((p, i) =>
      i === trail.length - 1 ? (
        p.title || "Untitled"
      ) : (
        <button key={p.id} type="button" className="notes-crumb" onClick={() => openPage(p.id)}>
          {p.title || "Untitled"}
        </button>
      ),
    ),
  ];

  const showToolbar = useToolbarPref();
  const [stats, setStats] = useState<{ words: number; chars: number } | null>(null);
  const dialog = useDialog();
  const phone = usePhone();
  const priv = useHideFromAi("notes", page.id);
  const exportPage = async () => {
    const kind = await dialog.choose("Export this page as", [
      { label: "Markdown", value: "md" },
      { label: "HTML, with its pictures", value: "html" },
    ]);
    if (!kind) return;
    try {
      downloadFile(fileName(page.title, kind), await (kind === "md" ? pageMarkdown(page) : pageHtml(page)), kind === "md" ? "text/markdown" : "text/html");
    } catch {
      await dialog.confirm("The page couldn't be exported. Try again.", { confirmLabel: "OK" });
    }
  };
  const setCover = async () => {
    const src = await pickImage();
    if (src) store.updatePage(page.id, { cover: src });
  };

  return (
    <PageFrame
      crumbs={crumbs}
      actions={
        <span className="notes-top-actions">
          <span className="icon-picker-anchor notes-top-picker">
            {!phone && <Button size="sm" variant="ghost" icon="smile" aria-label={page.icon ? "Change icon" : "Add icon"} title={page.icon ? "Change icon" : "Add icon"} onClick={() => setIconPickerOpen(true)} />}
            {iconPickerOpen && (
              <IconPicker
                current={page.icon}
                currentColor={page.iconColor}
                onPick={(icon) => store.updatePage(page.id, { icon })}
                onPickColor={(iconColor) => store.updatePage(page.id, { iconColor })}
                onClose={() => setIconPickerOpen(false)}
              />
            )}
          </span>
          {phone ? (
            <OverflowMenu
              label="Page options"
              items={[
                { label: page.favourite ? "Remove from favourites" : "Add to favourites", icon: "star", onSelect: () => store.updatePage(page.id, { favourite: !page.favourite }) },
                { label: page.icon ? "Change icon" : "Add icon", icon: "smile", onSelect: () => setIconPickerOpen(true) },
                { label: page.cover ? "Change cover" : "Add cover", icon: "image", onSelect: () => void setCover() },
                { label: showToolbar ? "Hide formatting toolbar" : "Show formatting toolbar", icon: "type", onSelect: () => setToolbarPref(!showToolbar) },
                { label: page.template ? "Stop using as a template" : "Use as a template", icon: "template", onSelect: () => store.updatePage(page.id, { template: !page.template }) },
                { label: "Export", icon: "download", onSelect: () => void exportPage() },
                ...(priv.ready ? [{ label: priv.label, icon: (priv.hidden ? "eye" : "eye-off") as "eye", onSelect: () => void priv.toggle() }] : []),
              ]}
            />
          ) : (
            <>
              <Button size="sm" variant="ghost" icon="type" aria-label="Formatting toolbar" title={showToolbar ? "Hide formatting toolbar" : "Show formatting toolbar"} aria-pressed={showToolbar} onClick={() => setToolbarPref(!showToolbar)} />
              <Button size="sm" variant="ghost" icon="image" aria-label={page.cover ? "Change cover" : "Add cover"} title={page.cover ? "Change cover" : "Add cover"} onClick={setCover} />
              <Button
                size="sm"
                variant="ghost"
                icon="widen"
                aria-label="Full width"
                title={page.fullWidth ? "Narrow width" : "Full width"}
                aria-pressed={!!page.fullWidth}
                onClick={() => store.updatePage(page.id, { fullWidth: !page.fullWidth })}
              />
              <Button
                size="sm"
                variant="ghost"
                icon="star"
                aria-label="Favourite"
                title={page.favourite ? "Remove from favourites" : "Add to favourites"}
                aria-pressed={!!page.favourite}
                onClick={() => store.updatePage(page.id, { favourite: !page.favourite })}
              />
              <Button
                size="sm"
                variant="ghost"
                icon="template"
                aria-label="Template"
                title={page.template ? "Stop using as a template" : "Use as a template"}
                aria-pressed={!!page.template}
                onClick={() => store.updatePage(page.id, { template: !page.template })}
              />
              <Button size="sm" variant="ghost" icon="download" aria-label="Export" title="Export this page" onClick={() => void exportPage()} />
              {priv.ready && <Button size="sm" variant="ghost" icon="eye-off" aria-label="Hide from AI" title={priv.label} aria-pressed={priv.hidden} onClick={() => void priv.toggle()} />}
            </>
          )}
        </span>
      }
    >
      <div className={`notes-root page${page.fullWidth ? " page--wide" : ""}`}>
        {page.cover && (
          <div className="page-cover">
            <StoredImg src={page.cover} alt="" />
            <span className="page-cover-actions">
              <Button size="sm" variant="secondary" onClick={setCover}>
                Change cover
              </Button>
              <Button size="sm" variant="secondary" onClick={() => store.updatePage(page.id, { cover: undefined })}>
                Remove
              </Button>
            </span>
          </div>
        )}

        <div className={`nx-page-head${page.cover ? " has-cover" : ""}${isIconName(page.icon) ? " has-icon" : ""}`}>
          {isIconName(page.icon) && (
            <button type="button" className="page-icon nx-page-icon" title="Change icon" aria-label="Change icon" onClick={() => setIconPickerOpen(true)}>
              <Icon name={page.icon} size={40} color={page.iconColor} />
            </button>
          )}
          {(!isIconName(page.icon) || !page.cover) && (
            <div className="nx-page-head__actions">
              {!isIconName(page.icon) && (
                <Button size="sm" variant="ghost" icon="smile" onClick={() => setIconPickerOpen(true)}>
                  Add icon
                </Button>
              )}
              {!page.cover && (
                <Button size="sm" variant="ghost" icon="image" onClick={setCover}>
                  Add cover
                </Button>
              )}
            </div>
          )}
          <TitleInput
            inputRef={titleRef}
            value={page.title}
            onChange={(title) => store.updatePage(page.id, { title })}
          />
        </div>

        <div className="page-meta">
          <span>Edited {new Date(page.updatedAt).toLocaleString(dateLocale(), { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: uses12Hour() })}</span>
          {stats && stats.words > 0 && (
            <span className="nx-stats" title={`${stats.chars.toLocaleString()} characters`}>
              {stats.words.toLocaleString()} {stats.words === 1 ? "word" : "words"} · {Math.max(1, Math.round(stats.words / 230))} min read
            </span>
          )}
          {page.template && <span className="notes-badge">Template</span>}
        </div>

        <ErrorBoundary>
          <AiOff.Provider value={priv.hidden}>
          <Editor
            page={page}
            subpages={store.childrenOf(page.id)}
            onChangeContent={(html) => store.updatePage(page.id, { content: html })}
            onCreateSubpage={() => {
              const id = store.createPage(page.id, "Untitled");
              return { id, title: "Untitled" };
            }}
            onCreatedNavigate={() => {
              justCreated.current = true;
            }}
            onOpenPage={openPage}
            onStats={setStats}
          />
          </AiOff.Provider>
        </ErrorBoundary>
        <LinkedFrom page={page} onOpen={openPage} />
      </div>
    </PageFrame>
  );
}


/**
 * The page title: wraps onto more lines instead of scrolling sideways. Enter
 * (or ArrowDown at the end) moves into the page; it never adds a line break.
 */
function TitleInput({ value, onChange, inputRef }: { value: string; onChange: (v: string) => void; inputRef: React.RefObject<HTMLTextAreaElement> }) {
  const fit = () => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(fit, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const intoPage = () => {
    const pm = document.querySelector<HTMLElement & { editor?: { commands: { focus: (p: string) => void } } }>(".notes-root .ProseMirror");
    // Focus synchronously (tiptap's focus waits a frame, and keys typed in
    // between would still land in the title), then place the caret.
    pm?.focus({ preventScroll: true });
    pm?.editor?.commands.focus("start");
  };
  return (
    <textarea
      ref={inputRef}
      className="page-title nx-page-title"
      rows={1}
      value={value}
      placeholder="Untitled"
      aria-label="Page title"
      spellCheck
      onChange={(e) => onChange(e.target.value.replace(/[\r\n]+/g, " "))}
      onKeyDown={(e) => {
        const el = e.currentTarget;
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          intoPage();
        } else if (e.key === "ArrowDown" && el.selectionStart === el.value.length) {
          e.preventDefault();
          intoPage();
        }
      }}
    />
  );
}
