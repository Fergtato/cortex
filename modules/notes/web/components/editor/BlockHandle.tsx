import { useEffect, useRef, useState, type DragEvent as ReactDragEvent, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import type { Editor } from "@tiptap/react";
import { NodeSelection } from "@tiptap/pm/state";
import { blockAround, blockAt, deleteBlock, duplicateBlock, focusBlock, insertParagraphAfter, isItem, moveBlock, textRangeOf, type BlockRef } from "./blockOps";
import { TURN_TARGETS, turnInto } from "./blocks";
import { EIcon } from "./icons";
import { Menu, Popover, kbd, type MenuEntry } from "./Popover";

/*
 * Notion-style block handle: hovering a block shows "+" (add a block below,
 * Alt-click for above) and a grip (drag to move; click for the block menu:
 * turn into, duplicate, move, delete). Positioned inside `.editor-content`,
 * so it scrolls with the text. Hidden on touch screens, which use the
 * toolbar and the "/" menu instead.
 */

interface Target {
  block: BlockRef;
  top: number;
  left: number;
}

const HANDLE_W = 46;

const NAMES: Record<string, string> = {
  paragraph: "Text",
  heading: "Heading",
  bulletList: "Bulleted list",
  orderedList: "Numbered list",
  taskList: "To-do list",
  listItem: "List item",
  taskItem: "To-do",
  blockquote: "Quote",
  codeBlock: "Code",
  horizontalRule: "Divider",
  table: "Table",
  toggle: "Toggle",
  callout: "Callout",
  columns: "Columns",
  tabs: "Tabs",
  resizableImage: "Image",
  videoEmbed: "Video",
  fileBlock: "File",
  databaseEmbed: "List",
  tableOfContents: "Table of contents",
  mathBlock: "Equation",
};

function blockName(b: BlockRef) {
  if (b.node.type.name === "heading") return `Heading ${b.node.attrs.level}`;
  return NAMES[b.node.type.name] ?? "Block";
}

/** Where the handle sits for a block: centred on its first line, in the gutter. */
function measure(editor: Editor, block: BlockRef, box: DOMRect): Target | null {
  const dom = editor.view.nodeDOM(block.pos);
  if (!(dom instanceof HTMLElement)) return null;
  const r = dom.getBoundingClientRect();
  let lineTop = r.top + 2;
  const textEl = block.node.isTextblock ? dom : (dom.querySelector("p, h1, h2, h3, h4, pre") as HTMLElement | null);
  if (textEl && !block.node.isAtom && block.node.type.name !== "table") {
    const cs = getComputedStyle(textEl);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    const tr = textEl.getBoundingClientRect();
    lineTop = tr.top + parseFloat(cs.paddingTop || "0") + (lh - 24) / 2;
  }
  let left = r.left - HANDLE_W - 4;
  if (isItem(block.node)) left -= block.node.type.name === "taskItem" ? 2 : 20;
  return { block, top: lineTop - box.top, left: left - box.left };
}

export function BlockHandle({ editor, containerRef }: { editor: Editor; containerRef: RefObject<HTMLDivElement> }) {
  const [target, setTarget] = useState<Target | null>(null);
  const [menu, setMenu] = useState<BlockRef | null>(null);
  const [dragging, setDragging] = useState(false);
  const handleRef = useRef<HTMLDivElement>(null);
  const gripRef = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  busy.current = !!menu || dragging;

  useEffect(() => {
    let frame = 0;
    let last: MouseEvent | null = null;
    const update = () => {
      frame = 0;
      const e = last;
      const box = containerRef.current?.getBoundingClientRect();
      if (!e || !box || busy.current || editor.isDestroyed || !editor.isEditable) return;
      if (handleRef.current?.contains(e.target as Node)) return;
      const pm = editor.view.dom.getBoundingClientRect();
      if (e.clientY < pm.top - 4 || e.clientY > pm.bottom + 4 || e.clientX < pm.left - 96 || e.clientX > pm.right + 24) {
        setTarget(null);
        return;
      }
      // Pointers over floating chrome (menus, table controls) leave it be.
      const over = e.target as Element;
      if (over.closest?.("[data-nx-popover], .nx-menu, .tbl-ctrl")) return;
      const hit = editor.view.posAtCoords({ left: Math.min(Math.max(e.clientX, pm.left + 2), pm.right - 2), top: e.clientY });
      if (!hit) return;
      const doc = editor.state.doc;
      let block: BlockRef | null = null;
      if (hit.inside >= 0) {
        const node = doc.nodeAt(hit.inside);
        if (node?.isBlock && node.isAtom) block = { pos: hit.inside, node };
        else if (node) block = blockAround(doc.resolve(Math.min(hit.inside + 1, doc.content.size)));
      }
      block ??= blockAround(doc.resolve(hit.pos));
      if (!block) return setTarget(null);
      const t = measure(editor, block, box);
      setTarget((prev) => (prev && t && prev.block.pos === t.block.pos && prev.block.node === t.block.node && Math.abs(prev.top - t.top) < 0.5 && Math.abs(prev.left - t.left) < 0.5 ? prev : t));
    };
    const onMove = (e: MouseEvent) => {
      last = e;
      if (!frame) frame = requestAnimationFrame(update);
    };
    const hide = () => {
      if (!busy.current) setTarget(null);
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    editor.on("update", hide);
    document.addEventListener("mouseleave", hide);
    return () => {
      window.removeEventListener("mousemove", onMove);
      editor.off("update", hide);
      document.removeEventListener("mouseleave", hide);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [editor, containerRef]);

  // The block as it is now (positions move as the page changes).
  const current = (b: BlockRef): BlockRef | null => {
    const now = blockAt(editor.state, b.pos);
    return now && now.node.type === b.node.type ? now : null;
  };

  const add = (e: ReactMouseEvent) => {
    if (!target) return;
    const b = current(target.block);
    if (!b) return;
    const emptyPara = b.node.type.name === "paragraph" && b.node.childCount === 0;
    if (emptyPara && !e.altKey) focusBlock(editor, b, false);
    else insertParagraphAfter(editor, b, e.altKey);
    // Open the "/" menu in the new line.
    editor.commands.insertContent("/");
    setTarget(null);
  };

  const openMenu = () => {
    if (!target) return;
    const b = current(target.block);
    if (!b) return;
    if (NodeSelection.isSelectable(b.node)) editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, b.pos)));
    editor.view.focus();
    setMenu(b);
  };

  const onDragStart = (e: ReactDragEvent) => {
    if (!target) return;
    const b = current(target.block);
    if (!b) return e.preventDefault();
    const { view } = editor;
    const sel = NodeSelection.create(view.state.doc, b.pos);
    view.dispatch(view.state.tr.setSelection(sel));
    const slice = sel.content();
    const { dom, text } = view.serializeForClipboard(slice);
    e.dataTransfer.clearData();
    e.dataTransfer.setData("text/html", dom.innerHTML);
    e.dataTransfer.setData("text/plain", text);
    e.dataTransfer.effectAllowed = "copyMove";
    const blockDom = view.nodeDOM(b.pos);
    if (blockDom instanceof HTMLElement) e.dataTransfer.setDragImage(blockDom, 0, 0);
    // ProseMirror's own drop handling moves the slice and deletes the selection.
    (view as unknown as { dragging: { slice: typeof slice; move: boolean } | null }).dragging = { slice, move: true };
    setDragging(true);
  };

  const menuEntries = (b: BlockRef): MenuEntry[] => {
    const range = textRangeOf(b);
    const canTurn = !!range && (b.node.isTextblock || isItem(b.node) || ["blockquote", "callout", "toggle", "bulletList", "orderedList", "taskList"].includes(b.node.type.name));
    const $pos = editor.state.doc.resolve(b.pos);
    const index = $pos.index();
    const live = () => current(b);
    return [
      { key: "h", heading: blockName(b) },
      ...(canTurn
        ? [
            {
              key: "turn",
              label: "Turn into",
              icon: "turn" as const,
              submenu: TURN_TARGETS.filter((t) => !t.needs || !!editor.schema.nodes[t.needs]).map((t) => ({
                key: t.id,
                label: t.title,
                icon: t.icon,
                onSelect: () => {
                  const now = live();
                  const r = now && textRangeOf(now);
                  if (r) turnInto(editor, t.turn!, r);
                },
              })),
            },
          ]
        : []),
      { key: "dup", label: "Duplicate", icon: "duplicate", kbd: kbd("Mod+D"), onSelect: () => void (live() && duplicateBlock(editor, live()!)) },
      { key: "up", label: "Move up", icon: "arrow-up", kbd: kbd("Mod+Shift+↑"), disabled: index === 0, onSelect: () => void (live() && moveBlock(editor, live()!, -1)) },
      { key: "down", label: "Move down", icon: "arrow-down", kbd: kbd("Mod+Shift+↓"), disabled: index >= $pos.parent.childCount - 1, onSelect: () => void (live() && moveBlock(editor, live()!, 1)) },
      { key: "s", separator: true },
      { key: "del", label: "Delete", icon: "trash", kbd: "Del", danger: true, onSelect: () => void (live() && deleteBlock(editor, live()!)) },
    ];
  };

  if (!target && !menu) return null;
  const shown = target ?? null;
  return (
    <>
      {shown && (
        <div ref={handleRef} className={`nx-handle${menu ? " is-open" : ""}`} style={{ top: shown.top, left: shown.left }} contentEditable={false}>
          <button type="button" className="nx-handle__btn" title="Add a block below (Alt-click: above)" aria-label="Add block" onMouseDown={(e) => e.preventDefault()} onClick={add}>
            <EIcon name="plus" size={16} />
          </button>
          <button
            ref={gripRef}
            type="button"
            className="nx-handle__btn nx-handle__grip"
            title="Drag to move, click for options"
            aria-label="Block options"
            aria-haspopup="menu"
            aria-expanded={!!menu}
            draggable
            onMouseDown={(e) => e.stopPropagation()}
            onClick={openMenu}
            onDragStart={onDragStart}
            onDragEnd={() => {
              setDragging(false);
              setTarget(null);
            }}
          >
            <EIcon name="grip" size={16} />
          </button>
        </div>
      )}
      {menu && (
        <Popover anchor={gripRef.current ?? (() => null)} placement="left-start" gap={6} onClose={() => setMenu(null)} ignore={[gripRef.current]} label="Block options" className="nx-pop--menu">
          <Menu entries={menuEntries(menu)} onClose={() => setMenu(null)} />
        </Popover>
      )}
    </>
  );
}
