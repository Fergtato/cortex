import React, { Fragment, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Popover } from "../Popover";
import {
  type AggOp,
  type Database,
  type DatabaseRow,
  type DatabaseView,
  type PropertyDef,
} from "../../types";
import type { Store } from "../../store";
import { useDialog } from "@cortex/core";
import { Icon } from "hexium";
import { useAddRow } from "./AddRow";
import { Cell } from "./Cell";
import { computedCellValue } from "../../lib/formula";
import { AGG_OPS, aggregate } from "./aggregate";
import { ColumnMenu, TYPE_ICON } from "./ColumnMenu";

interface Props {
  db: Database;
  store: Store;
  /** Rows to display (already filtered/sorted by the host). */
  rows: DatabaseRow[];
  view: DatabaseView;
  /** Hide schema-editing controls (property name/type/delete, add property). */
  lockSchema?: boolean;
  /** Minimal chrome: hide the new-row button, row-delete column, calc row. */
  minimal?: boolean;
}

const UNGROUPED = "__none__";
/** Read-only columns: the keyboard cursor skips them. */
const COMPUTED = new Set(["formula", "created_time", "last_edited_time", "auto_id"]);

export function TableView({ db, store, rows, view, lockSchema, minimal }: Props) {
  const dialog = useDialog();
  // Column drag state (header handles reorder via store.reorderProperties).
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  // Width while a column edge is being dragged (saved on release).
  const [live, setLive] = useState<{ id: string; w: number } | null>(null);
  const widthOf = (p: { id: string; width?: number }) => (live?.id === p.id ? live.w : p.width);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  // A cell to focus once it has rendered (a row just added from the keyboard or "New row").
  const [pending, setPending] = useState<{ row: string; col?: string } | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  // A row added from the keyboard and left untouched is removed when the
  // cursor leaves it, so tabbing past the end by accident leaves no blank row.
  const fresh = useRef<{ id: string; cells: string | null } | null>(null);

  const newRow = useAddRow(db, store, (id) => setPending({ row: id }));

  const [menuFor, setMenuFor] = useState<{ id: string; el: HTMLElement } | null>(null);
  const hidden = new Set(view.hiddenPropIds ?? []);
  // The title column always shows.
  const cols = db.properties.filter((p, i) => i === 0 || !hidden.has(p.id));
  const hiddenProps = db.properties.filter((p, i) => i > 0 && hidden.has(p.id));
  const [showHidden, setShowHidden] = useState(false);
  const hiddenRef = useRef<HTMLSpanElement>(null);
  const realIdx = (p: PropertyDef) => db.properties.indexOf(p);
  const menuProp = menuFor ? db.properties.find((p) => p.id === menuFor.id) : undefined;

  const aggs = view.aggregations ?? {};
  const hasAggs = cols.some((p) => aggs[p.id]);
  const colSpan = cols.length + (minimal ? 0 : 1);

  const groupProp = db.properties.find(
    (p) => p.id === view.groupByPropId && p.type === "select"
  );
  const groups = groupProp
    ? [
        ...(groupProp.options ?? []).map((o) => ({
          key: o.id,
          label: o.name,
          color: o.color as string | null,
          rows: rows.filter((r) => r.cells[groupProp.id] === o.id),
        })),
        {
          key: UNGROUPED,
          label: `No ${groupProp.name.toLowerCase()}`,
          color: null,
          rows: rows.filter(
            (r) =>
              !r.cells[groupProp.id] ||
              !(groupProp.options ?? []).some((o) => o.id === r.cells[groupProp.id])
          ),
        },
      ].filter((g) => g.rows.length > 0 || g.key !== UNGROUPED)
    : null;

  // Keyboard model: the rows in the order they're drawn, and the columns a cursor can land in.
  const drawn = groups ? groups.flatMap((g) => (collapsed.has(g.key) ? [] : g.rows.map((r) => ({ row: r, group: g.key })))) : rows.map((r) => ({ row: r, group: "" }));
  const editable = cols.filter((p) => !COMPUTED.has(p.type));

  const focusCell = (rowId: string, colId: string | undefined): boolean => {
    if (!colId) return false;
    const td = tableRef.current?.querySelector<HTMLElement>(`td[data-row="${CSS.escape(rowId)}"][data-col="${CSS.escape(colId)}"]`);
    const el = td?.querySelector<HTMLElement>("input, textarea, [tabindex='0'], button");
    if (!td || !el) return false;
    el.focus({ preventScroll: true });
    td.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && (el.type === "text" || el.type === "url"))) {
      const n = el.value.length;
      el.setSelectionRange(n, n);
    }
    return true;
  };

  useEffect(() => {
    if (!pending) return;
    // Snapshot a keyboard-added row as first drawn (select defaults included).
    if (fresh.current?.id === pending.row && fresh.current.cells === null) {
      fresh.current.cells = JSON.stringify(db.rows.find((r) => r.id === pending.row)?.cells ?? {});
    }
    // One try: a new row hidden by the view's filters simply isn't focused.
    focusCell(pending.row, pending.col ?? editable[0]?.id);
    setPending(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  /** Adds a row (in the same group) and moves the cursor to its first cell. */
  const addRowFrom = (group: string) => {
    if (minimal) return;
    const cells = groupProp && group && group !== UNGROUPED ? { [groupProp.id]: group } : {};
    const id = store.addRow(db.id, cells);
    fresh.current = { id, cells: null };
    setPending({ row: id });
  };

  const onBlur = (e: React.FocusEvent<HTMLElement>) => {
    const f = fresh.current;
    if (!f) return;
    const from = (e.target as HTMLElement).closest<HTMLElement>("td[data-row]")?.dataset.row;
    if (from !== f.id) return;
    const to = e.relatedTarget as HTMLElement | null;
    if (to && (to.closest<HTMLElement>("td[data-row]")?.dataset.row === f.id || to.closest(".ls-pop"))) return;
    if (!to && document.querySelector(".ls-pop")) return; // a cell picker took focus
    fresh.current = null;
    const row = db.rows.find((r) => r.id === f.id);
    if (row && JSON.stringify(row.cells) === f.cells) store.deleteRow(db.id, f.id);
  };

  // Tab / Shift+Tab walk the cells; Enter / Shift+Enter go down / up a row
  // (Shift+Enter is a new line in wrapped text); ↑ / ↓ move between rows in
  // text cells. Going past the last row of a list (or a group) adds a row.
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target as HTMLElement;
    const td = t.closest<HTMLElement>("td[data-col]");
    if (!td) return;
    const ri = drawn.findIndex((d) => d.row.id === td.dataset.row);
    if (ri < 0) return;
    const here = drawn[ri];
    const ci = editable.findIndex((p) => p.id === td.dataset.col);
    const next = (r: number) => (r >= 0 && r < drawn.length && drawn[r].group === here.group ? drawn[r] : null);
    if (e.key === "Tab") {
      let r = ri;
      let c = ci + (e.shiftKey ? -1 : 1);
      if (c >= editable.length) {
        c = 0;
        r++;
      } else if (c < 0) {
        c = editable.length - 1;
        r--;
      }
      if (r < 0) return; // Shift+Tab out of the first cell leaves the table
      const target = next(r);
      if (!target && r <= ri) return;
      e.preventDefault();
      if (target) focusCell(target.row.id, editable[c]?.id);
      else if (r > ri) addRowFrom(here.group);
    } else if (e.key === "Enter") {
      // Buttons and the select display act on Enter themselves.
      if (t.tagName === "BUTTON" || t.getAttribute("role") === "button") return;
      if (e.shiftKey && t instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      const target = next(ri + (e.shiftKey ? -1 : 1));
      if (target) focusCell(target.row.id, td.dataset.col);
      else if (!e.shiftKey) addRowFrom(here.group);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      // Number and date inputs use the arrows; wrapped text moves its caret.
      if (e.shiftKey || t instanceof HTMLTextAreaElement || (t instanceof HTMLInputElement && (t.type === "number" || t.type === "date"))) return;
      const r = ri + (e.key === "ArrowDown" ? 1 : -1);
      if (r < 0 || r >= drawn.length) return;
      e.preventDefault();
      focusCell(drawn[r].row.id, td.dataset.col);
    }
  };

  const toggleGroup = (key: string) =>
    setCollapsed((cur) => {
      const next = new Set(cur);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const colValues = (prop: PropertyDef, over: DatabaseRow[]) =>
    over.map((r) => computedCellValue(db, r, prop));

  const setAgg = (propId: string, op: string) => {
    const next = { ...aggs };
    if (op) next[propId] = op as AggOp;
    else delete next[propId];
    store.updateView(db.id, view.id, { aggregations: next });
  };

  const renderRow = (row: DatabaseRow) => (
    <tr key={row.id}>
      {cols.map((prop) => (
        <td key={prop.id} className={prop.wrap ? "td-wrap" : undefined} data-row={row.id} data-col={prop.id}>
          <Cell
            dbId={db.id}
            prop={prop}
            value={row.cells[prop.id] ?? null}
            row={row}
            store={store}
            onChange={(v) => store.updateCell(db.id, row.id, prop.id, v)}
          />
        </td>
      ))}
      {!minimal && (
        <td className="row-del-cell">
          <button
            className="row-del"
            title="Delete row"
            aria-label="Delete row"
            onClick={() => store.deleteRow(db.id, row.id)}
          >
            <Icon name="trash" size={14} />
          </button>
        </td>
      )}
    </tr>
  );

  const renderAggRow = (over: DatabaseRow[], className: string) => (
    <tr className={className}>
      {cols.map((prop) => (
        <td key={prop.id} className="agg-cell">
          {aggs[prop.id] && (
            <span className="agg-val">
              <span className="agg-op">{aggs[prop.id]}</span>{" "}
              {aggregate(aggs[prop.id], colValues(prop, over))}
            </span>
          )}
        </td>
      ))}
      {!minimal && <td />}
    </tr>
  );

  return (
    <div className="db-table-wrap">
      <table ref={tableRef} className="db-table" style={db.properties.some((p) => p.width) || live ? { width: "max-content", minWidth: "100%" } : undefined}>
        <thead>
          <tr>
            {cols.map((prop) => {
              const i = realIdx(prop);
              return (
              <th
                key={prop.id}
                style={widthOf(prop) ? { width: widthOf(prop), minWidth: widthOf(prop), maxWidth: widthOf(prop) } : undefined}
                className={
                  overIdx === i && dragIdx !== null && dragIdx !== i ? "th-dragover" : undefined
                }
                onDragOver={(e) => {
                  if (dragIdx !== null && i > 0 && i !== dragIdx) {
                    e.preventDefault();
                    setOverIdx(i);
                  }
                }}
                onDragLeave={() => setOverIdx((cur) => (cur === i ? null : cur))}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragIdx !== null && i > 0) store.reorderProperties(db.id, dragIdx, i);
                  setDragIdx(null);
                  setOverIdx(null);
                }}
              >
                {lockSchema ? (
                  <div className="th-inner">
                    <span className="th-name-ro">{prop.name}</span>
                  </div>
                ) : (
                  <div className="th-inner">
                    <button
                      type="button"
                      className={`th-head${menuFor?.id === prop.id ? " is-open" : ""}`}
                      draggable={i > 0}
                      title={i > 0 ? "Column settings (drag to reorder)" : "Column settings"}
                      aria-haspopup="menu"
                      aria-expanded={menuFor?.id === prop.id}
                      onClick={(e) => setMenuFor({ id: prop.id, el: e.currentTarget.closest("th") as HTMLElement })}
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        setDragIdx(i);
                      }}
                      onDragEnd={() => {
                        setDragIdx(null);
                        setOverIdx(null);
                      }}
                    >
                      <Icon name={TYPE_ICON[prop.type] ?? "type"} size={13} className="th-head__icon" />
                      <span className="th-head__name">{prop.name || "Untitled"}</span>
                      {view.sort?.propId === prop.id && <Icon name={view.sort.dir === "asc" ? "arrow-up" : "arrow-down"} size={12} className="th-head__sort" />}
                      {prop.wrap && <Icon name="wrap" size={12} className="th-head__sort" />}
                    </button>
                  </div>
                )}
                {!lockSchema && (
                  <span
                    className="th-resize"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`Resize ${prop.name}`}
                    title="Drag to resize, double-click to reset"
                    draggable={false}
                    onDragStart={(e) => e.preventDefault()}
                    onDoubleClick={() => store.updateProperty(db.id, prop.id, { width: undefined })}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      const th = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                      const startX = e.clientX;
                      const startW = th.width;
                      const el = e.currentTarget;
                      el.setPointerCapture(e.pointerId);
                      const move = (ev: PointerEvent) => setLive({ id: prop.id, w: Math.round(Math.max(80, Math.min(900, startW + ev.clientX - startX))) });
                      const up = (ev: PointerEvent) => {
                        el.removeEventListener("pointermove", move);
                        el.removeEventListener("pointerup", up);
                        const w = Math.round(Math.max(80, Math.min(900, startW + ev.clientX - startX)));
                        setLive(null);
                        store.updateProperty(db.id, prop.id, { width: w });
                      };
                      el.addEventListener("pointermove", move);
                      el.addEventListener("pointerup", up);
                    }}
                  />
                )}
              </th>
              );
            })}
            {!lockSchema && (
              <th className="th-add">
                {hiddenProps.length > 0 && (
                  <span className="ls-menu-wrap" ref={hiddenRef}>
                    <button className="add-prop-btn th-hidden-btn" title="Hidden columns" aria-label={`${hiddenProps.length} hidden columns`} aria-expanded={showHidden} aria-haspopup="menu" onClick={() => setShowHidden(!showHidden)}>
                      <Icon name="eye-off" size={14} />
                      <span>{hiddenProps.length}</span>
                    </button>
                    {showHidden && (
                        <Popover anchor={hiddenRef} onClose={() => setShowHidden(false)} placement="bottom-end" className="ls-menu" role="menu" aria-label="Hidden columns">
                          {hiddenProps.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              role="menuitem"
                              className="ls-menu__item ls-colmenu__item"
                              onClick={() => {
                                const next = (view.hiddenPropIds ?? []).filter((x) => x !== p.id);
                                store.updateView(db.id, view.id, { hiddenPropIds: next });
                                if (hiddenProps.length === 1) setShowHidden(false);
                              }}
                            >
                              <Icon name="eye" size={14} />
                              <span>Show {p.name || "Untitled"}</span>
                            </button>
                          ))}
                        </Popover>
                    )}
                  </span>
                )}
                <button
                  className="add-prop-btn"
                  title="Add property"
                  aria-label="Add property"
                  onClick={async () => {
                    const raw = await dialog.prompt("Property name:");
                    const name = raw?.trim();
                    if (name) store.addProperty(db.id, name, "text");
                  }}
                >
                  <Icon name="plus" size={14} />
                </button>
              </th>
            )}
          </tr>
        </thead>
        <tbody onKeyDown={onKeyDown} onBlur={onBlur}>
          {groups
            ? groups.map((g) => (
                <Fragment key={g.key}>
                  <tr className="tgroup-row">
                    <td colSpan={colSpan}>
                      <button
                        type="button"
                        className={`tgroup-toggle${collapsed.has(g.key) ? " is-collapsed" : ""}`}
                        aria-expanded={!collapsed.has(g.key)}
                        aria-label={`${collapsed.has(g.key) ? "Expand" : "Collapse"} ${g.label}`}
                        onClick={() => toggleGroup(g.key)}
                      >
                        <Icon name="chevron-down" size={14} />
                      </button>
                      {g.color ? (
                        <span className={`cell-pill selc-${g.color}`}>{g.label}</span>
                      ) : (
                        <span className="tgroup-none">{g.label}</span>
                      )}
                      <span className="tgroup-count">{g.rows.length}</span>
                    </td>
                  </tr>
                  {!collapsed.has(g.key) && g.rows.map(renderRow)}
                  {!collapsed.has(g.key) && hasAggs && renderAggRow(g.rows, "tgroup-agg")}
                </Fragment>
              ))
            : rows.map(renderRow)}
        </tbody>
        {!minimal && (
          <tfoot>
            <tr className="agg-row">
              {cols.map((prop) => (
                <td key={prop.id} className="agg-cell">
                  <span className={`agg-pick${aggs[prop.id] ? "" : " is-empty"}`}>
                    <select
                      className="agg-select"
                      value={aggs[prop.id] ?? ""}
                      title="Column calculation"
                      aria-label={`Calculation for ${prop.name}`}
                      onChange={(e) => setAgg(prop.id, e.target.value)}
                    >
                      <option value="">Calc</option>
                      {AGG_OPS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    {aggs[prop.id] && (
                      <span className="agg-val">
                        {aggregate(aggs[prop.id], colValues(prop, rows))}
                      </span>
                    )}
                  </span>
                </td>
              ))}
              <td />
            </tr>
          </tfoot>
        )}
      </table>
      {!minimal && (
        <button className="add-row-btn" title="New row (Enter on the last row)" onClick={() => newRow.add()}>
          <Icon name="plus" size={13} />
          New row
        </button>
      )}
      {newRow.sheet}
      {menuFor && menuProp && <ColumnMenu db={db} view={view} store={store} prop={menuProp} anchor={menuFor.el} onClose={() => setMenuFor(null)} />}
    </div>
  );
}
