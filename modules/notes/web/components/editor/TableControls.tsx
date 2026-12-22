import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { Editor } from "@tiptap/react";
import { EIcon } from "./icons";
import { Menu, Popover, type MenuEntry } from "./Popover";

/**
 * On-table controls for basic content tables (replacing the old toolbar ops):
 *  - a column handle on the active column's top edge and a row handle on the
 *    active row's left edge, each opening an insert/delete menu;
 *  - "+" bars along the bottom and right edges of the hovered table that
 *    append a row / column at the end.
 * Positioned absolutely inside `containerRef` (the `.editor-content` box),
 * measured from the live table DOM after every editor transaction.
 */

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

type MenuKind = "row" | "col" | null;

function relRect(el: Element, container: Element): Rect {
  const r = el.getBoundingClientRect();
  const c = container.getBoundingClientRect();
  return { top: r.top - c.top, left: r.left - c.left, width: r.width, height: r.height };
}

/** The table cell (td/th) containing the current selection, if any. */
function selectedCell(editor: Editor): HTMLTableCellElement | null {
  if (!editor.isActive("table")) return null;
  try {
    const { node } = editor.view.domAtPos(editor.state.selection.from);
    const el = node instanceof Element ? node : node.parentElement;
    return (el?.closest("td, th") as HTMLTableCellElement | null) ?? null;
  } catch {
    return null;
  }
}

export function TableControls({
  editor,
  containerRef,
}: {
  editor: Editor;
  containerRef: RefObject<HTMLDivElement>;
}) {
  const [, setTick] = useState(0);
  const rerender = useCallback(() => setTick((t) => t + 1), []);
  const [hoverTable, setHoverTable] = useState<HTMLTableElement | null>(null);
  const [menu, setMenu] = useState<MenuKind>(null);
  const colBtn = useRef<HTMLButtonElement>(null);
  const rowBtn = useRef<HTMLButtonElement>(null);

  // Re-measure on every editor change (content or selection) and on resize.
  useEffect(() => {
    editor.on("transaction", rerender);
    window.addEventListener("resize", rerender);
    return () => {
      editor.off("transaction", rerender);
      window.removeEventListener("resize", rerender);
    };
  }, [editor, rerender]);

  // Track which table the pointer is over; hovering the controls themselves
  // (which sit just outside the table) keeps the current table.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const onMove = (e: MouseEvent) => {
      const t = e.target as Element;
      if (t.closest(".tbl-ctrl, [data-nx-popover]")) return;
      const table = t.closest("table.content-table") as HTMLTableElement | null;
      setHoverTable((prev) => (prev === table ? prev : table));
    };
    const onLeave = () => setHoverTable(null);
    container.addEventListener("mousemove", onMove);
    container.addEventListener("mouseleave", onLeave);
    return () => {
      container.removeEventListener("mousemove", onMove);
      container.removeEventListener("mouseleave", onLeave);
    };
  }, [containerRef]);

  const container = containerRef.current;
  const cell = selectedCell(editor);
  const activeTable = (cell?.closest("table.content-table") as HTMLTableElement | null) ?? null;
  const table = hoverTable?.isConnected ? hoverTable : activeTable;

  useLayoutEffect(() => {
    if (!cell && menu) setMenu(null);
  }, [cell, menu]);

  if (!container || !table || !table.isConnected) return null;

  const t = relRect(table, container);
  const cellOnTable = cell && activeTable === table ? cell : null;
  const row = cellOnTable?.parentElement ?? null;
  const rowRect = row ? relRect(row, container) : null;
  const colRect = cellOnTable ? relRect(cellOnTable, container) : null;

  const run = (fn: (c: ReturnType<Editor["chain"]>) => ReturnType<Editor["chain"]>) => {
    fn(editor.chain().focus()).run();
    setMenu(null);
  };

  // Put the caret in a given cell (used by the append bars, which act on the
  // hovered table regardless of where the selection currently is).
  const caretInto = (target: Element | null | undefined) => {
    if (!target) return false;
    const pos = editor.view.posAtDOM(target, 0);
    editor.commands.setTextSelection(pos + 1);
    return true;
  };

  const appendRow = () => {
    const rows = table.rows;
    if (caretInto(rows[rows.length - 1]?.cells[0])) run((c) => c.addRowAfter());
  };
  const appendCol = () => {
    const first = table.rows[0];
    if (caretInto(first?.cells[first.cells.length - 1])) run((c) => c.addColumnAfter());
  };

  const noFocusSteal = (e: React.MouseEvent) => e.preventDefault();
  const can = editor.can();
  const tableEntries = (): MenuEntry[] => [
    { key: "sep-t", separator: true },
    { key: "hrow", label: "Header row", icon: "header-row", checked: !!table.rows[0]?.cells[0] && table.rows[0].cells[0].tagName === "TH", onSelect: () => run((c) => c.toggleHeaderRow()) },
    { key: "hcol", label: "Header column", icon: "header-col", checked: Array.from(table.rows).slice(1).every((r) => r.cells[0]?.tagName === "TH") && table.rows.length > 1, onSelect: () => run((c) => c.toggleHeaderColumn()) },
    ...(can.mergeCells() ? [{ key: "merge", label: "Merge cells", icon: "merge" as const, onSelect: () => run((c) => c.mergeCells()) }] : []),
    ...(can.splitCell() ? [{ key: "split", label: "Split cell", icon: "columns" as const, onSelect: () => run((c) => c.splitCell()) }] : []),
    { key: "sep-d", separator: true },
    { key: "deltable", label: "Delete table", icon: "trash", danger: true, onSelect: () => run((c) => c.deleteTable()) },
  ];
  const colEntries = (): MenuEntry[] => [
    { key: "h", heading: "Column" },
    { key: "left", label: "Insert left", icon: "col-left", onSelect: () => run((c) => c.addColumnBefore()) },
    { key: "right", label: "Insert right", icon: "col-right", onSelect: () => run((c) => c.addColumnAfter()) },
    { key: "del", label: "Delete column", icon: "minus", onSelect: () => run((c) => c.deleteColumn()) },
    ...tableEntries(),
  ];
  const rowEntries = (): MenuEntry[] => [
    { key: "h", heading: "Row" },
    { key: "above", label: "Insert above", icon: "row-above", onSelect: () => run((c) => c.addRowBefore()) },
    { key: "below", label: "Insert below", icon: "row-below", onSelect: () => run((c) => c.addRowAfter()) },
    { key: "del", label: "Delete row", icon: "minus", onSelect: () => run((c) => c.deleteRow()) },
    ...tableEntries(),
  ];

  return (
    <>
      {colRect && (
        <button
          ref={colBtn}
          type="button"
          className="tbl-ctrl nx-tbl-handle nx-tbl-handle--col"
          style={{ top: t.top - 9, left: colRect.left + colRect.width / 2 - 14 }}
          title="Column options"
          aria-label="Column options"
          aria-expanded={menu === "col"}
          onMouseDown={noFocusSteal}
          onClick={() => setMenu(menu === "col" ? null : "col")}
        >
          <EIcon name="grip" size={12} />
        </button>
      )}
      {rowRect && (
        <button
          ref={rowBtn}
          type="button"
          className="tbl-ctrl nx-tbl-handle nx-tbl-handle--row"
          style={{ top: rowRect.top + rowRect.height / 2 - 14, left: t.left - 9 }}
          title="Row options"
          aria-label="Row options"
          aria-expanded={menu === "row"}
          onMouseDown={noFocusSteal}
          onClick={() => setMenu(menu === "row" ? null : "row")}
        >
          <EIcon name="grip" size={12} />
        </button>
      )}
      {menu === "col" && colBtn.current && (
        <Popover anchor={colBtn.current} onClose={() => setMenu(null)} ignore={[colBtn.current]} label="Column options">
          <Menu entries={colEntries()} onClose={() => setMenu(null)} />
        </Popover>
      )}
      {menu === "row" && rowBtn.current && (
        <Popover anchor={rowBtn.current} placement="right-start" onClose={() => setMenu(null)} ignore={[rowBtn.current]} label="Row options">
          <Menu entries={rowEntries()} onClose={() => setMenu(null)} />
        </Popover>
      )}

      <button
        type="button"
        className="tbl-ctrl nx-tbl-add nx-tbl-add--row"
        title="Add row"
        aria-label="Add row"
        style={{ top: t.top + t.height + 4, left: t.left, width: t.width }}
        onMouseDown={noFocusSteal}
        onClick={appendRow}
      >
        <EIcon name="plus" size={12} />
      </button>
      <button
        type="button"
        className="tbl-ctrl nx-tbl-add nx-tbl-add--col"
        title="Add column"
        aria-label="Add column"
        style={{ top: t.top, left: t.left + t.width + 4, height: t.height }}
        onMouseDown={noFocusSteal}
        onClick={appendCol}
      >
        <EIcon name="plus" size={12} />
      </button>
    </>
  );
}
