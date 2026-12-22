import { useEffect, useRef, useState } from "react";
import type { CellValue, PropertyDef } from "../types";
import type { Store } from "../store";
import type { DashboardHandle, WidgetDef, WidgetInstance as Widget, WidgetProps } from "@cortex/core";
import { useStoreContext } from "../context";
import { useAction, useWidgetDefs, type FlowSummary, type RunFlowInput, type RunFlowResult } from "@cortex/core";
import { DbSelect, strConf, resolveDefaultValue, TODAY_SENTINEL } from "./dbShared";
import { viewRows } from "../components/database/viewRows";
import { Cell } from "../components/database/Cell";
import { isComputedType } from "../lib/formula";
import { Icon, isIconName } from "@cortex/icons";
import { IconPicker } from "@cortex/icons";
import type { SelectColor } from "../types";
import { getPath, proxyFetch } from "@cortex/core";
import { ConnectionSelect, useApiPoll } from "@cortex/core";

type ButtonAction = "none" | "reset-list" | "create-row" | "swap-widgets" | "run-api" | "run-flow";
type Appearance = "icon-text" | "text" | "icon";

interface RowDefault {
  propId: string;
  value: CellValue;
}

function isBlank(v: CellValue | undefined): boolean {
  return v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);
}

/** Human label for a widget in the target-picker selects. */
function describeWidget(w: Widget, defs: Record<string, WidgetDef>): string {
  const def = defs[w.type] ?? { glyph: "?", label: w.type };
  const title =
    (typeof w.config.title === "string" && w.config.title) ||
    (typeof w.config.label === "string" && w.config.label) ||
    "";
  return `${def.label}${title ? ` "${title}"` : ""} @${w.x},${w.y}`;
}

function overlaps(a: Widget | { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  return !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
}

/** Checked/total progress of a (db-)list widget, for the live status badge. */
function listProgress(store: Store, target: Widget | undefined): string | null {
  if (!target) return null;
  if (target.type === "list") {
    const items = Array.isArray(target.config.items)
      ? (target.config.items as { done?: boolean }[])
      : [];
    if (items.length === 0) return null;
    return `${items.filter((i) => i.done).length}/${items.length}`;
  }
  if (target.type === "db-list") {
    const db = store.getDatabase(strConf(target.config, "databaseId"));
    const checkPropId = strConf(target.config, "checkPropId");
    if (!db || !checkPropId) return null;
    const view = db.views.find((v) => v.id === strConf(target.config, "viewId"));
    const rows = viewRows(db, view);
    if (rows.length === 0) return null;
    return `${rows.filter((r) => r.cells[checkPropId] === true).length}/${rows.length}`;
  }
  return null;
}

/**
 * A versatile button: reset a (db-)list on this dashboard, file a database
 * row from preset defaults, or swap two widgets' grid positions. Appearance:
 * text / icon / icon+text, with an optional live checked/total status when
 * the target is a list. `run-flow` runs a flow through the Flows app's
 * `flows.run` action (hidden when Flows is off).
 */
export function ActionButtonWidget({ widget, dash, editing }: WidgetProps) {
  const store = useStoreContext();
  const [flash, setFlash] = useState<"ok" | "fail" | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const runFlowAction = useAction<RunFlowInput, RunFlowResult>("flows.run");
  const flashTimer = useRef<number | undefined>(undefined);
  const cfg = widget.config;
  const action = (cfg.action as ButtonAction) ?? "none";
  const appearance = (cfg.appearance as Appearance) ?? "icon-text";
  const scale = cfg.scale === "s" || cfg.scale === "l" ? cfg.scale : "m";
  const label = strConf(cfg, "label") || "Button";
  const icon = strConf(cfg, "icon");
  const showStatus = cfg.showStatus === true;

  const target = dash.widgets.find((w) => w.id === strConf(cfg, "targetWidgetId"));

  // Live status: reset-list shows checked/total; run-api can poll an endpoint
  // and show a value from the response (e.g. a light's on/off state).
  const statusPoll = useApiPoll(
    action === "run-api" && showStatus ? strConf(cfg, "connectionId") : "",
    strConf(cfg, "statusPath"),
    30
  );
  let status: string | null = null;
  let statusHealth: "ok" | "bad" | null = null;
  if (showStatus && action === "reset-list") {
    status = listProgress(store, target);
  } else if (showStatus && action === "run-api" && strConf(cfg, "statusPath")) {
    const v = statusPoll.error
      ? "—"
      : getPath(statusPoll.data, strConf(cfg, "statusValuePath"));
    status = v === undefined || v === null ? "…" : String(v);
    const ok = strConf(cfg, "statusOkValue");
    if (ok && !statusPoll.error) statusHealth = status === ok ? "ok" : "bad";
  }

  function feedback(ok: boolean, why: string | null = null) {
    setFlash(ok ? "ok" : "fail");
    setFailure(ok ? null : why);
    window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 1200);
  }

  function resetList(): boolean {
    if (!target) return false;
    if (target.type === "list") {
      const items = Array.isArray(target.config.items)
        ? (target.config.items as { done?: boolean }[])
        : [];
      dash.patchWidget(target.id, {
        items: items.map((it) => ({ ...it, done: false })),
      });
      return true;
    }
    if (target.type === "db-list") {
      const db = store.getDatabase(strConf(target.config, "databaseId"));
      const checkPropId = strConf(target.config, "checkPropId");
      if (!db || !checkPropId) return false;
      const view = db.views.find((v) => v.id === strConf(target.config, "viewId"));
      for (const row of viewRows(db, view)) {
        if (row.cells[checkPropId] === true) {
          store.updateCell(db.id, row.id, checkPropId, false);
        }
      }
      return true;
    }
    return false;
  }

  function createRow(): boolean {
    const db = store.getDatabase(strConf(cfg, "databaseId"));
    const defaults = Array.isArray(cfg.defaults) ? (cfg.defaults as RowDefault[]) : [];
    const cells: Record<string, CellValue> = {};
    for (const d of defaults) {
      if (!isBlank(d.value)) cells[d.propId] = resolveDefaultValue(d.value);
    }
    if (!db || Object.keys(cells).length === 0) return false;
    store.addRow(db.id, cells);
    return true;
  }

  function swapWidgets(): boolean {
    const a = dash.widgets.find((w) => w.id === strConf(cfg, "swapAId"));
    const b = dash.widgets.find((w) => w.id === strConf(cfg, "swapBId"));
    if (!a || !b || a.id === b.id) return false;
    // Each widget keeps its size but takes the other's origin.
    const na = { x: b.x, y: b.y, w: a.w, h: a.h };
    const nb = { x: a.x, y: a.y, w: b.w, h: b.h };
    const inGrid = (r: typeof na) =>
      r.x >= 0 && r.y >= 0 && r.x + r.w <= dash.columns && r.y + r.h <= dash.rows;
    const others = dash.widgets.filter((w) => w.id !== a.id && w.id !== b.id);
    const valid =
      inGrid(na) &&
      inGrid(nb) &&
      !overlaps(na, nb) &&
      others.every((o) => !overlaps(o, na) && !overlaps(o, nb));
    if (!valid) return false;
    dash.setWidgets((ws) => ws.map((w) => (w.id === a.id ? { ...w, ...na } : w.id === b.id ? { ...w, ...nb } : w)));
    return true;
  }

  async function runApi(): Promise<boolean> {
    const connectionId = strConf(cfg, "connectionId");
    const path = strConf(cfg, "apiPath");
    if (!connectionId || !path) return false;
    const method = strConf(cfg, "apiMethod") || "POST";
    let body: unknown = undefined;
    const bodyText = strConf(cfg, "apiBody").trim();
    if (bodyText && method !== "GET") {
      try {
        body = JSON.parse(bodyText);
      } catch {
        return false; // malformed JSON body
      }
    }
    try {
      const res = await proxyFetch(connectionId, path, { method, body });
      return res.ok;
    } catch {
      return false;
    }
  }

  async function runFlow(): Promise<void> {
    const flowId = strConf(cfg, "flowId");
    if (!runFlowAction) return feedback(false, "Flows is turned off");
    if (!flowId) return feedback(false, "Choose a flow in the button's settings");
    const r = await runFlowAction({ flowId });
    feedback(r.ok, r.status === "missing" ? "That flow was deleted" : (r.error ?? null));
  }

  async function run() {
    if (editing) return;
    switch (action) {
      case "reset-list":
        return feedback(resetList());
      case "create-row":
        return feedback(createRow());
      case "swap-widgets":
        return feedback(swapWidgets());
      case "run-api":
        return feedback(await runApi());
      case "run-flow":
        return runFlow();
      default:
        return feedback(false);
    }
  }

  return (
    <button
      className={
        `dw-button scale-${scale} look-${appearance}` +
        `${flash ? ` flash-${flash}` : ""}${editing ? " editing" : ""}`
      }
      disabled={editing}
      title={editing ? "Buttons work outside edit mode" : flash === "fail" && failure ? failure : label}
      onClick={run}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {flash === "ok" && <span className="dw-button-flash">✓</span>}
      {flash === "fail" && <span className="dw-button-flash fail">✗</span>}
      <span className="dw-button-main">
        {appearance !== "text" && isIconName(icon) && (
          <Icon
            name={icon}
            color={(cfg.iconColor as SelectColor | undefined) ?? undefined}
            className="dw-button-icon"
          />
        )}
        {appearance !== "icon" && <span className="dw-button-label">{label}</span>}
      </span>
      {status && (
        <span className={`dw-button-status${statusHealth ? ` status-${statusHealth}` : ""}`}>
          {status}
        </span>
      )}
    </button>
  );
}

/* ------------------------------ config form ---------------------------- */

const ACTIONS: { value: ButtonAction; label: string }[] = [
  { value: "none", label: "Choose action" },
  { value: "reset-list", label: "Reset a list" },
  { value: "create-row", label: "Add a list row" },
  { value: "swap-widgets", label: "Swap two widgets" },
  { value: "run-api", label: "Run API call" },
  { value: "run-flow", label: "Run a flow" },
];

const APPEARANCES: { value: Appearance; label: string }[] = [
  { value: "icon-text", label: "Icon and text" },
  { value: "text", label: "Text" },
  { value: "icon", label: "Icon" },
];

/** The person's flows for the picker, through the Flows app's `flows.list` action. */
function FlowSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const list = useAction<void, FlowSummary[]>("flows.list");
  const [flows, setFlows] = useState<FlowSummary[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!list) return;
    let live = true;
    list()
      .then((f) => live && setFlows(f))
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, [list]);
  const current = flows?.find((f) => f.id === value);
  return (
    <>
      <select className="dw-config-select" value={value} onChange={(e) => onChange(e.target.value)} disabled={!flows}>
        <option value="">{error ? "Couldn't load flows" : flows ? (flows.length ? "Choose a flow" : "No flows yet") : "Loading…"}</option>
        {value && flows && !current && <option value={value}>Deleted flow</option>}
        {flows?.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
            {f.enabled ? "" : " (off)"}
          </option>
        ))}
      </select>
      {current && !current.manual && <p className="dw-config-hint">This flow has no "Press Run" trigger, so the button replays its last trigger.</p>}
    </>
  );
}

function writableProps(props: PropertyDef[]): PropertyDef[] {
  return props.filter((p) => !isComputedType(p.type));
}

function WidgetSelect({
  dash,
  value,
  onChange,
  types,
  excludeId,
}: {
  dash: DashboardHandle;
  value: string;
  onChange: (id: string) => void;
  /** Restrict to these widget types (absent = all). */
  types?: string[];
  excludeId?: string;
}) {
  const defs = useWidgetDefs();
  const options = dash.widgets.filter(
    (w) => w.id !== excludeId && (!types || types.includes(w.type))
  );
  return (
    <select
      className="dw-config-select"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">Choose widget</option>
      {options.map((w) => (
        <option key={w.id} value={w.id}>
          {describeWidget(w, defs)}
        </option>
      ))}
    </select>
  );
}

export function ActionButtonConfigForm({ widget, dash }: WidgetProps) {
  const store = useStoreContext();
  const [iconOpen, setIconOpen] = useState(false);
  const flowsOn = !!useAction<RunFlowInput, RunFlowResult>("flows.run");
  const set = (patch: Record<string, unknown>) =>
    dash.patchWidget(widget.id, patch);
  const cfg = widget.config;
  const action = (cfg.action as ButtonAction) ?? "none";
  const appearance = (cfg.appearance as Appearance) ?? "icon-text";
  const icon = strConf(cfg, "icon");
  const dbId = strConf(cfg, "databaseId");
  const db = dbId ? store.getDatabase(dbId) : undefined;
  const defaults = Array.isArray(cfg.defaults) ? (cfg.defaults as RowDefault[]) : [];
  const defaultFor = (propId: string) => defaults.find((d) => d.propId === propId);

  function patchDefault(propId: string, value: CellValue | undefined) {
    const next = defaults.filter((d) => d.propId !== propId);
    if (value !== undefined) next.push({ propId, value });
    set({ defaults: next });
  }

  return (
    <div className="dw-config-form dw-form-config">
      <label className="dw-config-label">Action</label>
      <select
        className="dw-config-select"
        value={action}
        onChange={(e) => set({ action: e.target.value })}
      >
        {ACTIONS.filter((a) => a.value !== "run-flow" || flowsOn || action === "run-flow").map((a) => (
          <option key={a.value} value={a.value}>
            {a.label}
          </option>
        ))}
      </select>

      {action === "reset-list" && (
        <>
          <label className="dw-config-label">Target list</label>
          <WidgetSelect
            dash={dash}
            value={strConf(cfg, "targetWidgetId")}
            onChange={(id) => set({ targetWidgetId: id })}
            types={["list", "db-list"]}
          />
          <label className="dw-config-row dw-config-label">
            <span className="cell-checkbox-wrap">
              <input
                type="checkbox"
                checked={cfg.showStatus === true}
                onChange={(e) => set({ showStatus: e.target.checked })}
              />
            </span>
            Live status (done/total)
          </label>
        </>
      )}

      {action === "create-row" && (
        <>
          <label className="dw-config-label">List</label>
          <DbSelect
            store={store}
            value={dbId}
            onChange={(id) => set({ databaseId: id, defaults: [] })}
          />
          {db && (
            <>
              <label className="dw-config-label">Row values</label>
              {writableProps(db.properties).map((p) => {
                const d = defaultFor(p.id);
                return (
                  <div key={p.id} className="dw-form-config-row">
                    <span className="dw-form-field-name">{p.name}</span>
                    <span className="cell-checkbox-wrap">
                      <input
                        type="checkbox"
                        title="Set this property"
                        checked={d !== undefined}
                        onChange={(e) =>
                          patchDefault(p.id, e.target.checked ? null : undefined)
                        }
                      />
                    </span>
                    {d !== undefined && (
                      <div className="dw-form-default">
                        {p.type === "date" && (
                          <button
                            className={`opt-btn${d.value === TODAY_SENTINEL ? " active" : ""}`}
                            title="Always use the date at press time"
                            onClick={() =>
                              patchDefault(p.id, d.value === TODAY_SENTINEL ? null : TODAY_SENTINEL)
                            }
                          >
                            Current date
                          </button>
                        )}
                        {d.value !== TODAY_SENTINEL && (
                          <Cell
                            dbId={db.id}
                            prop={p}
                            value={d.value ?? null}
                            store={store}
                            onChange={(v) => patchDefault(p.id, v)}
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </>
      )}

      {action === "swap-widgets" && (
        <>
          <label className="dw-config-label">widget A</label>
          <WidgetSelect
            dash={dash}
            value={strConf(cfg, "swapAId")}
            onChange={(id) => set({ swapAId: id })}
            excludeId={widget.id}
          />
          <label className="dw-config-label">widget B</label>
          <WidgetSelect
            dash={dash}
            value={strConf(cfg, "swapBId")}
            onChange={(id) => set({ swapBId: id })}
            excludeId={widget.id}
          />
        </>
      )}

      {action === "run-flow" && (
        <>
          <label className="dw-config-label">Flow</label>
          {flowsOn ? <FlowSelect value={strConf(cfg, "flowId")} onChange={(flowId) => set({ flowId })} /> : <p className="dw-config-hint">Turn on the Flows app to run flows from a button.</p>}
        </>
      )}

      {action === "run-api" && (
        <>
          <label className="dw-config-label">Connection</label>
          <ConnectionSelect
            value={strConf(cfg, "connectionId")}
            onChange={(id) => set({ connectionId: id })}
          />
          <label className="dw-config-label">Method</label>
          <div className="dw-config-row-btns">
            {(["GET", "POST", "PUT", "DELETE"] as const).map((m) => (
              <button
                key={m}
                className={`opt-btn${(strConf(cfg, "apiMethod") || "POST") === m ? " active" : ""}`}
                onClick={() => set({ apiMethod: m })}
              >
                {m}
              </button>
            ))}
          </div>
          <label className="dw-config-label">Path</label>
          <input
            className="cell-input dw-config-input"
            value={strConf(cfg, "apiPath")}
            placeholder="e.g. flow/abc123/trigger"
            onChange={(e) => set({ apiPath: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
          />
          {(strConf(cfg, "apiMethod") || "POST") !== "GET" && (
            <>
              <label className="dw-config-label">JSON body (optional)</label>
              <textarea
                className="cell-input dw-config-input dw-config-textarea"
                value={strConf(cfg, "apiBody")}
                placeholder='{"on": true}'
                onChange={(e) => set({ apiBody: e.target.value })}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </>
          )}
          <label className="dw-config-row dw-config-label">
            <span className="cell-checkbox-wrap">
              <input
                type="checkbox"
                checked={cfg.showStatus === true}
                onChange={(e) => set({ showStatus: e.target.checked })}
              />
            </span>
            live status from the API
          </label>
          {cfg.showStatus === true && (
            <>
              <label className="dw-config-label">status path (GET, polled 30s)</label>
              <input
                className="cell-input dw-config-input"
                value={strConf(cfg, "statusPath")}
                placeholder="e.g. devices/lamp/state"
                onChange={(e) => set({ statusPath: e.target.value })}
                onKeyDown={(e) => e.stopPropagation()}
              />
              <label className="dw-config-label">Status value (dot path)</label>
              <input
                className="cell-input dw-config-input"
                value={strConf(cfg, "statusValuePath")}
                placeholder="e.g. onoff — blank = whole response"
                onChange={(e) => set({ statusValuePath: e.target.value })}
                onKeyDown={(e) => e.stopPropagation()}
              />
              <label className="dw-config-label">Healthy when value is</label>
              <input
                className="cell-input dw-config-input"
                value={strConf(cfg, "statusOkValue")}
                placeholder="e.g. true (blank = neutral)"
                onChange={(e) => set({ statusOkValue: e.target.value })}
                onKeyDown={(e) => e.stopPropagation()}
              />
            </>
          )}
        </>
      )}

      <label className="dw-config-label">Appearance</label>
      <div className="dw-config-row-btns">
        {APPEARANCES.map((a) => (
          <button
            key={a.value}
            className={`opt-btn${appearance === a.value ? " active" : ""}`}
            onClick={() => set({ appearance: a.value })}
          >
            {a.label}
          </button>
        ))}
      </div>
      <label className="dw-config-label">Size</label>
      <div className="dw-config-row-btns">
        {(["s", "m", "l"] as const).map((s) => (
          <button
            key={s}
            className={`opt-btn${(cfg.scale ?? "m") === s ? " active" : ""}`}
            onClick={() => set({ scale: s })}
          >
            {s.toUpperCase()}
          </button>
        ))}
      </div>
      <label className="dw-config-label">Label</label>
      <input
        className="cell-input dw-config-input"
        value={strConf(cfg, "label")}
        placeholder="Button"
        onChange={(e) => set({ label: e.target.value })}
        onKeyDown={(e) => e.stopPropagation()}
      />
      {appearance !== "text" && (
        <span className="dw-icon-modal">
          <button className="meta-btn" onClick={() => setIconOpen((o) => !o)}>
            {isIconName(icon) ? (
              <Icon name={icon} size={12} color={cfg.iconColor as SelectColor | undefined} />
            ) : (
              "◉"
            )}{" "}
            Icon
          </button>
          {iconOpen && (
            <IconPicker
              current={icon}
              currentColor={cfg.iconColor as SelectColor | undefined}
              onPick={(name) => set({ icon: name })}
              onPickColor={(iconColor) => set({ iconColor })}
              onClose={() => setIconOpen(false)}
            />
          )}
        </span>
      )}
    </div>
  );
}
