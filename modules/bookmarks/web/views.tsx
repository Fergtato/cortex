import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from "react";
import { PageFrame, storeImageFile, useDialog, useRouter, type ModuleViewProps } from "@cortex/core";
import { LazyIcon } from "@cortex/icons/lazy";
import { SELECT_COLORS } from "@cortex/icons/colors";
import { Button, Icon, Input, Segmented } from "hexium";
import "./bookmarks.css";
import { KIND_LABELS, KINDS, searchText, type Bookmark, type Category, type Kind } from "../shared/types";
import { findLinks } from "../shared/links";
import { AddDialog } from "./add";
import { bytes, CatIcon, colorVar, CollectionPicker, KIND_ICON, MenuButton, Modal, Popover, treeOf } from "./components";
import { DetailModal } from "./detail";
import { Card, DRAG_TYPE, Masonry, Row, useProgressive } from "./grid";
import { BASE, useActions, useIndex, usePrefs, useStorage } from "./data";
import { ImportDialog, InboxPage, InboxTabs } from "./inbox";
import { ReaderPage } from "./reader";
import { closeGoesBack, markDetail } from "./detailHistory";

/* Bookmarks: sidebar (library, collections, tags) and the pages under /bookmarks. */

type Scope = { type: "all" | "inbox" | "later" | "favourites" | "archive" } | { type: "category"; id: string };

const NAV: { id: string; label: string; icon: "bookmark" | "inbox" | "clock" | "heart" | "archive" }[] = [
  { id: "/", label: "All bookmarks", icon: "bookmark" },
  { id: "/inbox", label: "Inbox", icon: "inbox" },
  { id: "/later", label: "Read later", icon: "clock" },
  { id: "/favourites", label: "Favourites", icon: "heart" },
  { id: "/archive", label: "Archive", icon: "archive" },
];

function inScope(i: Bookmark, scope: Scope, catIds: Set<string> | null): boolean {
  switch (scope.type) {
    case "all":
      return i.status !== "archived" && i.status !== "inbox";
    case "inbox":
      return i.status === "inbox";
    case "later":
      return i.status === "later";
    case "favourites":
      return i.favourite;
    case "archive":
      return i.status === "archived";
    case "category":
      return i.status !== "archived" && i.categoryIds.some((c) => catIds?.has(c));
  }
}

/** A collection and its sub-collections. */
function familyOf(id: string, categories: Category[]): Set<string> {
  return new Set([id, ...categories.filter((c) => c.parentId === id).map((c) => c.id)]);
}

/* ------------------------------------------------------------- sidebar */

export function BookmarksSidebar({ subpath }: ModuleViewProps) {
  const { navigate, search } = useRouter();
  const idx = useIndex();
  const act = useActions();
  const dialog = useDialog();
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<{ cat?: Category; parentId?: string | null } | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const tag = new URLSearchParams(search).get("tag");
  const live = idx.items.filter((i) => i.status !== "archived");
  const count = (id: string) => {
    const fam = familyOf(id, idx.categories);
    return live.filter((i) => i.categoryIds.some((c) => fam.has(c))).length;
  };
  const navCount: Record<string, number> = { "/": live.filter((i) => i.status !== "inbox").length, "/inbox": idx.items.filter((i) => i.status === "inbox").length, "/later": idx.items.filter((i) => i.status === "later").length, "/favourites": idx.items.filter((i) => i.favourite).length, "/archive": idx.items.filter((i) => i.status === "archived").length };
  const go = (to: string) => navigate(to === "/" ? BASE : `${BASE}${to}`);
  const group = (key: string, label: string, onAdd?: () => void, addLabel?: string) => (
    <div className="bm-side__group">
      <button type="button" className="cx-side__group" aria-expanded={!shut[key]} onClick={() => setShut({ ...shut, [key]: !shut[key] })}>
        <Icon name={shut[key] ? "chevron-right" : "chevron-down"} size={12} />
        {label}
      </button>
      {onAdd && (
        <button type="button" className="bm-side__add" aria-label={addLabel} title={addLabel} onClick={onAdd}>
          <Icon name="plus" size={14} />
        </button>
      )}
    </div>
  );
  const onDrop = (e: DragEvent, catId: string) => {
    setDropOn(null);
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    if (!raw) return;
    e.preventDefault();
    try {
      const ids = JSON.parse(raw) as string[];
      if (ids.length) void act.bulk({ ids, addCategoryIds: [catId] });
    } catch {
      /* not ours */
    }
  };
  const tree = treeOf(idx.categories);
  const isTop = (c: Category) => !c.parentId;

  return (
    <aside className="cx-side bm-side">
      <div className="cx-side__head">
        <span className="cx-side__title">Bookmarks</span>
        <span className="cx-side__actions">
          <Button size="sm" variant="ghost" icon="plus" aria-label="Save a bookmark" title="Save a bookmark" onClick={() => navigate(`${BASE}/add`)} />
        </span>
      </div>
      <div className="cx-side__body">
        <ul className="cx-side__list">
          {NAV.map((n) => (
            <li key={n.id}>
              <button type="button" className="cx-nav" aria-current={(n.id === "/" ? subpath === "/" && !tag : n.id === "/inbox" ? subpath.startsWith(n.id) : subpath === n.id) ? "page" : undefined} onClick={() => go(n.id)}>
                <Icon name={n.icon} size={16} />
                <span className="cx-nav__label">{n.label}</span>
                {idx.loaded && <span className="cx-nav__count">{navCount[n.id]}</span>}
              </button>
            </li>
          ))}
        </ul>

        <div className="cx-side__section">
          {group("cols", "Collections", () => setEditing({}), "New collection")}
          {!shut.cols && (
            <ul className="cx-side__list">
              {tree.map(({ cat, depth }) => (
                <li key={cat.id} className={`bm-side__col${dropOn === cat.id ? " is-drop" : ""}`} onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "link";
                  setDropOn(cat.id);
                }} onDragLeave={() => setDropOn((d) => (d === cat.id ? null : d))} onDrop={(e) => onDrop(e, cat.id)}>
                  <button type="button" className="cx-nav" style={{ paddingLeft: depth ? 30 : undefined }} aria-current={subpath === `/c/${cat.id}` ? "page" : undefined} onClick={() => go(`/c/${cat.id}`)}>
                    <CatIcon cat={cat} size={16} />
                    <span className="cx-nav__label">{cat.name}</span>
                    {cat.download && <Icon name="download" size={12} className="bm-side__dl" label="Downloads on a schedule" />}
                    <span className="cx-nav__count">{count(cat.id)}</span>
                  </button>
                  <MenuButton
                    className="bm-side__more"
                    label={`${cat.name} options`}
                    items={[
                      { label: "Edit", icon: "pencil", onSelect: () => setEditing({ cat }) },
                      isTop(cat) && { label: "New sub-collection", icon: "folder-plus", onSelect: () => setEditing({ parentId: cat.id }) },
                      { label: cat.download ? "Stop scheduled downloads" : "Download on a schedule", icon: "download", onSelect: () => void act.patchCategory(cat.id, { download: !cat.download }) },
                      {
                        label: "Delete",
                        icon: "trash",
                        danger: true,
                        onSelect: async () => {
                          const kids = idx.categories.filter((c) => c.parentId === cat.id).length;
                          const msg = `Delete “${cat.name}”${kids ? ` and its ${kids} sub-collection${kids > 1 ? "s" : ""}` : ""}? Bookmarks in it stay in your library.`;
                          if (!(await dialog.confirm(msg, { confirmLabel: "Delete", danger: true }))) return;
                          await act.removeCategory(cat.id);
                          if (subpath.startsWith(`/c/${cat.id}`)) navigate(BASE);
                        },
                      },
                    ]}
                  />
                </li>
              ))}
              {idx.loaded && !tree.length && (
                <li>
                  <button type="button" className="cx-nav cx-nav--add" onClick={() => setEditing({})}>
                    <Icon name="plus" size={16} />
                    <span className="cx-nav__label">New collection</span>
                  </button>
                </li>
              )}
            </ul>
          )}
        </div>

        {idx.tags.length > 0 && (
          <div className="cx-side__section">
            {group("tags", "Tags")}
            {!shut.tags && (
              <ul className="cx-side__list">
                {idx.tags.slice(0, 12).map(([t, n]) => (
                  <li key={t}>
                    <button type="button" className="cx-nav" aria-current={subpath === "/" && tag === t ? "page" : undefined} onClick={() => navigate(`${BASE}?tag=${encodeURIComponent(t)}`)}>
                      <Icon name="hash" size={16} />
                      <span className="cx-nav__label">{t}</span>
                      <span className="cx-nav__count">{n}</span>
                    </button>
                  </li>
                ))}
                <li>
                  <button type="button" className="cx-nav" aria-current={subpath === "/tags" ? "page" : undefined} onClick={() => go("/tags")}>
                    <Icon name="tag" size={16} />
                    <span className="cx-nav__label">All tags</span>
                    <span className="cx-nav__count">{idx.tags.length}</span>
                  </button>
                </li>
              </ul>
            )}
          </div>
        )}
        <StorageLine />
      </div>
      {editing && <CategoryDialog cat={editing.cat} parentId={editing.parentId ?? null} onClose={() => setEditing(null)} onCreated={(c) => go(`/c/${c.id}`)} />}
    </aside>
  );
}

/** How much Bookmarks keeps on disk, at the foot of the sidebar. */
function StorageLine() {
  const s = useStorage().data;
  const { navigate } = useRouter();
  if (!s) return null;
  return (
    <button type="button" className="bm-sidebar__storage" title="Storage and downloads" onClick={() => navigate("/settings/bookmarks/general")}>
      <Icon name="archive" size={12} />
      {bytes(s.total) || "0 KB"} stored
      {s.copiesCount > 0 && ` · ${s.copiesCount.toLocaleString()} ${s.copiesCount === 1 ? "copy" : "copies"}`}
    </button>
  );
}

/* ---------------------------------------------------------------- pages */

export function BookmarksPage({ subpath }: ModuleViewProps) {
  if (subpath.startsWith("/r/")) return <ReaderPage id={subpath.split("/")[2] ?? ""} />;
  if (subpath.startsWith("/tags")) return <TagsPage />;
  if (subpath.startsWith("/c/")) return <LibraryPage scope={{ type: "category", id: subpath.split("/")[2] ?? "" }} />;
  if (subpath.startsWith("/inbox/all")) return <LibraryPage scope={{ type: "inbox" }} />;
  if (subpath.startsWith("/inbox")) return <InboxPage />;
  if (subpath.startsWith("/later")) return <LibraryPage scope={{ type: "later" }} />;
  if (subpath.startsWith("/favourites")) return <LibraryPage scope={{ type: "favourites" }} />;
  if (subpath.startsWith("/archive")) return <LibraryPage scope={{ type: "archive" }} />;
  return <LibraryPage scope={{ type: "all" }} adding={subpath.startsWith("/add")} />;
}

const SORTS = [
  { value: "new", label: "Newest first" },
  { value: "old", label: "Oldest first" },
  { value: "edited", label: "Recently edited" },
  { value: "title", label: "Title" },
  { value: "site", label: "Site" },
] as const;

function sortItems(items: Bookmark[], sort: string): Bookmark[] {
  const out = [...items];
  if (sort === "old") out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  else if (sort === "edited") out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  else if (sort === "title") out.sort((a, b) => (a.title || a.url).localeCompare(b.title || b.url, undefined, { sensitivity: "base" }));
  else if (sort === "site") out.sort((a, b) => (a.site || a.host).localeCompare(b.site || b.host, undefined, { sensitivity: "base" }) || b.createdAt.localeCompare(a.createdAt));
  else out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return out;
}

const editable = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest("input, textarea, select, [contenteditable=true], .bm-modal");

function LibraryPage({ scope, adding }: { scope: Scope; adding?: boolean }) {
  const { path, search, navigate } = useRouter();
  const idx = useIndex();
  const act = useActions();
  const { prefs, setPrefs, loaded: prefsLoaded } = usePrefs();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const q = params.get("q") ?? "";
  const kind = (params.get("kind") ?? "") as Kind | "";
  const tag = params.get("tag") ?? "";
  const site = params.get("site") ?? "";
  const sort = params.get("sort") ?? "new";
  const open = params.get("open");
  const [text, setText] = useState(q);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const lastPick = useRef<string | null>(null);
  const [add, setAdd] = useState<{ url: string } | null>(adding ? { url: params.get("url") ?? params.get("text")?.match(/https?:\/\/\S+/)?.[0] ?? "" } : null);
  const [dump, setDump] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const [editCat, setEditCat] = useState<Category | null>(null);
  const [notice, setNotice] = useState("");

  useEffect(() => setText(q), [q]);
  useEffect(() => {
    if (adding) setAdd({ url: params.get("url") ?? params.get("text")?.match(/https?:\/\/\S+/)?.[0] ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adding]);
  useEffect(() => {
    setSelected(new Set());
    setSelectMode(false);
  }, [path]);

  const setParam = useCallback(
    (patch: Record<string, string | null>, push = false) => {
      const p = new URLSearchParams(search);
      for (const [k, v] of Object.entries(patch)) {
        if (v) p.set(k, v);
        else p.delete(k);
      }
      const qs = p.toString();
      navigate(`${path}${qs ? `?${qs}` : ""}`, { replace: !push });
    },
    [search, path, navigate],
  );

  // search box → URL, after a pause
  useEffect(() => {
    if (text === q) return;
    const t = window.setTimeout(() => setParam({ q: text.trim() || null }), 200);
    return () => window.clearTimeout(t);
  }, [text, q, setParam]);

  const cat = scope.type === "category" ? idx.catById.get(scope.id) : undefined;
  const fam = useMemo(() => (scope.type === "category" ? familyOf(scope.id, idx.categories) : null), [scope, idx.categories]);
  const scoped = useMemo(() => idx.items.filter((i) => inScope(i, scope, fam)), [idx.items, scope, fam]);
  const names = useMemo(() => new Map(idx.categories.map((c) => [c.id, c.name])), [idx.categories]);
  const visible = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = scoped.filter((i) => (!kind || i.kind === kind) && (!tag || i.tags.includes(tag)) && (!site || i.host === site) && (!words.length || words.every((w) => searchText(i, i.categoryIds.map((c) => names.get(c) ?? "")).includes(w))));
    return sortItems(list, sort);
  }, [scoped, q, kind, tag, site, sort, names]);
  const kindsHere = useMemo(() => KINDS.filter((k) => scoped.some((i) => i.kind === k)), [scoped]);
  const order = useMemo(() => visible.map((i) => i.id), [visible]);
  const page = useProgressive(visible, `${path}?${q}|${kind}|${tag}|${site}|${sort}`);
  const selecting = selectMode || selected.size > 0;
  const filtered = !!(q || kind || tag || site);

  /* paste and drop: links open the add dialog, pictures are saved straight away */
  const savePictures = useCallback(
    async (files: File[]) => {
      const pics = files.filter((f) => /^image\/(png|jpeg|gif|webp|avif)$/.test(f.type)).slice(0, 20);
      if (!pics.length) return;
      setNotice(`Saving ${pics.length} picture${pics.length > 1 ? "s" : ""}…`);
      try {
        for (const f of pics) {
          const ref = await storeImageFile(f, { maxDim: 3200 });
          await act.create({ image: ref, title: f.name.replace(/\.[a-z0-9]+$/i, ""), categoryIds: scope.type === "category" ? [scope.id] : [], status: scope.type === "inbox" ? "inbox" : undefined });
        }
        setNotice("");
      } catch (e) {
        setNotice((e as Error).message);
      }
    },
    [act, scope],
  );
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (editable(e.target) || add || dump !== null || open) return;
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) {
        e.preventDefault();
        void savePictures(files);
        return;
      }
      const t = e.clipboardData?.getData("text/plain")?.trim() ?? "";
      const url = t.match(/^https?:\/\/\S+$/)?.[0];
      if (url) {
        e.preventDefault();
        setAdd({ url });
      } else if (findLinks(t).links.length) {
        // several links, or a message with one in it: into the inbox
        e.preventDefault();
        setDump(t);
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [add, dump, open, savePictures]);

  const external = (e: DragEvent) => !e.dataTransfer.types.includes(DRAG_TYPE) && (e.dataTransfer.types.includes("Files") || e.dataTransfer.types.includes("text/uri-list"));
  const dropHandlers = {
    onDragEnter: (e: DragEvent) => external(e) && setDropping(true),
    onDragOver: (e: DragEvent) => {
      if (!external(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (e: DragEvent) => {
      if (e.currentTarget === e.target || !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDropping(false);
    },
    onDrop: (e: DragEvent) => {
      if (!external(e)) return;
      e.preventDefault();
      setDropping(false);
      const files = Array.from(e.dataTransfer.files);
      if (files.length) return void savePictures(files);
      // a picture dragged from another tab: prefer the <img> over the link around it
      const html = e.dataTransfer.getData("text/html");
      const img = html.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i)?.[1];
      const url = img ?? e.dataTransfer.getData("text/uri-list").split("\n").find((l) => /^https?:/.test(l.trim()));
      if (url) setAdd({ url: url.trim() });
    },
  };

  /* selection */
  const pick = useCallback(
    (item: Bookmark, e: MouseEvent) => {
      e.stopPropagation();
      setSelected((cur) => {
        const next = new Set(cur);
        if (e.shiftKey && lastPick.current) {
          const a = order.indexOf(lastPick.current);
          const b = order.indexOf(item.id);
          if (a >= 0 && b >= 0) for (const id of order.slice(Math.min(a, b), Math.max(a, b) + 1)) next.add(id);
        } else if (next.has(item.id)) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
      lastPick.current = item.id;
    },
    [order],
  );
  const openItem = useCallback(
    (item: Bookmark) => {
      setParam({ open: item.id }, true);
      window.history.replaceState(markDetail(window.history.state), "");
    },
    [setParam],
  );
  const fav = useCallback((item: Bookmark) => void act.patch(item.id, { favourite: !item.favourite }), [act]);
  const dragIds = useCallback((item: Bookmark) => (selected.has(item.id) ? [...selected] : [item.id]), [selected]);
  const closeDetail = useCallback(() => {
    if (closeGoesBack(window.history.state)) window.history.back();
    else setParam({ open: null });
  }, [setParam]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editable(e.target) || open || add || dump !== null) return;
      if (e.key === "Escape" && selecting) {
        setSelected(new Set());
        setSelectMode(false);
      }
      if ((e.key === "a" || e.key === "A") && (e.metaKey || e.ctrlKey) && selecting) {
        e.preventDefault();
        setSelected(new Set(order));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, add, dump, selecting, order]);

  const title = scope.type === "category" ? (cat?.name ?? "Collection") : NAV.find((n) => n.id === (scope.type === "all" ? "/" : `/${scope.type}`))?.label ?? "Bookmarks";
  const crumbs = scope.type === "all" ? ["Bookmarks"] : scope.type === "category" && cat?.parentId && idx.catById.get(cat.parentId) ? ["Bookmarks", { label: idx.catById.get(cat.parentId)!.name, to: `${BASE}/c/${cat.parentId}` }, title] : ["Bookmarks", title];
  const kids = scope.type === "category" ? idx.categories.filter((c) => c.parentId === scope.id).sort((a, b) => a.position - b.position) : [];

  const toSort = scope.type === "all" ? idx.items.filter((i) => i.status === "inbox").length : 0;

  return (
    <PageFrame
      crumbs={crumbs}
      actions={
        <>
          {scope.type === "inbox" && (
            <Button size="sm" icon="download" onClick={() => setDump("")}>
              Add links
            </Button>
          )}
          {scope.type === "category" && cat && <Button size="sm" variant="ghost" icon="pencil" aria-label="Edit collection" title="Edit collection" onClick={() => setEditCat(cat)} />}
          <Button size="sm" variant="primary" icon="plus" onClick={() => setAdd({ url: "" })}>
            Save
          </Button>
        </>
      }
    >
      <div className={`bm-page${dropping ? " is-dropping" : ""}`} {...dropHandlers}>
        <header className="bm-head">
          <div className="bm-head__title">
            {cat && (
              <span className="bm-head__icon" style={{ color: colorVar(cat.color) }}>
                {cat.icon ? <LazyIcon name={cat.icon} size={22} /> : <span className="bm-catdot bm-catdot--lg" style={{ background: colorVar(cat.color) }} />}
              </span>
            )}
            <h1>{title}</h1>
            {idx.loaded && <span className="bm-head__count">{filtered ? `${visible.length} of ${scoped.length}` : scoped.length}</span>}
            {scope.type === "inbox" && <InboxTabs value="all" />}
            {toSort > 0 && (
              <Button size="sm" icon="inbox" className="bm-head__inbox" onClick={() => navigate(`${BASE}/inbox`)}>
                {toSort.toLocaleString()} to sort
              </Button>
            )}
          </div>
          {kids.length > 0 && (
            <div className="bm-subcols">
              {kids.map((k) => (
                <button key={k.id} type="button" className="bm-chip bm-chip--col" onClick={() => navigate(`${BASE}/c/${k.id}`)}>
                  <CatIcon cat={k} size={12} />
                  {k.name}
                  <span className="bm-chip__n">{idx.items.filter((i) => i.status !== "archived" && i.categoryIds.includes(k.id)).length}</span>
                </button>
              ))}
            </div>
          )}
        </header>

        {(scoped.length > 0 || filtered) && (
          <div className="bm-toolbar">
            <Input className="bm-search" icon="search" value={text} placeholder="Search" aria-label="Search bookmarks" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setText("")} />
            <div className="bm-kinds" role="group" aria-label="Kind">
              <button type="button" className="bm-kindchip" aria-pressed={!kind} onClick={() => setParam({ kind: null })}>
                All
              </button>
              {kindsHere.map((k) => (
                <button key={k} type="button" className="bm-kindchip" aria-pressed={kind === k} onClick={() => setParam({ kind: kind === k ? null : k })}>
                  <Icon name={KIND_ICON[k]} size={12} />
                  {KIND_LABELS[k].many}
                </button>
              ))}
            </div>
            <div className="bm-toolbar__end">
              <SortMenu value={sort} onChange={(v) => setParam({ sort: v === "new" ? null : v })} />
              <Segmented
                size="sm"
                aria-label="Layout"
                value={prefs.view === "list" ? "list" : prefs.cardStyle}
                onChange={(v) => prefsLoaded && setPrefs(v === "list" ? { view: "list" } : { view: "grid", cardStyle: v as "overlay" | "footer" })}
                options={[
                  { value: "overlay", label: <Icon name="image" size={14} label="Grid, details on hover" /> },
                  { value: "footer", label: <Icon name="grid" size={14} label="Grid, details below" /> },
                  { value: "list", label: <Icon name="list" size={14} label="List" /> },
                ]}
              />
              <Button size="sm" variant={selecting ? "secondary" : "ghost"} icon="check-square" aria-pressed={selecting} title="Select" aria-label="Select" onClick={() => {
                if (selecting) {
                  setSelected(new Set());
                  setSelectMode(false);
                } else setSelectMode(true);
              }} />
            </div>
          </div>
        )}

        {(tag || site) && (
          <div className="bm-filters">
            {tag && (
              <button type="button" className="bm-chip" onClick={() => setParam({ tag: null })}>
                #{tag}
                <Icon name="x" size={10} />
              </button>
            )}
            {site && (
              <button type="button" className="bm-chip" onClick={() => setParam({ site: null })}>
                {site}
                <Icon name="x" size={10} />
              </button>
            )}
          </div>
        )}

        {notice && <p className="bm-notice">{notice}</p>}

        {!idx.loaded ? (
          idx.error ? (
            <div className="bm-empty">
              <Icon name="x" size={22} />
              <p>Couldn't load your bookmarks.</p>
              <Button size="sm" onClick={() => void idx.query.refetch()}>Try again</Button>
            </div>
          ) : (
            <Skeleton />
          )
        ) : visible.length === 0 ? (
          filtered ? (
            <div className="bm-empty">
              <Icon name="search" size={22} />
              <p>Nothing matches.</p>
              <Button size="sm" onClick={() => navigate(path, { replace: true })}>Clear filters</Button>
            </div>
          ) : (
            <EmptyScope scope={scope} total={idx.items.length} onAdd={() => setAdd({ url: "" })} />
          )
        ) : prefs.view === "list" ? (
          <div className="bm-list">
            {page.shown.map((item) => (
              <Row key={item.id} item={item} selected={selected.has(item.id)} selecting={selecting} onOpen={openItem} onSelect={pick} onFavourite={fav} dragIds={dragIds} categories={idx.catById} />
            ))}
          </div>
        ) : (
          <Masonry items={page.shown} size={prefs.size} overlay={prefs.cardStyle === "overlay"} render={(item, i) => <Card key={item.id} item={item} index={i} selected={selected.has(item.id)} selecting={selecting} showDesc={prefs.showDesc} overlay={prefs.cardStyle === "overlay"} onOpen={openItem} onSelect={pick} onFavourite={fav} dragIds={dragIds} />} />
        )}
        {idx.loaded && page.more && <div ref={page.sentinel} className="bm-more" aria-hidden />}

        {dropping && (
          <div className="bm-drop" aria-hidden>
            <Icon name="download" size={24} />
            <span>Drop to save</span>
          </div>
        )}
      </div>

      {selecting && <BulkBar ids={[...selected]} all={order} onSelectAll={() => setSelected(new Set(order))} onDone={() => {
        setSelected(new Set());
        setSelectMode(false);
      }} scope={scope} />}
      {open && <DetailModal id={open} order={order} onClose={closeDetail} onGo={(id) => setParam({ open: id })} />}
      {dump !== null && <ImportDialog initial={dump} onClose={() => setDump(null)} onDone={() => navigate(`${BASE}/inbox`)} />}
      {add && (
        <AddDialog
          initialUrl={add.url}
          initialCategory={scope.type === "category" ? scope.id : undefined}
          toInbox={scope.type === "inbox"}
          popup={params.get("popup") === "1"}
          onClose={() => {
            setAdd(null);
            if (adding) navigate(BASE, { replace: true });
          }}
          onSaved={(item, existing) => {
            if (params.get("popup") === "1") return;
            setAdd(null);
            if (adding) navigate(`${BASE}?open=${item.id}`, { replace: true });
            else if (existing) setParam({ open: item.id }, true);
          }}
          onOpen={(id) => {
            setAdd(null);
            navigate(`${BASE}?open=${id}`, { replace: !!adding });
          }}
        />
      )}
      {editCat && <CategoryDialog cat={editCat} parentId={editCat.parentId} onClose={() => setEditCat(null)} />}
    </PageFrame>
  );
}

function Skeleton() {
  const heights = [220, 160, 280, 190, 240, 170, 300, 210];
  return (
    <div className="bm-skelgrid" aria-label="Loading">
      {heights.map((h, i) => (
        <span key={i} className="bm-skel bm-skel--card" style={{ height: h }} />
      ))}
    </div>
  );
}

function EmptyScope({ scope, total, onAdd }: { scope: Scope; total: number; onAdd: () => void }) {
  if (scope.type === "all" && total === 0) {
    return (
      <div className="bm-hero">
        <span className="bm-hero__icon"><Icon name="bookmark" size={26} /></span>
        <h2>Save anything from the web</h2>
        <p>Articles, videos, pins, TikToks, reels, products. Paste a link anywhere on this page, drop one in, or use the button.</p>
        <Button variant="primary" icon="plus" onClick={onAdd}>
          Save a bookmark
        </Button>
        <ul className="bm-hero__tips">
          <li><Icon name="link" size={14} />Paste a link with ⌘V / Ctrl+V</li>
          <li><Icon name="image" size={14} />Drop pictures or links on the page</li>
          <li><Icon name="bookmark" size={14} />One-click saving: the bookmarklet in Settings → Bookmarks</li>
        </ul>
      </div>
    );
  }
  const copy: Record<Scope["type"], string> = {
    all: "Nothing here yet: everything's archived or waiting in your inbox.",
    inbox: "Nothing to sort.",
    later: "Nothing to read later. Mark a bookmark Read later to keep it here.",
    favourites: "No favourites yet. Tap the heart on a bookmark.",
    archive: "Nothing archived.",
    category: "Nothing in this collection yet. Drag bookmarks onto it in the sidebar, or add them from a bookmark's details.",
  };
  return (
    <div className="bm-empty">
      <Icon name={scope.type === "inbox" ? "inbox" : scope.type === "later" ? "clock" : scope.type === "favourites" ? "heart" : scope.type === "archive" ? "archive" : "folder"} size={22} />
      <p>{copy[scope.type]}</p>
      {scope.type === "category" && (
        <Button size="sm" icon="plus" onClick={onAdd}>
          Save a bookmark here
        </Button>
      )}
    </div>
  );
}

function SortMenu({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const label = SORTS.find((s) => s.value === value)?.label ?? SORTS[0].label;
  return (
    <>
      <button ref={ref} type="button" className="cx-btn cx-btn--ghost cx-btn--sm bm-sort" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="sliders" size={14} />
        <span className="cx-btn__label">{label}</span>
      </button>
      {open && (
        <Popover anchor={ref.current} onClose={() => setOpen(false)} align="end" className="bm-menu">
          <div role="listbox" aria-label="Sort">
            {SORTS.map((s) => (
              <button key={s.value} type="button" role="option" aria-selected={s.value === value} className={`bm-menu__item${s.value === value ? " is-hi" : ""}`} onClick={() => {
                setOpen(false);
                onChange(s.value);
              }}>
                <span>{s.label}</span>
                {s.value === value && <Icon name="check" size={12} />}
              </button>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

/* ------------------------------------------------------------- bulk bar */

function BulkBar({ ids, all, onSelectAll, onDone, scope }: { ids: string[]; all: string[]; onSelectAll: () => void; onDone: () => void; scope: Scope }) {
  const idx = useIndex();
  const act = useActions();
  const dialog = useDialog();
  const [colsOpen, setColsOpen] = useState(false);
  const colRef = useRef<HTMLButtonElement>(null);
  const n = ids.length;
  const items = ids.map((id) => idx.byId.get(id)).filter((i): i is Bookmark => !!i);
  const inCats = [...new Set(items.flatMap((i) => i.categoryIds))].filter((c) => items.every((i) => i.categoryIds.includes(c)));
  const archived = items.length > 0 && items.every((i) => i.status === "archived");
  const run = (p: Promise<unknown>) => p.catch((e: Error) => void dialog.confirm(e.message, { confirmLabel: "OK" }));
  return (
    <div className="bm-bulk" role="toolbar" aria-label="Selected bookmarks">
      <span className="bm-bulk__count">{n ? `${n} selected` : "Select bookmarks"}</span>
      {n < all.length && (
        <button type="button" className="bm-link" onClick={onSelectAll}>
          Select all
        </button>
      )}
      <span className="bm-bulk__sep" />
      <button ref={colRef} type="button" className="cx-btn cx-btn--ghost cx-btn--sm" disabled={!n} onClick={() => setColsOpen((o) => !o)}>
        <Icon name="folder" size={14} />
        <span className="cx-btn__label">Collections</span>
      </button>
      {colsOpen && (
        <Popover anchor={colRef.current} onClose={() => setColsOpen(false)} width={280}>
          <CollectionPicker
            categories={idx.categories}
            value={inCats}
            onChange={(next) => {
              const added = next.filter((c) => !inCats.includes(c));
              const removed = inCats.filter((c) => !next.includes(c));
              void run(act.bulk({ ids, addCategoryIds: added, removeCategoryIds: removed }));
            }}
            onCreate={(name) => act.createCategory({ name })}
          />
        </Popover>
      )}
      <Button size="sm" variant="ghost" icon="tag" disabled={!n} onClick={async () => {
        const t = await dialog.prompt("Add tags (separate with commas)");
        if (t?.trim()) void run(act.bulk({ ids, addTags: t.split(",") }));
      }}>
        Tag
      </Button>
      <Button size="sm" variant="ghost" icon="clock" disabled={!n} onClick={() => void run(act.bulk({ ids, status: "later" }))}>
        Later
      </Button>
      {scope.type === "inbox" ? (
        <Button size="sm" variant="ghost" icon="check" disabled={!n} onClick={() => void run(act.bulk({ ids, status: "saved" }).then(onDone))}>
          Sorted
        </Button>
      ) : (
        <Button size="sm" variant="ghost" icon="inbox" disabled={!n} title="Move to the inbox, to sort one by one" onClick={() => void run(act.bulk({ ids, status: "inbox" }).then(onDone))}>
          Inbox
        </Button>
      )}
      <Button size="sm" variant="ghost" icon="archive" disabled={!n} onClick={() => void run(act.bulk({ ids, status: archived ? "saved" : "archived" }).then(scope.type !== "archive" || archived ? onDone : undefined))}>
        {archived ? "Unarchive" : "Archive"}
      </Button>
      <Button size="sm" variant="ghost" icon="trash" disabled={!n} onClick={async () => {
        if (await dialog.confirm(`Delete ${n} bookmark${n > 1 ? "s" : ""}?`, { confirmLabel: "Delete", danger: true })) {
          await run(act.remove(ids));
          onDone();
        }
      }}>
        Delete
      </Button>
      <span className="bm-bulk__sep" />
      <Button size="sm" variant="ghost" icon="x" aria-label="Done" title="Done (Esc)" onClick={onDone} />
    </div>
  );
}

/* --------------------------------------------------------- collections */

const ICONS = ["folder", "bookmark", "star", "heart", "home", "book-open", "newspaper", "video", "music", "image", "camera", "palette", "shirt", "shopping-bag", "gift", "utensils", "coffee", "chef-hat", "plane", "map-pin", "mountain", "car", "dumbbell", "bike", "gamepad-2", "code", "cpu", "briefcase", "graduation-cap", "lightbulb", "sparkles", "flame", "leaf", "flower-2", "dog", "cat", "baby", "users", "sofa", "lamp", "hammer", "wrench", "scissors", "pen-tool", "film", "tv", "headphones", "globe", "rocket", "calendar", "wallet", "trending-up", "brain", "flask-conical", "heart-pulse", "pill", "smile", "sun", "moon", "snowflake"];

export function CategoryDialog({ cat, parentId, onClose, onCreated }: { cat?: Category; parentId: string | null; onClose: () => void; onCreated?: (c: Category) => void }) {
  const idx = useIndex();
  const act = useActions();
  const [name, setName] = useState(cat?.name ?? "");
  const [parent, setParent] = useState<string | null>(cat ? cat.parentId : parentId);
  const [icon, setIcon] = useState(cat?.icon ?? "");
  const [color, setColor] = useState(cat?.color ?? "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const hasKids = !!cat && idx.categories.some((c) => c.parentId === cat.id);
  const parents = idx.categories.filter((c) => !c.parentId && c.id !== cat?.id).sort((a, b) => a.position - b.position);
  const save = async () => {
    if (!name.trim()) return setError("Name the collection");
    setBusy(true);
    try {
      if (cat) await act.patchCategory(cat.id, { name: name.trim(), parentId: parent, icon, color });
      else onCreated?.(await act.createCategory({ name: name.trim(), parentId: parent, icon, color }));
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal label={cat ? "Edit collection" : "New collection"} onClose={onClose} className="bm-catdlg">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="bm-add__head">
          <h2>{cat ? "Edit collection" : parentId ? "New sub-collection" : "New collection"}</h2>
          <Button size="sm" variant="ghost" icon="x" aria-label="Close" onClick={onClose} />
        </div>
        <div className="bm-catdlg__name">
          <span className="bm-catdlg__preview" style={{ color: colorVar(color) }}>
            {icon ? <LazyIcon name={icon} size={20} /> : <span className="bm-catdot bm-catdot--lg" style={{ background: colorVar(color) }} />}
          </span>
          <input autoFocus value={name} maxLength={80} placeholder="Name" aria-label="Name" onChange={(e) => setName(e.target.value)} />
        </div>
        {!hasKids && parents.length > 0 && (
          <label className="bm-field">
            <span className="cx-label">Inside</span>
            <select className="bm-select" value={parent ?? ""} onChange={(e) => setParent(e.target.value || null)}>
              <option value="">Nothing (top level)</option>
              {parents.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="bm-field">
          <span className="cx-label">Colour</span>
          <div className="bm-swatches" role="radiogroup" aria-label="Colour">
            <button type="button" role="radio" aria-checked={!color} className="bm-swatch bm-swatch--none" aria-label="No colour" onClick={() => setColor("")} />
            {SELECT_COLORS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={color === c} className="bm-swatch" style={{ background: `var(--sel-${c})` }} aria-label={c} title={c} onClick={() => setColor(c)} />
            ))}
          </div>
        </div>
        <div className="bm-field">
          <span className="cx-label">Icon</span>
          <div className="bm-icons" role="radiogroup" aria-label="Icon">
            <button type="button" role="radio" aria-checked={!icon} className="bm-iconpick" aria-label="No icon" title="No icon" onClick={() => setIcon("")}>
              <span className="bm-catdot" style={{ background: colorVar(color) }} />
            </button>
            {ICONS.map((i) => (
              <button key={i} type="button" role="radio" aria-checked={icon === i} className="bm-iconpick" aria-label={i} title={i} onClick={() => setIcon(i)}>
                <LazyIcon name={i} size={16} />
              </button>
            ))}
          </div>
        </div>
        {error && <p className="bm-error" role="alert">{error}</p>}
        <div className="bm-add__foot">
          <span className="bm-detail__spacer" />
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {cat ? "Save" : "Create"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ tags */

function TagsPage() {
  const idx = useIndex();
  const act = useActions();
  const dialog = useDialog();
  const { navigate } = useRouter();
  const [q, setQ] = useState("");
  const list = idx.tags.filter(([t]) => !q.trim() || t.includes(q.trim().toLowerCase()));
  const max = idx.tags[0]?.[1] ?? 1;
  return (
    <PageFrame crumbs={["Bookmarks", "Tags"]}>
      <div className="bm-page">
        <header className="bm-head">
          <div className="bm-head__title">
            <h1>Tags</h1>
            {idx.loaded && <span className="bm-head__count">{idx.tags.length}</span>}
          </div>
        </header>
        {idx.tags.length > 0 && (
          <div className="bm-toolbar">
            <Input className="bm-search" icon="search" value={q} placeholder="Find a tag" aria-label="Find a tag" onChange={(e) => setQ(e.target.value)} />
          </div>
        )}
        {idx.loaded && !idx.tags.length ? (
          <div className="bm-empty">
            <Icon name="hash" size={22} />
            <p>No tags yet. Add them to a bookmark from its details or when you save it.</p>
          </div>
        ) : (
          <ul className="bm-taglist">
            {list.map(([t, n]) => (
              <li key={t} className="bm-taglist__row">
                <button type="button" className="bm-taglist__name" onClick={() => navigate(`${BASE}?tag=${encodeURIComponent(t)}`)}>
                  <Icon name="hash" size={14} />
                  {t}
                </button>
                <span className="bm-taglist__bar" aria-hidden>
                  <span style={{ width: `${Math.max(4, (n / max) * 100)}%` }} />
                </span>
                <span className="bm-taglist__n">{n}</span>
                <MenuButton
                  label={`${t} options`}
                  items={[
                    {
                      label: "Rename",
                      icon: "pencil",
                      onSelect: async () => {
                        const to = await dialog.prompt("Rename tag (an existing name merges them)", t);
                        if (to?.trim() && to.trim().toLowerCase() !== t) await act.renameTag(t, to);
                      },
                    },
                    {
                      label: "Delete",
                      icon: "trash",
                      danger: true,
                      onSelect: async () => {
                        if (await dialog.confirm(`Remove #${t} from ${n} bookmark${n > 1 ? "s" : ""}?`, { confirmLabel: "Delete", danger: true })) await act.removeTag(t);
                      },
                    },
                  ]}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </PageFrame>
  );
}
