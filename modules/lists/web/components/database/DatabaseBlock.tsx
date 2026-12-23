import { useMemo, useRef, useState } from "react";
import { Icon, type IconName } from "@cortex/ui";
import { Popover } from "../Popover";
import {
  VIEW_TYPES,
  type Database,
  type DatabaseRow,
  type ViewType,
} from "../../types";
import type { Store } from "../../store";
import { useDialog } from "@cortex/core";
import { TableView } from "./TableView";
import { GalleryView } from "./GalleryView";
import { TimelineView } from "./TimelineView";
import { KanbanView } from "./KanbanView";
import { CalendarView } from "./CalendarView";
import { ChartView } from "./ChartView";
import { FilterBar } from "./FilterBar";
import { ExportControls } from "./ExportControls";
import { viewRows } from "./viewRows";

interface Props {
  db: Database;
  store: Store;
  /** When embedded in a page, the host provides its own name/remove header. */
  embedded?: boolean;
  /** Lock schema editing (properties + view add/delete); data stays editable. */
  lockSchema?: boolean;
  /** Minimal chrome: hide view tabs, filter/sort bar, and new-row controls. */
  minimal?: boolean;
  /** Controlled active view (embeds persist their own choice). */
  viewId?: string | null;
  onSelectView?: (id: string) => void;
  /** The list page shows its own title and top-bar actions: hide the name/export/delete row. */
  noHead?: boolean;
}

const VIEW_ICON: Record<ViewType, IconName> = {
  table: "grid",
  gallery: "image",
  timeline: "timeline",
  kanban: "template",
  calendar: "calendar",
  chart: "pulse",
};

export function DatabaseBlock({
  db,
  store,
  embedded = false,
  lockSchema = false,
  minimal = false,
  viewId = null,
  onSelectView,
  noHead = false,
}: Props) {
  const dialog = useDialog();
  const [addOpen, setAddOpen] = useState(false);
  const addRef = useRef<HTMLSpanElement>(null);

  // Embeds control their own active view (persisted on the embed node) so
  // switching in one place never changes what other pages show.
  const activeViewId = embedded ? viewId ?? db.activeViewId : db.activeViewId;
  const active = db.views.find((v) => v.id === activeViewId) ?? db.views[0];
  const selectView = (id: string) =>
    embedded ? onSelectView?.(id) : store.setActiveView(db.id, id);

  // View-owned config — shared everywhere this view is shown.
  const filters = active.filters ?? [];
  const sort = active.sort ?? null;

  const rows: DatabaseRow[] = useMemo(
    () => viewRows(db, active),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [db.rows, db.properties, filters, sort]
  );

  async function renameViewPrompt(viewId: string, current: string) {
    const name = await dialog.prompt("Rename view:", current);
    if (name && name.trim()) store.renameView(db.id, viewId, name.trim());
  }

  return (
    <div className="db-block">
      {!embedded && !noHead && (
        <div className="db-head">
          <input
            className="db-name"
            value={db.name}
            onChange={(e) => store.renameDatabase(db.id, e.target.value)}
          />
          <ExportControls db={db} />
          <button
            className="db-del"
            title="Delete list"
            onClick={async () => {
              const ok = await dialog.confirm(`Delete list "${db.name}"?`, {
                confirmLabel: "Delete",
                danger: true,
              });
              if (ok) store.deleteDatabase(db.id);
            }}
          >
            Delete list
          </button>
        </div>
      )}

      {!minimal && (
        <div className="db-views" role="tablist" aria-label="Views">
          {db.views.map((v) => (
            <div
              key={v.id}
              role="tab"
              tabIndex={v.id === active.id ? 0 : -1}
              aria-selected={v.id === active.id}
              className={`view-tab${v.id === active.id ? " active" : ""}`}
              title={lockSchema ? undefined : "Double-click to rename"}
              onClick={() => selectView(v.id)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget) return;
                const i = db.views.findIndex((x) => x.id === v.id);
                const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                if (step) {
                  e.preventDefault();
                  const next = db.views[(i + step + db.views.length) % db.views.length];
                  const list = e.currentTarget.parentElement;
                  selectView(next.id);
                  requestAnimationFrame(() => list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus());
                } else if (e.key === "F2" && !lockSchema) {
                  e.preventDefault();
                  renameViewPrompt(v.id, v.name);
                } else if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  selectView(v.id);
                }
              }}
              onDoubleClick={() => {
                if (!lockSchema) renameViewPrompt(v.id, v.name);
              }}
            >
              <Icon name={VIEW_ICON[v.type]} size={13} className="view-icon" />
              <span className="view-tab__name">{v.name}</span>
              {!lockSchema && db.views.length > 1 && (
                <button
                  type="button"
                  className="view-del"
                  title="Remove view"
                  aria-label={`Remove view ${v.name}`}
                  onClick={async (e) => {
                    e.stopPropagation();
                    const ok = await dialog.confirm(`Remove the view "${v.name}"? Its filters and sorting go with it; the rows stay.`, { confirmLabel: "Remove", danger: true });
                    if (ok) store.deleteView(db.id, v.id);
                  }}
                >
                  <Icon name="x" size={12} />
                </button>
              )}
            </div>
          ))}
          {!lockSchema && (
            <span className="view-add-wrap" ref={addRef}>
              <button type="button" className="view-add" aria-expanded={addOpen} aria-haspopup="menu" title="Add view" onClick={() => setAddOpen((o) => !o)}>
                <Icon name="plus" size={13} />
                View
              </button>
              {addOpen && (
                <Popover anchor={addRef} onClose={() => setAddOpen(false)} className="view-add-menu" role="menu" aria-label="Add view">
                    {VIEW_TYPES.map((t) => (
                      <button
                        key={t}
                        type="button"
                        role="menuitem"
                        className="ls-menu__item"
                        onClick={() => {
                          setAddOpen(false);
                          store.addView(db.id, t);
                        }}
                      >
                        <Icon name={VIEW_ICON[t]} size={14} className="view-icon" /> {t[0].toUpperCase() + t.slice(1)}
                      </button>
                    ))}
                </Popover>
              )}
            </span>
          )}
        </div>
      )}

      {!minimal && (
        <FilterBar
          db={db}
          filters={filters}
          sort={sort}
          onChangeFilters={(f) => store.updateView(db.id, active.id, { filters: f })}
          onChangeSort={(s) => store.updateView(db.id, active.id, { sort: s })}
          // Grouping applies to table + kanban views.
          groupBy={
            active.type === "table" || active.type === "kanban"
              ? active.groupByPropId ?? null
              : undefined
          }
          onChangeGroupBy={(propId) =>
            store.updateView(db.id, active.id, { groupByPropId: propId })
          }
        />
      )}

      <div className="db-body">
        {active.type === "table" && (
          <TableView
            db={db}
            store={store}
            rows={rows}
            view={active}
            lockSchema={lockSchema}
            minimal={minimal}
          />
        )}
        {active.type === "gallery" && (
          <GalleryView db={db} store={store} rows={rows} view={active} minimal={minimal} />
        )}
        {active.type === "timeline" && (
          <TimelineView db={db} store={store} rows={rows} lockSchema={lockSchema} minimal={minimal} />
        )}
        {active.type === "kanban" && (
          <KanbanView
            db={db}
            store={store}
            rows={rows}
            view={active}
            lockSchema={lockSchema}
            minimal={minimal}
          />
        )}
        {active.type === "calendar" && (
          <CalendarView
            db={db}
            store={store}
            rows={rows}
            view={active}
            lockSchema={lockSchema}
            minimal={minimal}
          />
        )}
        {active.type === "chart" && (
          <ChartView db={db} store={store} rows={rows} view={active} minimal={minimal} />
        )}
      </div>
    </div>
  );
}
