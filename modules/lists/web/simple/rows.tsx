import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { Icon } from "@cortex/ui";
import { quickAdd } from "../../shared/quickadd";
import type { Label, ListItem } from "../../shared/types";
import { ItemCheck, ItemMeta, TokenChips } from "./parts";
import { usePickHandlers, type Picker } from "./selection";

export type DropZone = "before" | "after";

export interface RowDnd {
  dragging: boolean;
  zone: DropZone | null;
  /** Dropping here nests the dragged item under this row ("in") or lifts it out of its parent ("out"). */
  nest?: "in" | "out" | null;
  onDragStart: (e: DragEvent) => void;
  onDragEnd: () => void;
  onDragOver: (e: DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: DragEvent) => void;
}

/**
 * One item. The title edits in place (Enter adds the next item, or on an
 * empty item lifts a subtask out / finishes adding; Tab and
 * Shift+Tab nest and un-nest, Backspace on an empty title deletes it); the
 * arrow opens the details panel.
 */
export function ItemRow({
  item,
  subtasks,
  plain,
  today,
  labels,
  listName,
  depth = 0,
  focused,
  selected,
  dnd,
  picker,
  onToggle,
  onOpen,
  onTitle,
  onEnter,
  onTab,
  onBackspaceEmpty,
  onEmptyBlur,
  onFocusDone,
}: {
  item: ListItem;
  subtasks?: ListItem[];
  plain?: boolean;
  today: string;
  labels: Map<string, Label>;
  listName?: string;
  depth?: 0 | 1;
  focused?: boolean;
  selected?: boolean;
  dnd?: RowDnd;
  /** Multi-select: modifier clicks, long presses and selection mode pick this row. */
  picker?: Picker;
  onToggle: () => void;
  onOpen: () => void;
  /** Saves an edited title; `ignore` lists quick-add words kept as text. */
  onTitle?: (title: string, ignore: ReadonlySet<string>) => void;
  /** Enter in the title; gets what was typed (empty means "done adding"). */
  onEnter?: (title: string) => void;
  onTab?: (outdent: boolean) => void;
  onBackspaceEmpty?: () => void;
  /** Leaving a row with an empty title (a blank new row) removes it. */
  onEmptyBlur?: () => void;
  onFocusDone?: () => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [ignore, setIgnore] = useState<Set<string>>(new Set());
  const ref = useRef<HTMLInputElement>(null);
  // Dates, #labels, !priority and @places typed into an existing item work like in the add field.
  const parsed = useMemo(() => (onTitle && title !== item.title ? quickAdd(title, today, ignore) : null), [onTitle, title, item.title, today, ignore]);
  // Follow server changes unless the person is typing in this row.
  useEffect(() => {
    if (document.activeElement !== ref.current) setTitle(item.title);
  }, [item.title]);
  useEffect(() => {
    if (focused && ref.current) {
      ref.current.focus();
      const n = ref.current.value.length;
      ref.current.setSelectionRange(n, n);
      onFocusDone?.();
    }
  }, [focused, onFocusDone]);

  const commit = () => {
    if (onTitle && title !== item.title) onTitle(title, ignore);
    if (ignore.size) setIgnore(new Set());
  };

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter") {
      e.preventDefault();
      commit();
      onEnter?.(title);
    } else if (e.key === "Tab" && onTab) {
      e.preventDefault();
      commit();
      onTab(e.shiftKey);
    } else if (e.key === "Backspace" && title === "" && onBackspaceEmpty) {
      e.preventDefault();
      onBackspaceEmpty();
    } else if (e.key === "Escape") {
      setTitle(item.title);
      ref.current?.blur();
    }
  }

  const sub = subtasks?.length ? { done: subtasks.filter((s) => s.done).length, total: subtasks.length } : undefined;
  const picked = !!picker?.picked.has(item.id);
  const pickProps = usePickHandlers(picker, item.id);

  return (
    <li
      className={
        `ls-item${depth ? " ls-item--sub" : ""}${item.done ? " is-done" : ""}${selected ? " is-selected" : ""}${picked ? " is-picked" : ""}${picker?.active ? " is-picking" : ""}` +
        `${dnd?.dragging ? " is-dragging" : ""}${dnd?.zone ? ` drop-${dnd.zone}` : ""}${dnd?.nest ? ` drop-nest-${dnd.nest}` : ""}`
      }
      draggable={!!dnd && !picker?.active}
      aria-selected={picker?.active ? picked : undefined}
      {...pickProps}
      onDragStart={dnd?.onDragStart}
      onDragEnd={dnd?.onDragEnd}
      onDragOver={dnd?.onDragOver}
      onDragLeave={dnd?.onDragLeave}
      onDrop={dnd?.onDrop}
    >
      {picker?.active ? (
        <span className={`ls-item__pick${picked ? " is-on" : ""}`} aria-hidden>
          {picked && <Icon name="check" size={10} strokeWidth={2.5} />}
        </span>
      ) : (
        dnd && (
          <span className="ls-item__grip" aria-hidden>
            <Icon name="grip" size={14} />
          </span>
        )
      )}
      <ItemCheck item={item} plain={plain} onToggle={onToggle} />
      <div className="ls-item__body">
        {onTitle ? (
          <input
            ref={ref}
            className="ls-item__title"
            value={title}
            aria-label="Item"
            placeholder="Item"
            readOnly={picker?.active}
            onChange={(e) => setTitle(e.target.value)}
            onBlur={() => {
              if (!title.trim() && !item.description && !subtasks?.length && onEmptyBlur) onEmptyBlur();
              else commit();
            }}
            onKeyDown={onKeyDown}
            // Text inputs inside a draggable row: keep selection drags as text.
            draggable={false}
            onDragStart={(e) => e.preventDefault()}
          />
        ) : (
          <button type="button" className="ls-item__title ls-item__title--static" onClick={onOpen}>
            {item.title || "Untitled"}
          </button>
        )}
        {parsed && parsed.tokens.length > 0 ? (
          <TokenChips parsed={parsed} today={today} onIgnore={(key) => setIgnore(new Set([...ignore, key]))} />
        ) : (
          <ItemMeta item={item} today={today} labels={labels} listName={listName} subtasks={sub} />
        )}
      </div>
      <button type="button" className="ls-item__open" aria-label={`Details for ${item.title || "item"}`} title="Details" onClick={onOpen}>
        <Icon name="chevron-right" size={14} />
      </button>
    </li>
  );
}

/** Before/after from where the pointer is over a row. */
export function zoneOf(e: DragEvent): DropZone {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return e.clientY - r.top < r.height / 2 ? "before" : "after";
}
