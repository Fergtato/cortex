import { useWidgetSize, WidgetEmpty, WidgetHeader, type WidgetProps } from "@cortex/core";
import { useStoreContext } from "../context";
import { DbSelect, ViewSelect, PropSelect, strConf } from "./dbShared";
import { viewRows } from "../components/database/viewRows";
import { computedCellValue } from "../lib/formula";

const WEEK_OPTIONS = [8, 16, 26, 52];

function weeksOf(config: Record<string, unknown>): number {
  const v = config.weeks;
  return typeof v === "number" && WEEK_OPTIONS.includes(v) ? v : 16;
}

/** Local YYYY-MM-DD for a Date. */
function dayKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** count -> intensity level 0..4, relative to the busiest day shown (a once-a-day habit is fully lit). */
function level(count: number, max: number): number {
  if (count <= 0) return 0;
  return Math.max(1, Math.min(4, Math.ceil((count / Math.max(1, max)) * 4)));
}

/**
 * GitHub-activity-style habit calendar: one column per week (Mon-first), one
 * cell per day, coloured by how many rows of the chosen database carry that
 * date (optionally through a view's filters). "Did I work out?" at a glance.
 */
export function HabitWidget({ widget }: WidgetProps) {
  const store = useStoreContext();
  const dbId = strConf(widget.config, "databaseId");
  const datePropId = strConf(widget.config, "datePropId");
  const viewId = strConf(widget.config, "viewId");
  const label = strConf(widget.config, "label");
  const wanted = weeksOf(widget.config);
  const db = dbId ? store.getDatabase(dbId) : undefined;
  const dateProp = db?.properties.find((p) => p.id === datePropId);
  const { width, height } = useWidgetSize();

  if (!db || !dateProp) {
    return <WidgetEmpty icon="calendar" title="Choose a list and a date" hint="Pick a table-style list and its date column in this widget's settings." />;
  }

  // Square cells as large as the box allows; when narrow, show the latest weeks that fit.
  const GAP = 3;
  const availW = Math.max(0, (width || 400) - 32);
  const availH = Math.max(0, (height || 200) - 36 - 14);
  const byHeight = Math.max(6, Math.min(18, (availH - 6 * GAP) / 7));
  const weeks = Math.max(1, Math.min(wanted, Math.floor((availW + GAP) / (Math.max(6, Math.min(byHeight, 10)) + GAP))));
  const cell = Math.max(5, Math.min(byHeight, (availW - (weeks - 1) * GAP) / weeks));

  const view = db.views.find((v) => v.id === viewId); // undefined = all rows
  const rows = viewRows(db, view);

  // Count rows per day; date cells store "YYYY-MM-DD" (sometimes with time),
  // created_time computes to a millisecond timestamp.
  const counts = new Map<string, number>();
  for (const row of rows) {
    const v = computedCellValue(db, row, dateProp);
    let key: string | null = null;
    if (typeof v === "string" && v.length >= 10) key = v.slice(0, 10);
    else if (typeof v === "number") key = dayKey(new Date(v));
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  // Grid runs from the Monday `weeks-1` weeks back through this week.
  const today = new Date();
  const todayKey = dayKey(today);
  const monday = new Date(today);
  monday.setDate(today.getDate() - ((today.getDay() + 6) % 7) - (weeks - 1) * 7);

  const cells: { key: string; count: number; future: boolean }[] = [];
  const cursor = new Date(monday);
  for (let i = 0; i < weeks * 7; i++) {
    const key = dayKey(cursor);
    cells.push({ key, count: counts.get(key) ?? 0, future: key > todayKey });
    cursor.setDate(cursor.getDate() + 1);
  }

  const total = cells.reduce((sum, c) => sum + c.count, 0);
  const max = cells.reduce((m, c) => Math.max(m, c.count), 0);

  return (
    <>
      <WidgetHeader title={label || db.name || "Habit"} meta={`${total} in ${weeks} wk`} />
      <div className="dw-habit-grid lw-habit" style={{ gridTemplateColumns: `repeat(${weeks}, ${cell}px)`, gridTemplateRows: `repeat(7, ${cell}px)`, gap: GAP }}>
        {cells.map((c) => (
          <span
            key={c.key}
            className={`dw-habit-cell lvl-${level(c.count, max)}${c.future ? " future" : ""}${
              c.key === todayKey ? " today" : ""
            }`}
            title={`${c.key} · ${c.count}`}
          />
        ))}
      </div>
    </>
  );
}

export function HabitConfigForm({ widget, dash }: WidgetProps) {
  const store = useStoreContext();
  const set = (patch: Record<string, unknown>) =>
    dash.patchWidget(widget.id, patch);
  const dbId = strConf(widget.config, "databaseId");
  const db = dbId ? store.getDatabase(dbId) : undefined;

  return (
    <div className="dw-config-form">
      <label className="dw-config-label">List</label>
      <DbSelect
        store={store}
        value={dbId}
        onChange={(id) => set({ databaseId: id, viewId: "", datePropId: "" })}
      />
      <label className="dw-config-label">Date property</label>
      <PropSelect
        db={db}
        value={strConf(widget.config, "datePropId")}
        onChange={(id) => set({ datePropId: id })}
        types={["date", "created_time"]}
        emptyLabel="Choose date property"
      />
      <label className="dw-config-label">View (filters rows)</label>
      <ViewSelect
        db={db}
        value={strConf(widget.config, "viewId")}
        onChange={(id) => set({ viewId: id })}
        allowAll
      />
      <label className="dw-config-label">Range</label>
      <div className="dw-config-row-btns">
        {WEEK_OPTIONS.map((w) => (
          <button
            key={w}
            className={`opt-btn${weeksOf(widget.config) === w ? " active" : ""}`}
            onClick={() => set({ weeks: w })}
          >
            {w}w
          </button>
        ))}
      </div>
      <label className="dw-config-label">Label (optional)</label>
      <input
        className="cell-input dw-config-input"
        value={strConf(widget.config, "label")}
        placeholder="e.g. workouts"
        onChange={(e) => set({ label: e.target.value })}
        onKeyDown={(e) => e.stopPropagation()}
      />
    </div>
  );
}
