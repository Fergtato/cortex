import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, newId, PageFrame, pickImages, storedSrc, storeImageFile, uploadFile, useDialog, useModulePrefs, useRouter } from "@cortex/core";
import { Button, Icon, OverflowMenu, usePhone } from "hexium";
import "./canvas.css";
import { isAttached, type Board, type BoardData, type Edge, type Item, type ShapeKind } from "../shared/types";
import { BASE, canvasApi, KEY, useBoard, useBoardsMutation } from "./data";
import { boundsOf, centre, fitBox, toWorld, zoomAt, type Pt, type Viewport } from "./editor/geometry";
import { videoEmbed } from "./editor/items";
import { defaultKindOf, styleOf, withDefaults, type DefaultKind, type StyleDefaults } from "./editor/defaults";
import { Minimap } from "./editor/minimap";
import { StylePanel, Toolbar, ZoomBar, type StyleActions } from "./editor/panels";
import { Stage, type Tool } from "./editor/Stage";
import { addContent, cloneSelection, maxZ, minZ, removeIds, updateEdges, updateItems, useEditor } from "./editor/state";

const MermaidPanel = lazy(() => import("./editor/mermaid").then((m) => ({ default: m.MermaidPanel })));
const IconChooser = lazy(() => import("./editor/icons").then((m) => ({ default: m.IconChooser })));

const MAP_KEY = "cortex.canvas.minimap";
const readMap = () => {
  try {
    return localStorage.getItem(MAP_KEY) !== "off";
  } catch {
    return true;
  }
};

/*
 * The board editor page. Owns the live document: autosaves (debounced,
 * based on the last saved version so another tab's edits are never
 * silently overwritten), keyboard shortcuts, clipboard, drop and paste.
 * The viewport is remembered per device, not saved with the board.
 */

const CLIP = "cortex-canvas:";
let clipboard: { items: Item[]; edges: Edge[] } | null = null;
/** When the middle button last went down: Linux pastes the primary selection on middle click, which isn't a paste here. */
let middleAt = 0;

/**
 * A top-bar menu: a button and a list under it. Closes on a click outside,
 * Escape (focus goes back to the button) or picking an item; arrow keys move
 * between items. Positioned against its own wrapper, so the page's
 * transformed ancestors can't shift it.
 */
function TopMenu({ icon, label, disabled, busy, children }: { icon: "download" | "sliders"; label: string; disabled?: boolean; busy?: boolean; children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const items = () => [...(root.current?.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)") ?? [])];
  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const down = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [open]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      root.current?.querySelector<HTMLElement>(".cv-topmenu__btn")?.focus();
      return;
    }
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? list.length - 1 : null;
    if (to === null || !list.length) return;
    e.preventDefault();
    list[(to + list.length) % list.length].focus();
  };
  return (
    <span ref={root} className="cv-topmenu" onKeyDown={onKeyDown}>
      <Button size="sm" variant="ghost" icon={icon} title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} disabled={disabled || busy} className={`cv-topmenu__btn${open ? " is-open" : ""}`} onClick={() => setOpen(!open)} />
      {open && (
        <div className="cv-topmenu__list" role="menu" aria-label={label}>
          {children(() => setOpen(false))}
        </div>
      )}
    </span>
  );
}

function MenuItem({ children, onClick, checked, kind = "menuitem", hint }: { children: React.ReactNode; onClick: () => void; checked?: boolean; kind?: "menuitem" | "menuitemradio" | "menuitemcheckbox"; hint?: string }) {
  return (
    <button type="button" role={kind} aria-checked={kind === "menuitem" ? undefined : !!checked} className="cv-topmenu__item" onClick={onClick}>
      {kind !== "menuitem" && <span className="cv-topmenu__tick">{checked && <Icon name="check" size={14} />}</span>}
      <span className="cv-topmenu__label">{children}</span>
      {hint && <kbd className="cv-topmenu__kbd">{hint}</kbd>}
    </button>
  );
}

/** Export as PNG or SVG; the exporter is its own chunk, fetched on first use. */
function ExportMenu({ run, hasSelection, disabled }: { run: (format: "png" | "svg", selectionOnly: boolean) => Promise<void>; hasSelection: boolean; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const go = (close: () => void, format: "png" | "svg", sel: boolean) => async () => {
    close();
    setBusy(true);
    try {
      await run(format, sel);
    } finally {
      setBusy(false);
    }
  };
  return (
    <TopMenu icon="download" label="Export" disabled={disabled} busy={busy}>
      {(close) => (
        <>
          {hasSelection && <div className="cv-topmenu__group">Board</div>}
          <MenuItem onClick={go(close, "png", false)}>Board as PNG</MenuItem>
          <MenuItem onClick={go(close, "svg", false)}>Board as SVG</MenuItem>
          {hasSelection && (
            <>
              <div className="cv-topmenu__sep" role="separator" />
              <div className="cv-topmenu__group">Selection</div>
              <MenuItem onClick={go(close, "png", true)}>Selection as PNG</MenuItem>
              <MenuItem onClick={go(close, "svg", true)}>Selection as SVG</MenuItem>
            </>
          )}
        </>
      )}
    </TopMenu>
  );
}

const BACKGROUNDS: { value: BoardData["background"]; label: string }[] = [
  { value: "dots", label: "Dots" },
  { value: "grid", label: "Grid" },
  { value: "plain", label: "Plain" },
];

/** Board options: background, how line ends attach, snapping. */
function ViewMenu({ background, setBackground, fixedSides, toggleSides, snapOn, toggleSnap }: { background: BoardData["background"]; setBackground: (b: BoardData["background"]) => void; fixedSides: boolean; toggleSides: () => void; snapOn: boolean; toggleSnap: () => void }) {
  return (
    <TopMenu icon="sliders" label="Board options">
      {() => (
        <>
          <div className="cv-topmenu__group">Background</div>
          {BACKGROUNDS.map((b) => (
            <MenuItem key={b.value} kind="menuitemradio" checked={background === b.value} onClick={() => setBackground(b.value)}>
              {b.label}
            </MenuItem>
          ))}
          <div className="cv-topmenu__sep" role="separator" />
          <MenuItem kind="menuitemcheckbox" checked={snapOn} onClick={toggleSnap} hint="G">
            Snap to grid
          </MenuItem>
          <MenuItem kind="menuitemcheckbox" checked={fixedSides} onClick={toggleSides}>
            Lock line sides
          </MenuItem>
          <p className="cv-topmenu__note">{fixedSides ? "Lines stay on the sides you drew them to." : "Lines move to the side facing what they connect."}</p>
        </>
      )}
    </TopMenu>
  );
}

export function BoardPage({ id }: { id: string }) {
  const q = useBoard(id);
  const [version, setVersion] = useState(0);
  if (q.isError) {
    const status = q.error instanceof ApiError ? q.error.status : 0;
    return <PageFrame crumbs={["Canvas", "Board"]} title={status === 404 ? "Board not found" : "Couldn't load this board"} subtitle={status === 404 ? "It may have been deleted." : String(q.error)} />;
  }
  if (!q.data) return <PageFrame crumbs={["Canvas", "Board"]} />;
  return <Editor key={`${id}:${version}`} board={q.data} reload={async () => { await q.refetch(); setVersion((v) => v + 1); }} />;
}

const vpKey = (id: string) => `cortex.canvas.vp.${id}`;
function loadVp(id: string): Viewport | null {
  try {
    const v = JSON.parse(localStorage.getItem(vpKey(id)) ?? "null");
    return v && Number.isFinite(v.x) && Number.isFinite(v.y) && v.zoom > 0 ? v : null;
  } catch {
    return null;
  }
}

/** Files in a drop or paste; some browsers list them only under `items`. */
function filesOf(dt: DataTransfer): File[] {
  const files = [...dt.files];
  if (files.length) return files;
  return [...dt.items].filter((i) => i.kind === "file").map((i) => i.getAsFile()).filter((f): f is File => !!f);
}

/** The picture in dragged or copied HTML, when the HTML is essentially one image. */
function imageInHtml(html: string): string | null {
  if (!html || !/<img\b/i.test(html)) return null;
  const doc = new DOMParser().parseFromString(html, "text/html");
  const imgs = doc.querySelectorAll("img");
  if (imgs.length !== 1 || (doc.body.textContent ?? "").trim().length > 200) return null;
  const src = imgs[0].getAttribute("src") ?? "";
  return /^(https?:\/\/|data:image\/)/i.test(src) ? src : null;
}

type SaveState = "saved" | "saving" | "unsaved" | "error" | "conflict";

function Editor({ board, reload }: { board: Board; reload: () => Promise<void> }) {
  const qc = useQueryClient();
  const dialog = useDialog();
  const { navigate } = useRouter();
  const phone = usePhone();
  const { state, api } = useEditor(board.data);
  const [title, setTitle] = useState(board.title);
  const [vp, setVpState] = useState<Viewport>(() => loadVp(board.id) ?? board.data.viewport);
  const setVp = useCallback((fn: (v: Viewport) => Viewport) => setVpState(fn), []);
  const [tool, setToolState] = useState<Tool>("select");
  const [shapeKind, setShapeKind] = useState<ShapeKind>("rect");
  const [editing, setEditingState] = useState<string | null>(null);
  const [diagram, setDiagram] = useState<string | null>(null);
  const [snapOn, setSnapOn] = useState(false);
  const [iconPick, setIconPick] = useState<"new" | string | null>(null);
  const [showMap, setShowMap] = useState(readMap);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [save, setSave] = useState<SaveState>("saved");
  const { prefs, setPrefs } = useModulePrefs<{ defaults?: StyleDefaults }>("canvas", {});
  const styleDefaults = prefs.defaults;
  const wrap = useRef<HTMLDivElement>(null);
  const live = useRef({ state, vp, editing });
  live.current = { state, vp, editing };

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ------------------------------------------------------- first view */
  useEffect(() => {
    // A new device opens on the content rather than an empty corner.
    if (loadVp(board.id) || !board.data.items.length) return;
    const b = boundsOf(board.data.items);
    const el = wrap.current;
    if (b && el) setVpState(fitBox(b, el.clientWidth, el.clientHeight));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(vpKey(board.id), JSON.stringify({ x: Math.round(vp.x), y: Math.round(vp.y), zoom: Math.round(vp.zoom * 1000) / 1000 }));
      } catch {
        /* private mode: fine */
      }
    }, 400);
    return () => clearTimeout(t);
  }, [vp, board.id]);

  /* ------------------------------------------------------------ saving */
  const saved = useRef({ data: board.data, at: board.updatedAt });
  const saving = useRef(false);
  const timer = useRef<number>();

  const doSave = useCallback(
    async (force = false) => {
      if (saving.current) return;
      const data = live.current.state.data;
      if (data === saved.current.data) return setSave("saved");
      saving.current = true;
      setSave("saving");
      try {
        const r = await canvasApi.save(board.id, { ...data, viewport: live.current.vp }, saved.current.at, force);
        saved.current = { data, at: r.updatedAt };
        void qc.invalidateQueries({ queryKey: [...KEY, "boards"] });
        setSave(live.current.state.data === data ? "saved" : "unsaved");
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          setSave("conflict");
          saving.current = false;
          const choice = await dialog.choose("This board was changed in another tab or on another device.", [
            { value: "reload", label: "Load the newer version" },
            { value: "keep", label: "Keep my version" },
          ]);
          if (choice === "reload") return void (await reload());
          if (choice === "keep") return void doSave(true);
          return;
        }
        setSave("error");
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => void doSave(), 5000);
      } finally {
        saving.current = false;
      }
      if (live.current.state.data !== saved.current.data) {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => void doSave(), 400);
      }
    },
    [board.id, qc, dialog, reload],
  );

  useEffect(() => {
    if (state.data === saved.current.data) return;
    setSave((s) => (s === "conflict" ? s : "unsaved"));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void doSave(), 800);
  }, [state.data, doSave]);

  // Leaving with unsaved changes: send them without waiting.
  useEffect(() => {
    const flush = () => {
      const data = live.current.state.data;
      if (data === saved.current.data || saving.current) return;
      void fetch(`/api/canvas/boards/${board.id}`, { method: "PUT", keepalive: true, credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ data: { ...data, viewport: live.current.vp }, baseUpdatedAt: saved.current.at }) }).catch(() => {});
    };
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("beforeunload", flush);
      window.clearTimeout(timer.current);
      flush();
      void qc.invalidateQueries({ queryKey: [...KEY, "boards"] });
    };
  }, [board.id, qc]);

  /* --------------------------------------------------------- editing */
  const setEditing = useCallback(
    (id: string | null) => {
      const prev = live.current.editing;
      if (prev === id) return;
      if (prev) {
        api.endGesture();
        // A text box left empty goes away.
        const it = live.current.state.data.items.find((i) => i.id === prev);
        if (it && it.kind === "text" && !it.text.trim()) api.change((d) => removeIds(d, [prev]), false);
      }
      if (id) {
        const it = live.current.state.data.items.find((i) => i.id === id);
        if (it?.kind === "mermaid") {
          setDiagram(id);
          return setEditingState(null);
        }
        api.checkpoint();
      }
      setEditingState(id);
    },
    [api],
  );

  const setTool = useCallback((t: Tool) => {
    setToolState(t);
    if (t !== "select") setEditing(null);
  }, [setEditing]);

  /* ------------------------------------------------------------ adding */
  const viewCentre = useCallback((): Pt => {
    const el = wrap.current;
    const v = live.current.vp;
    return toWorld(v, (el?.clientWidth ?? 800) / 2, (el?.clientHeight ?? 600) / 2);
  }, []);

  /** Where a new box goes: exactly at a drop point, or the nearest free spot to the view centre. */
  const place = useRef<"exact" | "free">("free");
  const addItem = useCallback(
    (item: Omit<Item, "id" | "z">, select = true): string => {
      const id = newId();
      const spot = place.current === "free" ? freeSpot(live.current.state.data.items, item) : item;
      api.change((d) => addContent(d, [{ ...item, x: spot.x, y: spot.y, id, z: maxZ(d) + 1 } as Item]));
      if (select) api.select([id]);
      return id;
    },
    [api],
  );

  const addImage = useCallback(
    async (src: string, at: Pt) => {
      const size = await new Promise<{ w: number; h: number }>((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth || 400, h: img.naturalHeight || 300 });
        img.onerror = () => resolve({ w: 400, h: 300 });
        img.src = storedSrc(src) ?? src;
      });
      const k = Math.min(1, 480 / size.w, 480 / size.h);
      const w = Math.round(size.w * k), h = Math.round(size.h * k);
      addItem({ kind: "image", x: at.x - w / 2, y: at.y - h / 2, w, h, src, fit: "cover" } as Omit<Item, "id" | "z">);
    },
    [addItem],
  );

  const addUrl = useCallback(
    async (url: string, at: Pt) => {
      if (videoEmbed(url)) return void addItem({ kind: "video", x: at.x - 240, y: at.y - 150, w: 480, h: 300, url } as Omit<Item, "id" | "z">);
      const looksImage = /\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i.test(url);
      // A picture address is copied to Cortex (works for addresses without an extension too).
      // If that fails, an obvious image address is shown from its site instead.
      if (looksImage) {
        try {
          const p = await canvasApi.preview(url);
          return addImage(p.isImage && p.image ? p.image : url, at);
        } catch {
          return addImage(url, at);
        }
      }
      const id = addItem({ kind: "link", x: at.x - 160, y: at.y - 60, w: 320, h: 120, url, title: "", description: "", image: "" } as Omit<Item, "id" | "z">);
      try {
        const p = await canvasApi.preview(url);
        if (p.isImage && p.image) {
          api.change((d) => removeIds(d, [id]), false);
          return addImage(p.image, at);
        }
        api.change((d) => updateItems(d, [id], (i) => (i.kind === "link" ? { ...i, title: p.title, description: p.description, image: p.image, h: p.image ? Math.max(i.h, 280) : i.description ? i.h : 120 } : i)), false);
      } catch {
        /* a plain card is fine */
      }
    },
    [addImage, addItem, api],
  );

  const addFiles = useCallback(
    async (files: File[], at: Pt) => {
      let k = 0;
      for (const f of files.slice(0, 20)) {
        const p = { x: at.x + k * 24, y: at.y + k * 24 };
        try {
          if (f.type.startsWith("image/")) {
            await addImage(await storeImageFile(f), p);
            k++;
          } else if (f.type.startsWith("video/")) {
            const ref = await uploadFile(f, f.name || "video");
            addItem({ kind: "video", x: p.x - 240, y: p.y - 150, w: 480, h: 300, url: ref } as Omit<Item, "id" | "z">);
            k++;
          }
        } catch (e) {
          await dialog.confirm(`Couldn't add ${f.name || "that file"}: ${(e as Error).message}`, { confirmLabel: "OK" });
        }
      }
    },
    [addImage, addItem, dialog],
  );

  const addText = useCallback(
    async (text: string, at: Pt) => {
      const t = text.trim();
      if (!t) return;
      if (/^https?:\/\/\S+$/i.test(t)) return addUrl(t, at);
      addItem({ kind: "text", x: at.x - 120, y: at.y - 15, w: Math.min(480, Math.max(160, t.length * 9)), h: 30, text: t.slice(0, 20_000), color: "ink", size: 20, align: "left" } as Omit<Item, "id" | "z">);
    },
    [addItem, addUrl],
  );

  /** An image source from another page: `data:` pictures are uploaded, addresses go through addUrl. */
  const addImageSrc = useCallback(
    async (src: string, at: Pt) => {
      if (src.startsWith("data:")) {
        const blob = await fetch(src).then((r) => r.blob()).catch(() => null);
        if (blob && blob.type.startsWith("image/")) return addFiles([new File([blob], `image.${blob.type.split("/")[1] || "png"}`, { type: blob.type })], at);
        return;
      }
      return addUrl(src, at);
    },
    [addFiles, addUrl],
  );

  const onDropData = useCallback(
    async (dt: DataTransfer, at: Pt) => {
      place.current = "exact";
      try {
        const files = filesOf(dt);
        if (files.length) return await addFiles(files, at);
        // An image dragged from another tab: its <img> beats the uri-list, which
        // holds the surrounding link's address when the image is inside one.
        const img = imageInHtml(dt.getData("text/html"));
        if (img) return await addImageSrc(img, at);
        const uri = dt.getData("text/uri-list").split("\n").find((l) => l && !l.startsWith("#"));
        await addText(uri || dt.getData("text/plain"), at);
      } finally {
        place.current = "free";
      }
    },
    [addFiles, addText, addImageSrc],
  );

  const chooseImages = async () => {
    const at = viewCentre();
    // Files go the board's own way (videos and several at once); links and search results come back stored.
    for (const ref of await pickImages({ multiple: true, accept: "image/*,video/*", onFiles: (files) => void addFiles(files, at) })) await addImage(ref, at);
  };

  const pickIcon = useCallback(
    (name: string) => {
      const target = iconPick;
      setIconPick(null);
      if (target && target !== "new") return api.change((d) => updateItems(d, [target], (i) => (i.kind === "icon" ? { ...i, name } : i)));
      const c = viewCentre();
      addItem(withDefaults("icon", { kind: "icon", x: c.x - 48, y: c.y - 48, w: 96, h: 96, name, color: "ink", width: 1.75 } as Omit<Item, "id" | "z">, styleDefaults));
      setToolState("select");
    },
    [iconPick, api, addItem, viewCentre, styleDefaults],
  );

  /** Replaces a Mermaid flowchart with editable shapes and lines, centred where it was. */
  const convertDiagram = useCallback(
    async (id: string) => {
      const it = live.current.state.data.items.find((i) => i.id === id);
      if (!it || it.kind !== "mermaid" || !wrap.current) return;
      const { flowchartToShapes } = await import("./editor/mermaid");
      const r = await flowchartToShapes(it.code, wrap.current);
      if ("error" in r) return void (await dialog.confirm(r.error, { confirmLabel: "OK" }));
      const dx = it.x + it.w / 2 - r.w / 2, dy = it.y + it.h / 2 - r.h / 2;
      const top = maxZ(live.current.state.data);
      const items = r.items.map((i) => ({ ...i, x: Math.round(i.x + dx), y: Math.round(i.y + dy), z: i.kind === "frame" ? minZ(live.current.state.data) - 1 + i.z / 1000 : top + i.z }));
      api.change((d) => addContent(removeIds(d, [id]), items, r.edges));
      api.select([...items.map((i) => i.id), ...r.edges.map((e) => e.id)]);
      setDiagram(null);
    },
    [api, dialog],
  );

  const embed = async () => {
    const url = await dialog.prompt("Paste a link or a YouTube or Vimeo address");
    if (!url?.trim()) return;
    const u = url.trim();
    if (!/^https?:\/\//i.test(u)) return void (await dialog.confirm("That needs to be a full link, starting with https://", { confirmLabel: "OK" }));
    await addUrl(u, viewCentre());
  };

  /* ------------------------------------------------------- selection ops */
  const selected = useMemo(() => {
    const set = new Set(state.sel);
    return { items: state.data.items.filter((i) => set.has(i.id)), edges: state.data.edges.filter((e) => set.has(e.id)) };
  }, [state.sel, state.data]);

  const duplicate = useCallback(() => {
    const s = live.current.state;
    const ids = s.sel.filter((id) => s.data.items.some((i) => i.id === id));
    if (!ids.length) return;
    const c = cloneSelection(s.data, ids, 24, 24);
    api.change((d) => addContent(d, c.items, c.edges));
    api.select([...c.items.map((i) => i.id), ...c.edges.map((e) => e.id)]);
  }, [api]);

  const remove = useCallback(() => {
    const s = live.current.state;
    const ids = s.sel.filter((id) => !s.data.items.find((i) => i.id === id)?.locked);
    if (!ids.length) return;
    api.change((d) => removeIds(d, ids));
    api.select([]);
  }, [api]);

  // "Set as default" applies when everything selected is one kind (or all lines).
  const defaultTarget = useMemo((): { kind: DefaultKind; from: Item | Edge } | null => {
    const { items, edges } = selected;
    if (edges.length && !items.length) return { kind: "line", from: edges[0] };
    if (!items.length || edges.length) return null;
    const kind = defaultKindOf(items[0]);
    return kind && items.every((i) => defaultKindOf(i) === kind) ? { kind, from: items[0] } : null;
  }, [selected]);
  const setDefaults = (next: StyleDefaults) => setPrefs({ defaults: next });

  const act: StyleActions = {
    defaults: defaultTarget && {
      kind: defaultTarget.kind,
      isSet: !!styleDefaults?.[defaultTarget.kind],
      set: () => setDefaults({ ...styleDefaults, [defaultTarget.kind]: styleOf(defaultTarget.kind, defaultTarget.from) }),
      reset: () => {
        const next = { ...styleDefaults };
        delete next[defaultTarget.kind];
        setDefaults(next);
      },
    },
    items: (patch) => api.change((d) => updateItems(d, state.sel, (i) => ({ ...i, ...(typeof patch === "function" ? patch(i) : patch) }) as Item)),
    edges: (patch) => api.change((d) => updateEdges(d, state.sel, (e) => ({ ...e, ...patch }))),
    front: () => api.change((d) => {
      let z = maxZ(d);
      return updateItems(d, state.sel, (i) => (i.kind === "frame" ? i : { ...i, z: ++z }));
    }),
    back: () => api.change((d) => {
      let z = minZ(d);
      return updateItems(d, state.sel, (i) => ({ ...i, z: --z }));
    }),
    lock: (on) => api.change((d) => updateItems(d, state.sel, (i) => ({ ...i, locked: on || undefined }))),
    duplicate,
    remove,
    editDiagram: () => selected.items[0] && setDiagram(selected.items[0].id),
    convertDiagram: () => selected.items[0] && void convertDiagram(selected.items[0].id),
    changeIcon: () => selected.items[0] && setIconPick(selected.items[0].id),
  };

  /* -------------------------------------------------------- view ops */
  const zoomBy = (f: number) => {
    const el = wrap.current!;
    setVp((v) => zoomAt(v, el.clientWidth / 2, el.clientHeight / 2, f));
  };
  const fit = useCallback(() => {
    const el = wrap.current;
    const s = live.current.state;
    const target = s.sel.length ? s.data.items.filter((i) => s.sel.includes(i.id)) : s.data.items;
    const b = boundsOf(target);
    if (el) setVpState(b ? fitBox(b, el.clientWidth, el.clientHeight, 64, 2) : { x: el.clientWidth / 2, y: el.clientHeight / 2, zoom: 1 });
  }, []);

  /* --------------------------------------------------------- keyboard */
  useEffect(() => {
    const keys: Record<string, Tool> = { v: "select", h: "hand", n: "note", t: "text", r: "shape", o: "shape", d: "shape", l: "line", a: "arrow", p: "pen", f: "frame", m: "mermaid" };
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      const s = live.current.state;
      if (mod && k === "z") {
        e.preventDefault();
        return e.shiftKey ? api.redo() : api.undo();
      }
      if (mod && k === "y") return e.preventDefault(), api.redo();
      if (mod && k === "a") return e.preventDefault(), api.select(s.data.items.map((i) => i.id));
      if (mod && k === "d") return e.preventDefault(), duplicate();
      if (mod) return;
      if (e.key === "Delete" || e.key === "Backspace") return e.preventDefault(), remove();
      if (e.key === "Escape") {
        setToolState("select");
        setDiagram(null);
        setIconPick(null);
        return api.select([]);
      }
      if (e.key === "Enter" && s.sel.length === 1) {
        const it = s.data.items.find((i) => i.id === s.sel[0]);
        if (it && (it.kind === "note" || it.kind === "text" || it.kind === "shape" || it.kind === "frame" || it.kind === "mermaid")) return e.preventDefault(), setEditing(it.id);
        if (s.data.edges.some((x) => x.id === s.sel[0])) return e.preventDefault(), setEditing(s.sel[0]);
      }
      if (e.key.startsWith("Arrow") && s.sel.length) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        return api.change((d) => updateItems(d, s.sel, (i) => (i.locked ? i : { ...i, x: i.x + dx, y: i.y + dy })));
      }
      if (k === "0") return setVp((v) => {
        const w = wrap.current!;
        return zoomAt(v, w.clientWidth / 2, w.clientHeight / 2, 1 / v.zoom);
      });
      if (k === "1") return fit();
      if (k === "=" || k === "+") return zoomBy(1.25);
      if (k === "-") return zoomBy(0.8);
      if (k === "g") return setSnapOn((x) => !x);
      if (k === "i") return e.preventDefault(), setIconPick("new");
      if (keys[k]) {
        if (k === "r") setShapeKind("rect");
        if (k === "o") setShapeKind("ellipse");
        if (k === "d") setShapeKind("diamond");
        setTool(keys[k]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [api, duplicate, remove, fit, setEditing, setTool, setVp]); // eslint-disable-line react-hooks/exhaustive-deps

  /* -------------------------------------------------------- clipboard */
  useEffect(() => {
    const typing = (e: Event) => (e.target as HTMLElement | null)?.closest?.("input, textarea, [contenteditable]");
    const copy = (e: ClipboardEvent, cut: boolean) => {
      if (typing(e)) return;
      const s = live.current.state;
      const set = new Set(s.sel);
      const items = s.data.items.filter((i) => set.has(i.id));
      if (!items.length) return;
      const ids = new Set(items.map((i) => i.id));
      const edges = s.data.edges.filter((x) => (!isAttached(x.from) || ids.has(x.from.item)) && (!isAttached(x.to) || ids.has(x.to.item)) && (isAttached(x.from) || isAttached(x.to) || set.has(x.id)));
      clipboard = { items, edges };
      e.clipboardData?.setData("text/plain", CLIP + JSON.stringify(clipboard));
      e.preventDefault();
      if (cut) remove();
    };
    const onCopy = (e: ClipboardEvent) => copy(e, false);
    const onCut = (e: ClipboardEvent) => copy(e, true);
    const onMiddle = (e: PointerEvent) => {
      if (e.button === 1) middleAt = Date.now();
    };
    const onPaste = (e: ClipboardEvent) => {
      if (typing(e) || (e.target as HTMLElement | null)?.closest?.("[role=dialog]")) return;
      if (Date.now() - middleAt < 1500) return void e.preventDefault();
      const dt = e.clipboardData;
      if (!dt) return;
      e.preventDefault();
      const files = filesOf(dt);
      const at = viewCentre();
      if (files.length) return void addFiles(files, at);
      const text = dt.getData("text/plain");
      // "Copy image" in some browsers gives only HTML with an <img>.
      const img = !text.trim() || /^https?:\/\/\S+$/i.test(text.trim()) ? imageInHtml(dt.getData("text/html")) : null;
      if (img) return void addImageSrc(img, at);
      let src = clipboard;
      if (text.startsWith(CLIP)) {
        try {
          src = JSON.parse(text.slice(CLIP.length));
        } catch {
          src = null;
        }
      } else if (text) return addText(text, at);
      if (!src?.items.length) return;
      // Paste centred on the view, as copies.
      const b = boundsOf(src.items)!;
      const c = centre(b);
      const tmp: BoardData = { ...live.current.state.data, items: [...live.current.state.data.items, ...src.items.filter((i) => !live.current.state.data.items.some((x) => x.id === i.id))], edges: [...live.current.state.data.edges, ...src.edges] };
      const copy = cloneSelection(tmp, [...src.items.map((i) => i.id), ...src.edges.map((x) => x.id)], at.x - c.x, at.y - c.y);
      api.change((d) => addContent(d, copy.items, copy.edges));
      api.select([...copy.items.map((i) => i.id), ...copy.edges.map((x) => x.id)]);
    };
    window.addEventListener("copy", onCopy);
    window.addEventListener("cut", onCut);
    window.addEventListener("paste", onPaste);
    // Pointer events, not mouse ones: the stage cancels pointerdown, which suppresses mousedown.
    window.addEventListener("pointerdown", onMiddle, true);
    window.addEventListener("pointerup", onMiddle, true);
    return () => {
      window.removeEventListener("pointerdown", onMiddle, true);
      window.removeEventListener("pointerup", onMiddle, true);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("cut", onCut);
      window.removeEventListener("paste", onPaste);
    };
  }, [api, addFiles, addText, addImageSrc, remove, viewCentre]);

  /* ---------------------------------------------------------- header */
  const rename = useBoardsMutation((t: string) => canvasApi.patch(board.id, { title: t }));
  const fav = useBoardsMutation((on: boolean) => canvasApi.patch(board.id, { favourite: on }));
  const [favourite, setFavourite] = useState(board.favourite);
  const del = useBoardsMutation(() => canvasApi.remove(board.id));
  const dup = useBoardsMutation(() => canvasApi.duplicate(board.id));

  const fixedSides = state.data.sides === "fixed";
  const diagramItem = diagram ? state.data.items.find((i) => i.id === diagram && i.kind === "mermaid") : undefined;
  const status = { saved: "Saved", saving: "Saving…", unsaved: "Unsaved changes", error: "Couldn't save. Retrying…", conflict: "Changed elsewhere" }[save];

  return (
    <PageFrame
      crumbs={[
        "Canvas",
        <button
          key="t"
          type="button"
          className="cv-title"
          title="Rename"
          onClick={async () => {
            const t = await dialog.prompt("Rename board", title);
            if (t?.trim()) {
              setTitle(t.trim());
              rename.mutate(t.trim());
            }
          }}
        >
          {title}
        </button>,
      ]}
      actions={
        <div className="cv-head">
          <span className={`cv-status cv-status--${save}`} role="status">{status}</span>
          {!phone && (
            <button type="button" className={`cv-iconbtn${favourite ? " is-on" : ""}`} aria-pressed={favourite} title={favourite ? "Remove from favourites" : "Add to favourites"} aria-label="Favourite" onClick={() => { setFavourite(!favourite); fav.mutate(!favourite); }}>
              <Icon name="heart" size={14} />
            </button>
          )}
          <ViewMenu
            background={state.data.background}
            setBackground={(b) => api.change((d) => ({ ...d, background: b }))}
            fixedSides={fixedSides}
            toggleSides={() => api.change((d) => ({ ...d, sides: fixedSides ? undefined : "fixed" }))}
            snapOn={snapOn}
            toggleSnap={() => setSnapOn((x) => !x)}
          />
          <ExportMenu
            run={async (format, selectionOnly) => {
              const stage = wrap.current?.querySelector<HTMLElement>(".cv-stage");
              if (!stage) return;
              const ids = new Set(state.sel);
              const items = selectionOnly ? state.data.items.filter((i) => ids.has(i.id)) : state.data.items;
              try {
                const { exportBoard } = await import("./editor/export");
                await exportBoard(stage, items, format, title);
              } catch (e) {
                await dialog.confirm(`Couldn't export: ${e instanceof Error && e.message ? e.message : "something on the board couldn't be drawn."}`, { confirmLabel: "OK" });
              }
            }}
            hasSelection={state.sel.some((id) => state.data.items.some((i) => i.id === id))}
            disabled={!state.data.items.length}
          />
          {phone ? (
            <OverflowMenu
              label="Board actions"
              items={[
                { label: favourite ? "Remove from favourites" : "Add to favourites", icon: "heart", onSelect: () => { setFavourite(!favourite); fav.mutate(!favourite); } },
                { label: "Duplicate board", icon: "copy", onSelect: () => dup.mutate(undefined, { onSuccess: (r) => navigate(`${BASE}/b/${(r as { id: string }).id}`) }) },
                {
                  label: "Delete board",
                  icon: "trash",
                  danger: true,
                  onSelect: async () => {
                    if (await dialog.confirm(`Delete "${title}"? This can't be undone.`, { confirmLabel: "Delete", danger: true })) {
                      saved.current.data = live.current.state.data; // nothing left to flush
                      del.mutate(undefined, { onSuccess: () => navigate(BASE) });
                    }
                  },
                },
              ]}
            />
          ) : (
            <>
            <Button size="sm" variant="ghost" icon="copy" title="Duplicate board" aria-label="Duplicate board" onClick={() => dup.mutate(undefined, { onSuccess: (r) => navigate(`${BASE}/b/${(r as { id: string }).id}`) })} />
            <Button
              size="sm"
              variant="ghost"
              icon="trash"
              title="Delete board"
              aria-label="Delete board"
              onClick={async () => {
                if (await dialog.confirm(`Delete "${title}"? This can't be undone.`, { confirmLabel: "Delete", danger: true })) {
                  saved.current.data = live.current.state.data; // nothing left to flush
                  del.mutate(undefined, { onSuccess: () => navigate(BASE) });
                }
              }}
            />
            </>
          )}
        </div>
      }
    >
      <div ref={wrap} className={`cv-wrap${showMap && state.data.items.length ? " has-map" : ""}`}>
        <Stage
          state={state}
          api={api}
          vp={vp}
          setVp={setVp}
          tool={tool}
          setTool={setTool}
          shapeKind={shapeKind}
          editing={editing}
          setEditing={setEditing}
          snapOn={snapOn}
          fixedSides={fixedSides}
          background={state.data.background}
          onDropData={onDropData}
          defaults={styleDefaults}
        />
        <Toolbar tool={tool} setTool={setTool} shapeKind={shapeKind} setShapeKind={setShapeKind} onImage={() => void chooseImages()} onEmbed={embed} onIcon={() => setIconPick((x) => (x ? null : "new"))} iconOpen={!!iconPick} />
        {iconPick && (
          <Suspense fallback={null}>
            <IconChooser onPick={pickIcon} onClose={() => setIconPick(null)} />
          </Suspense>
        )}
        <StylePanel items={selected.items} edges={selected.edges} act={act} />
        <ZoomBar vp={vp} zoomBy={zoomBy} setZoom={(z) => setVp((v) => zoomAt(v, wrap.current!.clientWidth / 2, wrap.current!.clientHeight / 2, z / v.zoom))} fit={fit} undo={api.undo} redo={api.redo} canUndo={state.past.length > 0} canRedo={state.future.length > 0}
          map={showMap}
          toggleMap={() =>
            setShowMap((on) => {
              try {
                localStorage.setItem(MAP_KEY, on ? "off" : "on");
              } catch {
                /* private mode */
              }
              return !on;
            })
          }
        />
        {showMap && size.w > 0 && state.data.items.length > 0 && <Minimap items={state.data.items} vp={vp} size={size} setVp={setVp} />}
        {!state.data.items.length && (
          <div className="cv-empty" aria-hidden>
            <p>Empty board</p>
            <p className="cv-muted cv-small">Pick a tool on the left, double-click to write, or paste an image or link. Scroll to zoom, right-drag to move around.</p>
          </div>
        )}
        {diagramItem && diagramItem.kind === "mermaid" && (
          <Suspense fallback={null}>
            <MermaidPanel
              key={diagramItem.id}
              code={diagramItem.code}
              onChange={(code) => api.change((d) => updateItems(d, [diagramItem.id], (i) => (i.kind === "mermaid" ? { ...i, code } : i)))}
              onClose={() => setDiagram(null)}
              onConvert={() => void convertDiagram(diagramItem.id)}
            />
          </Suspense>
        )}
      </div>
    </PageFrame>
  );
}

/** The nearest spot to a box's position where it overlaps nothing (searching outwards in rings). */
function freeSpot(items: Item[], box: { x: number; y: number; w: number; h: number }): Pt {
  const others = items.filter((i) => i.kind !== "frame");
  const clear = (x: number, y: number) => !others.some((o) => x < o.x + o.w + 16 && x + box.w + 16 > o.x && y < o.y + o.h + 16 && y + box.h + 16 > o.y);
  if (clear(box.x, box.y)) return box;
  const step = 48;
  for (let r = 1; r <= 24; r++) {
    const ring: [number, number][] = [];
    for (let i = -r; i <= r; i++) ring.push([i, -r], [i, r], [-r, i], [r, i]);
    // Nearest first, preferring right and below over left and above.
    ring.sort((a, b) => Math.hypot(a[0], a[1] * 1.2) - Math.hypot(b[0], b[1] * 1.2) || b[0] + b[1] - (a[0] + a[1]));
    for (const [dx, dy] of ring) {
      const x = box.x + dx * step, y = box.y + dy * step;
      if (clear(x, y)) return { x, y };
    }
  }
  return box;
}
