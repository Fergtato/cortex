import { useMemo } from "react";
import { boolConf, oneOf, SettingSegmented, SettingSelect, SettingToggle, strConf, useWidgetChrome, useWidgetSize, WidgetEmpty, WidgetHeader, WidgetScroll, WidgetSkeleton, type WidgetProps } from "@cortex/core";
import "../lists.css";
import "@cortex/ui/compat.css";
import "./widgets.css";
import type { ListItem } from "../../shared/types";
import { useNav, useStoreContext } from "../context";
import { BASE } from "../routes";
import { isSimple } from "../types";
import { useItems, useLabels, useSections, useToday } from "./api";
import { QuickAdd } from "./parts";
import { CompactItems } from "./SimpleEmbed";

/*
 * Simple-list widgets for Home: one list (filters, sections, done items,
 * quick add) and the smart views (today, upcoming, priority). Long lists
 * scroll quietly inside the widget; the quick add stays put at the bottom.
 */

const byPos = (a: ListItem, b: ListItem) => a.position - b.position || a.createdAt.localeCompare(b.createdAt);
const FILTERS = ["all", "due", "today", "priority", "label"] as const;
type Filter = (typeof FILTERS)[number];

function matches(it: ListItem, filter: Filter, today: string, label: string): boolean {
  if (filter === "due") return !!it.dueDate;
  if (filter === "today") return !!it.dueDate && it.dueDate <= today;
  if (filter === "priority") return it.priority > 0;
  if (filter === "label") return !label || it.labels.includes(label);
  return true;
}

/** One simple list: open items, tick them off, add new ones. */
export function SimpleListWidget({ widget }: WidgetProps) {
  const store = useStoreContext();
  const nav = useNav();
  const { preview } = useWidgetChrome();
  const id = strConf(widget.config, "listId");
  const list = id ? store.getList(id) : undefined;
  const filter = oneOf(widget.config, "filter", FILTERS);
  const label = strConf(widget.config, "labelId");
  const showDone = boolConf(widget.config, "showDone", false);
  const showSections = boolConf(widget.config, "sections", true);
  const showSubs = boolConf(widget.config, "subtasks", true);
  const add = boolConf(widget.config, "quickAdd", true);
  const today = useToday();
  const items = useItems(list && isSimple(list) ? { list: list.id } : null);
  const sections = useSections(list && isSimple(list) ? list.id : null);
  const { height } = useWidgetSize();
  const groups = useMemo(() => {
    const all = (items.data ?? []).filter((i) => showDone || !i.done);
    const top = all.filter((i) => !i.parentId && matches(i, filter, today, label));
    const kids = (pid: string) => (showSubs ? all.filter((i) => i.parentId === pid).sort(byPos) : []);
    // Done items sink to the bottom of their group.
    const order = (a: ListItem, b: ListItem) => Number(a.done) - Number(b.done) || byPos(a, b);
    const flat = (xs: ListItem[]) => xs.sort(order).flatMap((i) => [i, ...kids(i.id)]);
    if (!showSections) return [{ id: "all", name: "", items: flat(top) }].filter((g) => g.items.length);
    const secs = (sections.data ?? []).slice().sort((a, b) => a.position - b.position);
    return [{ id: "none", name: "", items: flat(top.filter((i) => i.sectionId === null)) }, ...secs.map((s) => ({ id: s.id, name: s.name, items: flat(top.filter((i) => i.sectionId === s.id)) }))].filter((g) => g.items.length);
  }, [items.data, sections.data, filter, label, showDone, showSections, showSubs, today]);
  if (!store.loaded) return <WidgetSkeleton />;
  if (!list || !isSimple(list)) return <WidgetEmpty icon="checklist" title="Choose a list" hint="Pick one of your lists in this widget's settings." />;
  if (!items.data) return <WidgetSkeleton />;
  const open = (items.data ?? []).filter((i) => !i.done && !i.parentId).length;
  const plain = list.layout === "plain";
  const room = height === 0 || height >= 130;
  return (
    <div className="lsw" onPointerDown={(e) => e.stopPropagation()}>
      <WidgetHeader title={list.name || "Untitled"} onOpen={() => nav?.openDatabase(list.id)} meta={open ? `${open} open` : undefined} />
      {groups.length === 0 ? (
        <WidgetEmpty icon="check" title={filter === "all" ? "All done" : "Nothing matches"} hint={filter === "all" ? undefined : "Nothing in this list matches the widget's filter."} />
      ) : (
        <WidgetScroll className="lsw-body">
          {groups.map((g) => (
            <div key={g.id} className="lsw-group">
              {g.name && <div className="lsw-section">{g.name}</div>}
              <CompactItems items={g.items} plain={plain} today={today} />
            </div>
          ))}
        </WidgetScroll>
      )}
      {add && room && !preview && (
        <div className="lsw-add">
          <QuickAdd listId={list.id} today={today} placeholder="Add item" />
        </div>
      )}
    </div>
  );
}

export function SimpleListConfigForm({ widget, dash }: WidgetProps) {
  const store = useStoreContext();
  const labels = useLabels().data ?? [];
  const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
  const filter = oneOf(widget.config, "filter", FILTERS);
  return (
    <>
      <SettingSelect label="List" placeholder="Choose list" value={strConf(widget.config, "listId")} onChange={(v) => set({ listId: v })} options={store.lists.filter(isSimple).map((l) => ({ value: l.id, label: l.name || "Untitled" }))} />
      <SettingSelect
        label="Show"
        value={filter}
        onChange={(v) => set({ filter: v })}
        options={[
          { value: "all", label: "Every item" },
          { value: "due", label: "Items with a date" },
          { value: "today", label: "Due today or overdue" },
          { value: "priority", label: "Priority items" },
          ...(labels.length ? [{ value: "label", label: "Items with a label" }] : []),
        ]}
      />
      {filter === "label" && <SettingSelect label="Label" value={strConf(widget.config, "labelId")} onChange={(v) => set({ labelId: v })} options={[{ value: "", label: "Any label" }, ...labels.map((l) => ({ value: l.id, label: l.name }))]} />}
      <SettingToggle label="Completed items" checked={boolConf(widget.config, "showDone", false)} onChange={(v) => set({ showDone: v })} />
      <SettingToggle label="Sections" checked={boolConf(widget.config, "sections", true)} onChange={(v) => set({ sections: v })} />
      <SettingToggle label="Subtasks" checked={boolConf(widget.config, "subtasks", true)} onChange={(v) => set({ subtasks: v })} />
      <SettingToggle label="Quick add" hint="Shown when the widget is tall enough." checked={boolConf(widget.config, "quickAdd", true)} onChange={(v) => set({ quickAdd: v })} />
    </>
  );
}

/* ------------------------------------------------------------ Smart views */

const VIEWS = ["today", "upcoming", "priority"] as const;
const VIEW_LABEL = { today: "Today", upcoming: "Upcoming", priority: "Priority" } as const;
const VIEW_EMPTY = { today: ["Nothing due today", "Items due today and overdue appear here."], upcoming: ["Nothing coming up", "Items with a future date appear here."], priority: ["No priority items", "Flag items with a priority to see them here."] } as const;

/** Due today and overdue (or upcoming, or priority), from every simple list. */
export function TodayWidget({ widget }: WidgetProps) {
  const store = useStoreContext();
  const view = oneOf(widget.config, "view", VIEWS);
  const showList = boolConf(widget.config, "listNames", true);
  const overdue = boolConf(widget.config, "overdue", true);
  const today = useToday();
  const q = useItems({ view, today });
  const names = useMemo(() => new Map(store.lists.map((l) => [l.id, l.name || "Untitled"])), [store.lists]);
  const items = (q.data ?? []).filter((i) => view !== "today" || overdue || !i.dueDate || i.dueDate >= today);
  const late = items.filter((i) => i.dueDate && i.dueDate < today && !i.done).length;
  if (!q.data) return <WidgetSkeleton />;
  const [t, h] = VIEW_EMPTY[view];
  return (
    <div className="lsw" onPointerDown={(e) => e.stopPropagation()}>
      <WidgetHeader title={VIEW_LABEL[view]} to={`${BASE}/${view}`} meta={items.length ? (late ? `${late} overdue · ${items.length}` : items.length) : undefined} />
      {items.length === 0 ? (
        <WidgetEmpty icon={view === "priority" ? "flag" : "check"} title={t} hint={h} />
      ) : (
        <WidgetScroll className="lsw-body">
          <CompactItems items={items} today={today} listNames={showList ? names : undefined} />
        </WidgetScroll>
      )}
    </div>
  );
}

export function TodayConfigForm({ widget, dash }: WidgetProps) {
  const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
  const view = oneOf(widget.config, "view", VIEWS);
  return (
    <>
      <SettingSegmented label="Show" value={view} onChange={(v) => set({ view: v })} options={VIEWS.map((v) => ({ value: v, label: VIEW_LABEL[v] }))} />
      {view === "today" && <SettingToggle label="Overdue items" checked={boolConf(widget.config, "overdue", true)} onChange={(v) => set({ overdue: v })} />}
      <SettingToggle label="List names" checked={boolConf(widget.config, "listNames", true)} onChange={(v) => set({ listNames: v })} />
    </>
  );
}
