import { useMemo } from "react";
import { strConf, useRouter, type WidgetProps } from "@cortex/core";
import "../lists.css";
import "@cortex/ui/compat.css";
import { useNav, useStoreContext } from "../context";
import { BASE } from "../routes";
import { isSimple } from "../types";
import { useItems, useToday } from "./api";
import { CompactItems, SimpleEmbed } from "./SimpleEmbed";

/** One simple list: open items, tick them off, add new ones. */
export function SimpleListWidget({ widget }: WidgetProps) {
  const store = useStoreContext();
  const nav = useNav();
  const id = strConf(widget.config, "listId");
  const list = id ? store.getList(id) : undefined;
  if (!store.loaded) return null;
  if (!list || !isSimple(list)) return <div className="dw-unconfigured">Choose a list in settings</div>;
  return (
    <div className="ls-widget" onPointerDown={(e) => e.stopPropagation()}>
      <div className="dw-dbview-head">
        <button className="dw-dbview-link" title="Open list" onClick={() => nav.openDatabase(list.id)}>
          {list.name || "Untitled"} ↗
        </button>
      </div>
      <div className="ls-widget__body">
        <SimpleEmbed list={list} />
      </div>
    </div>
  );
}

export function SimpleListConfigForm({ widget, dash }: WidgetProps) {
  const store = useStoreContext();
  return (
    <div className="dw-config-form">
      <label className="dw-config-label">List</label>
      <select className="dw-config-select" value={strConf(widget.config, "listId")} onChange={(e) => dash.patchWidget(widget.id, { listId: e.target.value })}>
        <option value="">Choose list</option>
        {store.lists.filter(isSimple).map((l) => (
          <option key={l.id} value={l.id}>
            {l.name || "Untitled"}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Due today and overdue, from every simple list. */
export function TodayWidget() {
  const store = useStoreContext();
  const { navigate } = useRouter();
  const today = useToday();
  const q = useItems({ view: "today", today });
  const names = useMemo(() => new Map(store.lists.map((l) => [l.id, l.name || "Untitled"])), [store.lists]);
  const items = q.data ?? [];
  return (
    <div className="ls-widget" onPointerDown={(e) => e.stopPropagation()}>
      <div className="dw-dbview-head">
        <button className="dw-dbview-link" title="Open Today" onClick={() => navigate(`${BASE}/today`)}>
          Today · {items.length} ↗
        </button>
      </div>
      <div className="ls-widget__body">
        {q.isSuccess && !items.length ? <p className="ls-empty ls-empty--small">Nothing due today.</p> : <CompactItems items={items} today={today} listNames={names} />}
      </div>
    </div>
  );
}
