import { useEffect, useRef, useState, type ReactNode } from "react";
import { api, useDialog } from "@cortex/core";
import { Button, Icon, type IconName } from "@cortex/ui";
import { useQueryClient } from "@tanstack/react-query";
import { SELECT_COLORS } from "@cortex/icons/colors";
import type { z } from "zod";
import type { itemBulk } from "../../shared/schema";
import { PRIORITY_NAMES, type Label, type Priority, type Section } from "../../shared/types";
import { useStoreContext } from "../context";
import { isSimple } from "../types";
import { refresh } from "./api";
import { Popover } from "../components/Popover";

type ItemBulk = z.infer<typeof itemBulk>;

/*
 * Multi-select for list items. Ctrl/⌘+click picks items one by one,
 * Shift+click picks a range, a long press picks on touch screens, and the
 * top bar's Select button turns it on with no keys. While anything is picked,
 * a bar along the bottom acts on all of them in one request.
 */

export interface Picker {
  /** Selection mode: rows show tick boxes and a tap picks instead of editing. */
  active: boolean;
  picked: Set<string>;
  /** A click (or long press) on a row; modifier keys decide how it adds up. */
  pick: (id: string, e?: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean }) => void;
  start: () => void;
  clear: () => void;
}

/** `order` is every visible item id, top to bottom (for Shift ranges). */
export function usePicker(order: string[]): Picker {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState(false);
  const anchor = useRef<string | null>(null);
  // Items that vanish (deleted, moved away) leave the selection.
  const key = order.join(",");
  useEffect(() => {
    setPicked((p) => {
      const keep = new Set([...p].filter((id) => order.includes(id)));
      return keep.size === p.size ? p : keep;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const active = mode || picked.size > 0;
  const clear = () => {
    setPicked(new Set());
    setMode(false);
    anchor.current = null;
  };
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target as HTMLElement).closest("input, textarea, [role=menu]")) clear();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return {
    active,
    picked,
    start: () => setMode(true),
    clear,
    pick: (id, e) => {
      setPicked((p) => {
        const next = new Set(p);
        if (e?.shiftKey && anchor.current && order.includes(anchor.current)) {
          const [a, b] = [order.indexOf(anchor.current), order.indexOf(id)].sort((x, y) => x - y);
          for (const x of order.slice(a, b + 1)) next.add(x);
          return next;
        }
        if (next.has(id)) next.delete(id);
        else next.add(id);
        anchor.current = id;
        return next;
      });
    },
  };
}

/** Pointer handlers for a row: modifier clicks and long presses pick. */
export function usePickHandlers(picker: Picker | undefined, id: string) {
  const timer = useRef(0);
  // A long press picks; the click the browser sends after it mustn't undo that.
  const pressed = useRef(false);
  if (!picker) return {};
  return {
    onMouseDownCapture: (e: React.MouseEvent) => {
      if (picker.active || e.metaKey || e.ctrlKey || e.shiftKey) {
        if ((e.target as HTMLElement).closest(".ls-check, .ls-item__open")) return;
        e.preventDefault();
      }
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (pressed.current) {
        pressed.current = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (picker.active || e.metaKey || e.ctrlKey || e.shiftKey) {
        if ((e.target as HTMLElement).closest(".ls-check, .ls-item__open") && !picker.active) return;
        e.preventDefault();
        e.stopPropagation();
        picker.pick(id, e);
      }
    },
    onTouchStart: () => {
      pressed.current = false;
      timer.current = window.setTimeout(() => {
        pressed.current = true;
        navigator.vibrate?.(10);
        picker.pick(id);
      }, 480);
    },
    onTouchMove: () => clearTimeout(timer.current),
    onTouchEnd: () => clearTimeout(timer.current),
  };
}

/* ------------------------------------------------------------------ bar */

function addDays(today: string, n: number): string {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

interface Choice {
  label: string;
  icon?: IconName;
  color?: string;
  run: () => void;
}

function BarMenu({ icon, label, choices, children }: { icon: IconName; label: string; choices: Choice[]; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  return (
    <span className="ls-menu-wrap" ref={wrap}>
      <Button size="sm" variant="ghost" icon={icon} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>
        {label}
      </Button>
      {open && (
        <Popover anchor={wrap} onClose={() => setOpen(false)} placement="top-start" gap={8} className="ls-menu" role="menu" aria-label={label}>
            {choices.map((c) => (
              <button
                key={c.label}
                type="button"
                role="menuitem"
                className="ls-menu__item ls-pickbar__choice"
                onClick={() => {
                  setOpen(false);
                  c.run();
                }}
              >
                {c.icon && <Icon name={c.icon} size={14} />}
                {c.color && <span className="ls-pickbar__dot" style={{ background: `var(--sel-${c.color})` }} />}
                {c.label}
              </button>
            ))}
            {children}
        </Popover>
      )}
    </span>
  );
}

export function PickBar({
  picker,
  today,
  listId,
  sections,
  labels,
  allDone,
}: {
  picker: Picker;
  today: string;
  /** The list being shown (moving within it offers its sections). */
  listId?: string;
  sections?: Section[];
  labels: Label[];
  /** Every picked item is ticked: offer "Reopen" instead of "Complete". */
  allDone: boolean;
}) {
  const qc = useQueryClient();
  const dialog = useDialog();
  const store = useStoreContext();
  const n = picker.picked.size;
  const lists = store.lists.filter(isSimple).filter((l) => l.id !== listId);

  const send = async (b: Omit<ItemBulk, "ids" | "today">) => {
    const ids = [...picker.picked];
    picker.clear();
    await api("/lists/items/bulk", { method: "POST", json: { ...b, ids, today } });
    refresh(qc);
  };

  if (!picker.active) return null;
  return (
    <div className="ls-pickbar" role="toolbar" aria-label="Selected items">
      <span className="ls-pickbar__count">{n ? `${n} selected` : "Tap items to select"}</span>
      {n > 0 && (
        <>
          <Button size="sm" variant="ghost" icon="check" onClick={() => void send({ action: allDone ? "reopen" : "complete" })}>
            {allDone ? "Reopen" : "Complete"}
          </Button>
          <BarMenu
            icon="calendar"
            label="Date"
            choices={[
              { label: "Today", run: () => void send({ action: "update", patch: { dueDate: today } }) },
              { label: "Tomorrow", run: () => void send({ action: "update", patch: { dueDate: addDays(today, 1) } }) },
              { label: "Next week", run: () => void send({ action: "update", patch: { dueDate: addDays(today, 7) } }) },
              {
                label: "Pick a date…",
                run: async () => {
                  const v = await dialog.prompt("Date (YYYY-MM-DD):", today);
                  if (v && /^\d{4}-\d{2}-\d{2}$/.test(v.trim())) void send({ action: "update", patch: { dueDate: v.trim() } });
                },
              },
              { label: "No date", run: () => void send({ action: "update", patch: { dueDate: null } }) },
            ]}
          />
          <BarMenu
            icon="folder"
            label="Move"
            choices={[
              ...(listId && sections?.length
                ? [{ label: "No section", run: () => void send({ action: "update", patch: { sectionId: null } }) }, ...sections.map((s) => ({ label: s.name || "Untitled section", run: () => void send({ action: "update", patch: { sectionId: s.id } }) }))]
                : []),
              ...lists.map((l) => ({ label: `To ${l.name || "Untitled"}`, icon: "list" as IconName, run: () => void send({ action: "update", patch: { listId: l.id } }) })),
            ]}
          />
          <BarMenu
            icon="flag"
            label="Priority"
            choices={([3, 2, 1, 0] as Priority[]).map((p) => ({ label: p ? PRIORITY_NAMES[p] : "No priority", run: () => void send({ action: "update", patch: { priority: p } }) }))}
          />
          {labels.length > 0 && (
            <BarMenu icon="tag" label="Label" choices={labels.map((l) => ({ label: `#${l.name}`, color: SELECT_COLORS.includes(l.color as never) ? l.color : "gray", run: () => void send({ action: "update", addLabels: [l.id] }) }))} />
          )}
          <Button
            size="sm"
            variant="ghost"
            icon="trash"
            onClick={async () => {
              if (await dialog.confirm(`Delete ${n} item${n === 1 ? "" : "s"}?`, { confirmLabel: "Delete", danger: true })) void send({ action: "delete" });
            }}
          >
            Delete
          </Button>
        </>
      )}
      <Button size="sm" variant="ghost" icon="x" aria-label="Done selecting" title="Done (Esc)" onClick={picker.clear} />
    </div>
  );
}
