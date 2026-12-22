import { useEffect, useState } from "react";
import { DateInput, dateLocale, Button, Icon, Segmented } from "@cortex/ui";
import { SELECT_COLORS } from "@cortex/icons/colors";
import { newId, useDialog } from "@cortex/core";
import { describeRepeat, WEEKDAY_NAMES, type ListItem, type Priority, type Repeat } from "../../shared/types";
import { useStoreContext } from "../context";
import { isSimple } from "../types";
import { useItemActions, useItems, useLabelActions, useLabels, useSections } from "./api";
import { ItemCheck } from "./parts";

/*
 * Every field of one item, in a side panel (a sheet on phones). Text fields
 * save on blur; everything else saves as it changes.
 */

type RepeatChoice = "none" | "day" | "week" | "month" | "year" | "custom";

function repeatChoice(r: Repeat | null): RepeatChoice {
  if (!r) return "none";
  if (r.every === 1 && !r.weekdays?.length) return r.unit;
  return "custom";
}

export function ItemDetail({ item, today, onClose }: { item: ListItem; today: string; onClose: () => void }) {
  const store = useStoreContext();
  const dialog = useDialog();
  const actions = useItemActions();
  const labels = useLabels().data ?? [];
  const labelActions = useLabelActions();
  const sections = useSections(item.listId).data ?? [];
  const siblings = useItems({ list: item.listId }).data ?? [];
  const subtasks = siblings.filter((i) => i.parentId === item.id).sort((a, b) => a.position - b.position);
  const parent = item.parentId ? siblings.find((i) => i.id === item.parentId) : undefined;
  const list = store.getList(item.listId);
  const plain = list && isSimple(list) && list.layout === "plain";

  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(item.description);
  const [location, setLocation] = useState(item.location);
  const [newLabel, setNewLabel] = useState("");
  const [newSub, setNewSub] = useState("");
  const [custom, setCustom] = useState(repeatChoice(item.repeat) === "custom");
  useEffect(() => {
    setTitle(item.title);
    setDescription(item.description);
    setLocation(item.location);
    setCustom(repeatChoice(item.repeat) === "custom");
    // Only when another item opens; server echoes of this one keep local text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const set = (patch: Parameters<typeof actions.update>[1]) => actions.update(item.id, patch);
  const simpleLists = store.lists.filter(isSimple);

  const setRepeat = (choice: RepeatChoice) => {
    setCustom(choice === "custom");
    if (choice === "none") set({ repeat: null });
    else if (choice === "custom") set({ repeat: item.repeat ?? { every: 1, unit: "week" }, ...(item.dueDate ? {} : { dueDate: today }) });
    else set({ repeat: { every: 1, unit: choice }, ...(item.dueDate ? {} : { dueDate: today }) });
  };
  const rep = item.repeat ?? { every: 1, unit: "week" as const };

  return (
    <>
      <div className="ls-detail-backdrop" onClick={onClose} />
      <aside className="ls-detail" aria-label="Item details">
        <header className="ls-detail__head">
          <ItemCheck item={item} plain={plain} onToggle={() => actions.complete(item.id, !item.done, today)} />
          <textarea
            className="ls-detail__title"
            value={title}
            rows={1}
            aria-label="Title"
            onChange={(e) => setTitle(e.target.value.replace(/\n/g, " "))}
            onBlur={() => title !== item.title && set({ title })}
          />
          <Button size="sm" variant="ghost" icon="x" aria-label="Close" onClick={onClose} />
        </header>
        {parent && (
          <p className="ls-detail__parent">
            <Icon name="subtask" size={12} /> Subtask of {parent.title || "Untitled"}
          </p>
        )}

        <div className="ls-detail__body">
          <label className="ls-field">
            <span className="cx-label">Description</span>
            <textarea
              className="cx-input ls-field__area"
              value={description}
              rows={3}
              placeholder="Notes, links, details"
              onChange={(e) => setDescription(e.target.value)}
              onBlur={() => description !== item.description && set({ description })}
            />
          </label>

          <div className="ls-field">
            <span className="cx-label">Date</span>
            <div className="ls-field__row">
              <DateInput className="cx-input" aria-label="Date" value={item.dueDate ?? ""} onChange={(v) => set({ dueDate: v || null })} />
              <input
                className="cx-input"
                type="time"
                aria-label="Time"
                value={item.dueTime ?? ""}
                disabled={!item.dueDate}
                onChange={(e) => set({ dueTime: e.target.value || null })}
              />
              {item.dueDate && (
                <Button size="sm" variant="ghost" icon="x" aria-label="Clear date" onClick={() => set({ dueDate: null, dueTime: null, repeat: null })} />
              )}
            </div>
            <div className="ls-field__row ls-field__quick">
              {[
                ["Today", today],
                ["Tomorrow", addDay(today, 1)],
                ["Next week", addDay(today, 7)],
              ].map(([l, d]) => (
                <button key={l} type="button" className="ls-chip" onClick={() => set({ dueDate: d })}>
                  {l}
                </button>
              ))}
            </div>
          </div>

          <div className="ls-field">
            <span className="cx-label">Repeat</span>
            <select className="cx-input" aria-label="Repeat" value={custom ? "custom" : repeatChoice(item.repeat)} onChange={(e) => setRepeat(e.target.value as RepeatChoice)}>
              <option value="none">Never</option>
              <option value="day">Every day</option>
              <option value="week">Every week</option>
              <option value="month">Every month</option>
              <option value="year">Every year</option>
              <option value="custom">Custom…</option>
            </select>
            {custom && (
              <div className="ls-repeat">
                <div className="ls-field__row">
                  <span>Every</span>
                  <input
                    className="cx-input ls-repeat__n"
                    type="number"
                    min={1}
                    max={365}
                    aria-label="Interval"
                    value={rep.every}
                    onChange={(e) => {
                      const every = Math.max(1, Math.min(365, Number(e.target.value) || 1));
                      set({ repeat: { ...rep, every } });
                    }}
                  />
                  <select
                    className="cx-input"
                    aria-label="Unit"
                    value={rep.unit}
                    onChange={(e) => set({ repeat: { every: rep.every, unit: e.target.value as Repeat["unit"] } })}
                  >
                    {(["day", "week", "month", "year"] as const).map((u) => (
                      <option key={u} value={u}>
                        {u}
                        {rep.every === 1 ? "" : "s"}
                      </option>
                    ))}
                  </select>
                </div>
                {rep.unit === "week" && (
                  <div className="ls-weekdays" role="group" aria-label="Days">
                    {[1, 2, 3, 4, 5, 6, 0].map((d) => {
                      const on = rep.weekdays?.includes(d) ?? false;
                      return (
                        <button
                          key={d}
                          type="button"
                          className={`ls-weekday${on ? " is-on" : ""}`}
                          aria-pressed={on}
                          onClick={() => {
                            const next = on ? (rep.weekdays ?? []).filter((x) => x !== d) : [...(rep.weekdays ?? []), d];
                            set({ repeat: { ...rep, weekdays: next.length ? next.sort() : undefined } });
                          }}
                        >
                          {WEEKDAY_NAMES[d].slice(0, 2)}
                        </button>
                      );
                    })}
                  </div>
                )}
                {item.repeat && <p className="ls-hint">{describeRepeat(item.repeat)}. Ticking it moves it to the next date.</p>}
              </div>
            )}
          </div>

          <div className="ls-field">
            <span className="cx-label">Priority</span>
            <Segmented
              size="sm"
              value={String(item.priority)}
              onChange={(v) => set({ priority: Number(v) as Priority })}
              options={[
                { value: "0", label: "None" },
                { value: "1", label: "Low" },
                { value: "2", label: "Medium" },
                { value: "3", label: "High" },
              ]}
            />
          </div>

          <div className="ls-field">
            <span className="cx-label">Labels</span>
            <div className="ls-labels">
              {labels.map((l) => {
                const on = item.labels.includes(l.id);
                return (
                  <button
                    key={l.id}
                    type="button"
                    aria-pressed={on}
                    className={`ls-tag ls-tag--pick${on ? " is-on" : ""}`}
                    style={{ ["--ls-tag" as string]: `var(--sel-${l.color})` }}
                    onClick={() => set({ labels: on ? item.labels.filter((x) => x !== l.id) : [...item.labels, l.id] })}
                  >
                    #{l.name}
                  </button>
                );
              })}
              <input
                className="cx-input ls-labels__new"
                placeholder="New label"
                aria-label="New label"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value.replace(/[#\s]/g, ""))}
                onKeyDown={async (e) => {
                  if (e.key !== "Enter" || !newLabel) return;
                  const color = SELECT_COLORS[(labels.length + 1) % SELECT_COLORS.length];
                  const l = await labelActions.create(newLabel, color);
                  setNewLabel("");
                  set({ labels: [...new Set([...item.labels, l.id])] });
                }}
              />
            </div>
          </div>

          <label className="ls-field">
            <span className="cx-label">Location</span>
            <input
              className="cx-input"
              value={location}
              placeholder="Shop, address or place"
              onChange={(e) => setLocation(e.target.value)}
              onBlur={() => location !== item.location && set({ location })}
            />
          </label>

          <div className="ls-field">
            <span className="cx-label">Where</span>
            <div className="ls-field__row">
              <select
                className="cx-input"
                aria-label="List"
                value={item.listId}
                disabled={!!item.parentId}
                onChange={(e) => set({ listId: e.target.value, sectionId: null })}
              >
                {simpleLists.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name || "Untitled"}
                  </option>
                ))}
              </select>
              <select
                className="cx-input"
                aria-label="Section"
                value={item.sectionId ?? ""}
                disabled={!!item.parentId}
                onChange={(e) => set({ sectionId: e.target.value || null })}
              >
                <option value="">No section</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name || "Untitled"}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {!item.parentId && (
            <div className="ls-field">
              <span className="cx-label">Subtasks</span>
              <ul className="ls-subtasks">
                {subtasks.map((s) => (
                  <li key={s.id} className={s.done ? "is-done" : undefined}>
                    <ItemCheck item={s} plain={plain} onToggle={() => actions.complete(s.id, !s.done, today)} />
                    <span className="ls-subtasks__title">{s.title || "Untitled"}</span>
                    <Button size="sm" variant="ghost" icon="x" aria-label={`Delete ${s.title}`} onClick={() => actions.remove(s.id)} />
                  </li>
                ))}
              </ul>
              <input
                className="cx-input"
                placeholder="Add subtask"
                aria-label="Add subtask"
                value={newSub}
                onChange={(e) => setNewSub(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || !newSub.trim()) return;
                  void actions.create({ id: newId(), listId: item.listId, parentId: item.id, sectionId: item.sectionId, title: newSub.trim() });
                  setNewSub("");
                }}
              />
            </div>
          )}
        </div>

        <footer className="ls-detail__foot">
          <span className="ls-hint">Added {new Date(item.createdAt).toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" })}</span>
          <Button
            size="sm"
            variant="danger"
            icon="trash"
            onClick={async () => {
              const n = subtasks.length;
              if (await dialog.confirm(n ? `Delete this item and its ${n} subtask${n === 1 ? "" : "s"}?` : "Delete this item?", { confirmLabel: "Delete", danger: true })) {
                actions.remove(item.id);
                onClose();
              }
            }}
          >
            Delete
          </Button>
        </footer>
      </aside>
    </>
  );
}

function addDay(s: string, n: number): string {
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n, 12);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}
