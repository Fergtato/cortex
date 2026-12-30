import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "hexium";
import { newId } from "@cortex/core";
import { quickAdd, sectionHint, type QuickToken } from "../../shared/quickadd";
import { describeDay, describeRepeat, type Label, type ListItem, type Priority } from "../../shared/types";
import { useItemActions, useLabelActions, useLabels, useSections, type NewItem } from "./api";

/* Small pieces shared by the list page, smart views, the embed and widgets. */

export const PRIORITY_COLOR: Record<Priority, string> = {
  0: "var(--ink-300)",
  1: "var(--sel-blue)",
  2: "var(--sel-orange)",
  3: "var(--sel-red)",
};

export function useLabelMap(): Map<string, Label> {
  const labels = useLabels().data;
  return useMemo(() => new Map((labels ?? []).map((l) => [l.id, l])), [labels]);
}

/** The round tick box (or a bullet, in a plain list). Priority tints its ring. */
export function ItemCheck({
  item,
  plain,
  onToggle,
}: {
  item: Pick<ListItem, "done" | "priority" | "title">;
  plain?: boolean;
  onToggle: () => void;
}) {
  if (plain) return <span className="ls-bullet" aria-hidden />;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={item.done}
      aria-label={item.done ? `Untick ${item.title || "item"}` : `Tick ${item.title || "item"}`}
      className={`ls-check${item.done ? " is-done" : ""}`}
      style={{ ["--ls-prio" as string]: PRIORITY_COLOR[item.priority] }}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
    >
      {item.done && <Icon name="check" size={12} />}
    </button>
  );
}

/** The line of details under an item's title. */
export function ItemMeta({
  item,
  today,
  labels,
  listName,
  subtasks,
}: {
  item: ListItem;
  today: string;
  labels: Map<string, Label>;
  listName?: string;
  subtasks?: { done: number; total: number };
}) {
  const parts = [];
  if (item.dueDate) {
    const overdue = !item.done && item.dueDate < today;
    parts.push(
      <span key="d" className={`ls-meta__due${overdue ? " is-overdue" : item.dueDate === today ? " is-today" : ""}`}>
        <Icon name="calendar" size={12} />
        {describeDay(item.dueDate, today)}
        {item.dueTime && ` ${item.dueTime}`}
        {item.repeat && (
          <span className="ls-meta__repeat" title={describeRepeat(item.repeat)}>
            <Icon name="repeat" size={12} />
          </span>
        )}
      </span>,
    );
  }
  if (subtasks && subtasks.total > 0)
    parts.push(
      <span key="s" className="ls-meta__part">
        <Icon name="subtask" size={12} />
        {subtasks.done}/{subtasks.total}
      </span>,
    );
  if (item.location)
    parts.push(
      <span key="l" className="ls-meta__part">
        <Icon name="pin" size={12} />
        {item.location}
      </span>,
    );
  for (const id of item.labels) {
    const l = labels.get(id);
    if (l)
      parts.push(
        <span key={`t${id}`} className="ls-tag" style={{ ["--ls-tag" as string]: `var(--sel-${l.color})` }}>
          #{l.name}
        </span>,
      );
  }
  if (item.description)
    parts.push(
      <span key="n" className="ls-meta__note">
        {item.description.split("\n")[0].slice(0, 80)}
      </span>,
    );
  if (listName)
    parts.push(
      <span key="list" className="ls-meta__list">
        {listName}
      </span>,
    );
  if (!parts.length) return null;
  return <div className="ls-meta">{parts}</div>;
}

const TOKEN_ICON: Record<QuickToken["kind"], "calendar" | "clock" | "repeat" | "tag" | "flag" | "pin" | "list"> = {
  date: "calendar",
  time: "clock",
  duration: "clock",
  repeat: "repeat",
  label: "tag",
  priority: "flag",
  location: "pin",
  section: "list",
};

/**
 * The add-item field. Typing "Milk tomorrow #shop !! @Tesco" shows each
 * recognised part as a chip (click one to keep it as plain text); Enter adds
 * the item with those fields. Unknown labels are created. "/" offers the
 * list's sections and files the item in the one named.
 */
export function QuickAdd({
  listId,
  sectionId = null,
  parentId = null,
  today,
  placeholder = "Add item",
  defaults,
  autoFocus,
  onAdded,
  onCancel,
  className,
  nestTarget,
}: {
  listId: string | null;
  sectionId?: string | null;
  parentId?: string | null;
  today: string;
  placeholder?: string;
  /** Fields a new item starts with (e.g. today's date in the Today view). */
  defaults?: Partial<NewItem>;
  autoFocus?: boolean;
  onAdded?: (item: ListItem) => void;
  onCancel?: () => void;
  className?: string;
  /** The item above: Tab makes the new item its subtask. */
  nestTarget?: { id: string; title: string } | null;
}) {
  const [text, setText] = useState("");
  const [asSub, setAsSub] = useState(false);
  const [ignore, setIgnore] = useState<Set<string>>(new Set());
  const ref = useRef<HTMLInputElement>(null);
  const labels = useLabels().data ?? [];
  const labelActions = useLabelActions();
  const items = useItemActions();
  const sections = useSections(listId).data;
  const names = useMemo(() => (sections ?? []).map((s) => s.name), [sections]);
  const parsed = useMemo(() => quickAdd(text, today, ignore, { sections: names }), [text, today, ignore, names]);
  const [caret, setCaret] = useState(0);
  const [at, setAt] = useState(0);
  const [closed, setClosed] = useState(false);
  const found = closed || parsed.section ? null : sectionHint(text, caret, names);
  const hint = found && { ...found, names: found.names.slice(0, 8) };

  function pickSection(name: string) {
    if (!hint) return;
    const next = `${text.slice(0, hint.start)}/${name} `;
    setText(next + text.slice(hint.end).trimStart());
    setCaret(next.length);
    setAt(0);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(next.length, next.length);
    });
  }

  async function submit() {
    const p = parsed;
    if (!listId || !p.title) return;
    const labelIds: string[] = [];
    for (const name of p.labels) {
      const hit = labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
      labelIds.push(hit ? hit.id : (await labelActions.create(name)).id);
    }
    setText("");
    setIgnore(new Set());
    const named = p.section && sections?.find((s) => s.name.trim() === p.section);
    const item = await items.create({
      id: newId(),
      ...defaults,
      listId,
      sectionId: named ? named.id : sectionId,
      parentId: named ? null : asSub && nestTarget ? nestTarget.id : parentId,
      title: p.title,
      ...(p.dueDate ? { dueDate: p.dueDate } : {}),
      ...(p.dueTime ? { dueTime: p.dueTime } : {}),
      ...(p.repeat ? { repeat: p.repeat } : {}),
      ...(p.priority ? { priority: p.priority } : {}),
      ...(p.location ? { location: p.location } : {}),
      ...(labelIds.length ? { labels: [...new Set([...(defaults?.labels ?? []), ...labelIds])] } : {}),
    });
    onAdded?.(item);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (hint && !e.nativeEvent.isComposing && ["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(e.key) && !e.shiftKey) {
      e.preventDefault();
      if (e.key === "Escape") setClosed(true);
      else if (e.key === "Enter" || e.key === "Tab") pickSection(hint.names[at] ?? hint.names[0]);
      else setAt((at + (e.key === "ArrowDown" ? 1 : hint.names.length - 1)) % hint.names.length);
    } else if (e.key === "Tab" && nestTarget && !parentId) {
      e.preventDefault();
      setAsSub(!e.shiftKey && !asSub ? true : false);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    } else if (e.key === "Escape") {
      setText("");
      setIgnore(new Set());
      onCancel?.();
      ref.current?.blur();
    }
  }

  return (
    <div className={`ls-quick${className ? ` ${className}` : ""}`}>
      <div className="ls-quick__row">
        <Icon name="plus" size={14} />
        <input
          ref={ref}
          className="ls-quick__input"
          value={text}
          placeholder={listId ? placeholder : "Choose a list first"}
          disabled={!listId}
          autoFocus={autoFocus}
          aria-label={placeholder}
          onChange={(e) => {
            setText(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setAt(0);
            setClosed(false);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (!text) onCancel?.();
          }}
        />
      </div>
      {hint && (
        <div className="ls-quick__chips" role="group" aria-label="Sections" aria-live="polite">
          {hint.names.map((n, i) => (
            <button key={n} type="button" className={`ls-chip${i === at ? " is-on" : ""}`} aria-current={i === at || undefined} onMouseDown={(e) => e.preventDefault()} onClick={() => pickSection(n)}>
              <Icon name="list" size={12} />
              {n}
            </button>
          ))}
        </div>
      )}
      {asSub && nestTarget && (
        <div className="ls-quick__chips">
          <button type="button" className="ls-chip" title="Add as a normal item" onMouseDown={(e) => e.preventDefault()} onClick={() => setAsSub(false)}>
            <Icon name="subtask" size={12} />
            Subtask of {nestTarget.title || "Untitled"}
            <Icon name="x" size={10} />
          </button>
        </div>
      )}
      {parsed.tokens.length > 0 && <TokenChips parsed={parsed} today={today} onIgnore={(key) => setIgnore(new Set([...ignore, key]))} />}
    </div>
  );
}

/** Recognised quick-add words as chips; clicking one keeps it as plain text. */
export function TokenChips({ parsed, today, onIgnore }: { parsed: ReturnType<typeof quickAdd>; today: string; onIgnore: (key: string) => void }) {
  return (
    <div className="ls-quick__chips" aria-live="polite">
      {parsed.tokens.map((t) => (
        <button
          key={t.key + t.start}
          type="button"
          className="ls-chip"
          title="Keep as text"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onIgnore(t.key)}
        >
          <Icon name={TOKEN_ICON[t.kind]} size={12} />
          {chipText(t, parsed, today)}
          <Icon name="x" size={10} />
        </button>
      ))}
    </div>
  );
}

/** Applies quick-add words typed into an existing item: returns the patch (creating unknown labels). */
export function useQuickEdit() {
  const labels = useLabels().data ?? [];
  const labelActions = useLabelActions();
  return async (item: ListItem, text: string, today: string, ignore: ReadonlySet<string>) => {
    const p = quickAdd(text, today, ignore);
    if (!p.tokens.length) return { title: text };
    const ids: string[] = [];
    for (const name of p.labels) {
      const hit = labels.find((l) => l.name.toLowerCase() === name.toLowerCase());
      ids.push(hit ? hit.id : (await labelActions.create(name)).id);
    }
    return {
      title: p.title,
      ...(p.dueDate ? { dueDate: p.dueDate } : {}),
      ...(p.dueTime ? { dueTime: p.dueTime } : {}),
      ...(p.repeat ? { repeat: p.repeat } : {}),
      ...(p.tokens.some((t) => t.kind === "priority") ? { priority: p.priority } : {}),
      ...(p.location ? { location: p.location } : {}),
      ...(ids.length ? { labels: [...new Set([...item.labels, ...ids])] } : {}),
    };
  };
}

function chipText(t: QuickToken, p: ReturnType<typeof quickAdd>, today: string): string {
  switch (t.kind) {
    case "date":
      return p.dueDate ? describeDay(p.dueDate, today) : t.text;
    case "time":
      return p.dueTime ?? t.text;
    case "duration":
      return t.text;
    case "repeat":
      return p.repeat ? describeRepeat(p.repeat) : t.text;
    case "priority":
      return ["", "Low", "Medium", "High"][p.priority] + " priority";
    case "location":
      return p.location;
    case "section":
      return p.section ?? t.text;
    case "label":
      return t.text;
  }
}
