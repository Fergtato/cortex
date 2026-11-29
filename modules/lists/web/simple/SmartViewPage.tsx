import { useEffect, useMemo, useState } from "react";
import { Button } from "@cortex/ui";
import { PageFrame, useDialog, useRouter } from "@cortex/core";
import { SELECT_COLORS } from "@cortex/icons/colors";
import { longDay, PRIORITY_NAMES, SMART_VIEWS, type Label, type ListItem, type Priority, type SmartView } from "../../shared/types";
import { useStoreContext } from "../context";
import { BASE } from "../routes";
import { isSimple } from "../types";
import { useItemActions, useItems, useLabelActions, useLabels, useToday, type ItemSource } from "./api";
import { ItemDetail } from "./ItemDetail";
import { QuickAdd, useLabelMap, useQuickEdit } from "./parts";
import { ItemRow } from "./rows";
import { PickBar, usePicker } from "./selection";

/*
 * Items from every simple list: Today (with overdue), Upcoming (by day),
 * Priority, Completed, or one label. Rows show which list they come from.
 */

const SUBTITLE: Record<SmartView, string> = {
  today: "Due today, and anything overdue.",
  upcoming: "Everything with a date after today.",
  priority: "Open items with a priority, highest first.",
  completed: "Recently ticked, newest first.",
};

const LAST_LIST = "cortex.lists.quickList";

function readLast(): string | null {
  try {
    return localStorage.getItem(LAST_LIST);
  } catch {
    return null;
  }
}

export function SmartViewPage({ view, labelId }: { view?: SmartView; labelId?: string }) {
  const store = useStoreContext();
  const today = useToday();
  const labels = useLabelMap();
  const label = labelId ? labels.get(labelId) : undefined;
  const source: ItemSource = labelId ? { label: labelId } : { view: view!, today };
  const q = useItems(source);
  const actions = useItemActions();
  const quickEdit = useQuickEdit();
  const [openId, setOpenId] = useState<string | null>(null);
  const simple = store.lists.filter(isSimple);
  const [listId, setListId] = useState<string | null>(() => readLast());
  const target = simple.find((l) => l.id === listId) ?? simple[0];
  useEffect(() => {
    try {
      if (target) localStorage.setItem(LAST_LIST, target.id);
    } catch {
      /* private mode */
    }
  }, [target]);

  const items = q.data ?? [];
  const names = useMemo(() => new Map(store.lists.map((l) => [l.id, l.name || "Untitled"])), [store.lists]);
  const groups = useMemo(() => group(items, view, today), [items, view, today]);
  const open = openId ? items.find((i) => i.id === openId) : undefined;
  const title = label ? `#${label.name}` : SMART_VIEWS.find((v) => v.id === view)?.label ?? "Lists";
  const picker = usePicker(groups.flatMap((g) => g.items.map((i) => i.id)));
  const pickedItems = items.filter((i) => picker.picked.has(i.id));
  const selectBtn = <Button size="sm" variant="ghost" icon="check-square" aria-label="Select items" title="Select items" aria-pressed={picker.active} onClick={() => (picker.active ? picker.clear() : picker.start())} />;

  return (
    <PageFrame
      crumbs={["Lists", title]}
      title={title}
      subtitle={label ? `Open items labelled ${label.name}, in every list.` : SUBTITLE[view!]}
      actions={
        <>
          {selectBtn}
          {label && <LabelTools label={label} />}
        </>
      }
    >
      <div className="ls-page">
        {view !== "completed" && (
          <div className="ls-group">
            {simple.length > 0 ? (
              <>
                <QuickAdd
                  listId={target?.id ?? null}
                  today={today}
                  placeholder={`Add to ${target?.name || "Untitled"}`}
                  defaults={{ ...(view === "today" ? { dueDate: today } : {}), ...(label ? { labels: [label.id] } : {}) }}
                />
                {simple.length > 1 && (
                  <label className="ls-quick__list">
                    <span className="cx-label">List</span>
                    <select className="cx-input" value={target?.id} onChange={(e) => setListId(e.target.value)}>
                      {simple.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name || "Untitled"}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </>
            ) : (
              <p className="ls-empty">Make a simple list first; its items show up here.</p>
            )}
          </div>
        )}
        {groups.map((g) => (
          <section key={g.key} className="ls-section">
            {g.label && (
              <header className={`ls-section__head ls-section__head--static${g.tone ? ` is-${g.tone}` : ""}`}>
                <span className="ls-section__name">{g.label}</span>
                <span className="ls-section__count">{g.items.length}</span>
              </header>
            )}
            <ul className="ls-items">
              {g.items.map((it) => (
                <ItemRow
                  key={it.id}
                  item={it}
                  today={today}
                  labels={labels}
                  listName={names.get(it.listId)}
                  plain={(() => {
                    const l = store.getList(it.listId);
                    return !!l && isSimple(l) && l.layout === "plain";
                  })()}
                  selected={openId === it.id}
                  picker={picker}
                  onToggle={() => actions.complete(it.id, !it.done, today)}
                  onOpen={() => setOpenId(it.id)}
                  onTitle={async (t, ignore) => actions.update(it.id, await quickEdit(it, t, today, ignore))}
                />
              ))}
            </ul>
          </section>
        ))}
        <PickBar picker={picker} today={today} labels={[...labels.values()]} allDone={pickedItems.length > 0 && pickedItems.every((i) => i.done)} />
        {q.isSuccess && items.length === 0 && <p className="ls-empty">{view === "today" ? "Nothing due today." : "Nothing here."}</p>}
      </div>
      {open && <ItemDetail item={open} today={today} onClose={() => setOpenId(null)} />}
    </PageFrame>
  );
}

interface Group {
  key: string;
  label: string;
  tone?: "overdue";
  items: ListItem[];
}

function group(items: ListItem[], view: SmartView | undefined, today: string): Group[] {
  if (view === "today") {
    const overdue = items.filter((i) => i.dueDate && i.dueDate < today);
    const now = items.filter((i) => i.dueDate === today);
    return [
      ...(overdue.length ? [{ key: "overdue", label: "Overdue", tone: "overdue" as const, items: overdue }] : []),
      ...(now.length ? [{ key: "today", label: overdue.length ? "Today" : "", items: now }] : []),
    ];
  }
  if (view === "upcoming") {
    const by = new Map<string, ListItem[]>();
    for (const i of items) if (i.dueDate) by.set(i.dueDate, [...(by.get(i.dueDate) ?? []), i]);
    return [...by].map(([d, list]) => ({ key: d, label: longDay(d), items: list }));
  }
  if (view === "priority") {
    return ([3, 2, 1] as Priority[])
      .map((p) => ({ key: String(p), label: PRIORITY_NAMES[p], items: items.filter((i) => i.priority === p) }))
      .filter((g) => g.items.length);
  }
  return items.length ? [{ key: "all", label: "", items }] : [];
}

/** Rename, recolour or delete a label (from its page). */
function LabelTools({ label }: { label: Label }) {
  const dialog = useDialog();
  const { navigate } = useRouter();
  const actions = useLabelActions();
  const all = useLabels().data ?? [];
  return (
    <span className="ls-head-actions">
      <select
        className="cx-input ls-color-select"
        aria-label="Label colour"
        value={label.color}
        style={{ color: `var(--sel-${label.color})` }}
        onChange={(e) => void actions.update(label.id, { color: e.target.value })}
      >
        {SELECT_COLORS.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <Button
        size="sm"
        variant="ghost"
        icon="pencil"
        onClick={async () => {
          const name = (await dialog.prompt("Rename label", label.name))?.replace(/[#\s]/g, "");
          if (!name || name === label.name) return;
          if (all.some((l) => l.id !== label.id && l.name.toLowerCase() === name.toLowerCase())) {
            await dialog.confirm(`There's already a label called ${name}.`, { confirmLabel: "OK" });
            return;
          }
          await actions.update(label.id, { name });
        }}
      >
        Rename
      </Button>
      <Button
        size="sm"
        variant="ghost"
        icon="trash"
        onClick={async () => {
          if (!(await dialog.confirm(`Delete the label ${label.name}? Items keep everything else.`, { confirmLabel: "Delete", danger: true }))) return;
          await actions.remove(label.id);
          navigate(`${BASE}/today`);
        }}
      >
        Delete
      </Button>
    </span>
  );
}
