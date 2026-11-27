import { Fragment, useState } from "react";
import {
  PROPERTY_TYPES,
  type AggOp,
  type Database,
  type DatabaseRow,
  type DatabaseView,
  type PropertyDef,
} from "../../types";
import type { Store } from "../../store";
import { useDialog } from "@cortex/core";
import { Icon } from "@cortex/ui";
import { Cell } from "./Cell";
import { computedCellValue } from "../../lib/formula";
import { AGG_OPS, aggregate } from "./aggregate";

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

export function TableView({ db, store, rows, view, lockSchema, minimal }: Props) {
  const dialog = useDialog();
  // Column drag state (header handles reorder via store.reorderProperties).
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  // Width while a column edge is being dragged (saved on release).
  const [live, setLive] = useState<{ id: string; w: number } | null>(null);
  const widthOf = (p: { id: string; width?: number }) => (live?.id === p.id ? live.w : p.width);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  // Row just added via "New row": its name cell grabs focus on mount.
  const [focusRowId, setFocusRowId] = useState<string | null>(null);

  const canWrap = (type: string) => type === "text" || type === "url";

  const aggs = view.aggregations ?? {};
  const hasAggs = db.properties.some((p) => aggs[p.id]);
  const colSpan = db.properties.length + (minimal ? 0 : 1);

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
      {db.properties.map((prop) => (
        <td key={prop.id} className={prop.wrap ? "td-wrap" : undefined}>
          <Cell
            dbId={db.id}
            prop={prop}
            value={row.cells[prop.id] ?? null}
            row={row}
            store={store}
            autoFocus={row.id === focusRowId && prop.id === db.properties[0]?.id}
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
      {db.properties.map((prop) => (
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
      <table className="db-table" style={db.properties.some((p) => p.width) || live ? { width: "max-content", minWidth: "100%" } : undefined}>
        <thead>
          <tr>
            {db.properties.map((prop, i) => (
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
                    <div className="th-name-row">
                      {i > 0 && (
                        <span
                          className="th-drag"
                          title="Drag to reorder column"
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.effectAllowed = "move";
                            setDragIdx(i);
                          }}
                          onDragEnd={() => {
                            setDragIdx(null);
                            setOverIdx(null);
                          }}
                        >
                          ⠿
                        </span>
                      )}
                      <input
                        className="th-name"
                        value={prop.name}
                        onChange={(e) =>
                          store.updateProperty(db.id, prop.id, { name: e.target.value })
                        }
                      />
                    </div>
                    <div className="th-controls">
                      <select
                        className="th-type"
                        value={prop.type}
                        title="Property type"
                        onChange={(e) =>
                          store.updateProperty(db.id, prop.id, {
                            type: e.target.value as (typeof PROPERTY_TYPES)[number],
                          })
                        }
                      >
                        {PROPERTY_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                      {prop.type === "formula" && (
                        <button
                          className="th-btn th-formula"
                          aria-label="Edit formula"
                          title={prop.formula ? `ƒ ${prop.formula}` : "Edit formula"}
                          onClick={async () => {
                            const raw = await dialog.prompt(
                              "Formula (reference fields by name, e.g. {Price} * {Qty}):",
                              prop.formula ?? ""
                            );
                            if (raw !== null) {
                              store.updateProperty(db.id, prop.id, { formula: raw });
                            }
                          }}
                        >
                          ƒ
                        </button>
                      )}
                      {canWrap(prop.type) && (
                        <button
                          className={`th-btn${prop.wrap ? " active" : ""}`}
                          aria-label="Wrap text"
                          aria-pressed={!!prop.wrap}
                          title={prop.wrap ? "Unwrap text (clip)" : "Wrap text (show all)"}
                          onClick={() =>
                            store.updateProperty(db.id, prop.id, { wrap: !prop.wrap })
                          }
                        >
                          <Icon name="wrap" size={14} />
                        </button>
                      )}
                      {i > 0 && (
                        <button
                          className="th-btn th-del"
                          aria-label={`Delete property ${prop.name}`}
                          title="Delete property"
                          onClick={async () => {
                            const ok = await dialog.confirm(
                              `Delete property "${prop.name}"?`,
                              { confirmLabel: "Delete", danger: true }
                            );
                            if (ok) store.deleteProperty(db.id, prop.id);
                          }}
                        >
                          <Icon name="x" size={14} />
                        </button>
                      )}
                    </div>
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
            ))}
            {!lockSchema && (
              <th className="th-add">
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
        <tbody>
          {groups
            ? groups.map((g) => (
                <Fragment key={g.key}>
                  <tr className="tgroup-row">
                    <td colSpan={colSpan}>
                      <button
                        className="tgroup-toggle"
                        onClick={() => toggleGroup(g.key)}
                      >
                        {collapsed.has(g.key) ? "▸" : "▾"}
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
              {db.properties.map((prop) => (
                <td key={prop.id} className="agg-cell">
                  <span className="agg-pick">
                    <select
                      className="agg-select"
                      value={aggs[prop.id] ?? ""}
                      title="Column calculation"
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
        <button className="add-row-btn" onClick={() => setFocusRowId(store.addRow(db.id))}>
          New row
        </button>
      )}
    </div>
  );
}
