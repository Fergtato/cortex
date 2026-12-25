import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, formatClock, PageFrame, useAction, useRouter, useShared, type AddItemsInput, type AddItemsResult, type ModuleViewProps, type SimpleListSummary } from "@cortex/core";
import type { AgendaItem } from "@cortex/core/server";
import { Button, EmptyState, Icon, Input, Menu, MenuItem, Skeleton, cx, dateLocale, usePhone } from "@cortex/ui";
import { sortDay, sortOverdue } from "../shared/day";
import { TODAY_SOURCES } from "../shared/types";
import { KEY, useDay, useTodayPrefs } from "./data";
import { addDays, captureLine, overdueLabel, pageState, undoTick } from "./rows";
import "./today.css";

/*
 * The Today page: quick add, the Capture line, overdue to-dos, then the day.
 * Ticks are optimistic and kept in page state, so a ticked row stays where
 * it was, struck through, until the page is left, even when a refresh no
 * longer returns it (a repeating to-do moves to its next date).
 */

const LABEL = new Map<string, string>(TODAY_SOURCES.map((s) => [s.id, s.label]));
const keyOf = (a: AgendaItem) => `${a.source}:${a.id}`;
const errorOf = (e: unknown, fallback: string) => (e instanceof Error && e.message) || fallback;

interface Tick {
  /** The item as it was when first ticked here: its date and place stay. */
  item: AgendaItem;
  overdue: boolean;
  done: boolean;
  pending: boolean;
  /** The app's answer to the tick (Lists says `repeated`). */
  response?: unknown;
}

export function TodayPage(_props: ModuleViewProps) {
  const { today, q } = useDay();
  const qc = useQueryClient();
  const { navigate } = useRouter();
  const [ticks, setTicks] = useState<Record<string, Tick>>({});
  const [moved, setMoved] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<string | null>(null);

  // A new day starts clean.
  useEffect(() => {
    setTicks({});
    setMoved(new Set());
  }, [today]);
  useEffect(() => {
    if (!status) return;
    const t = setTimeout(() => setStatus(null), 6000);
    return () => clearTimeout(t);
  }, [status]);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: KEY });
    void qc.invalidateQueries({ queryKey: ["lists"] });
  };

  const data = q.data;
  const { overdue, items } = useMemo(() => {
    if (!data) return { overdue: [], items: [] };
    const merge = (list: AgendaItem[], isOverdue: boolean) => {
      const seen = new Set(list.map(keyOf));
      const kept = Object.values(ticks)
        .filter((t) => t.overdue === isOverdue && !seen.has(keyOf(t.item)))
        .map((t) => t.item);
      // Ticked rows sort as they were, so ticking never moves a row.
      return [...list.map((a) => ticks[keyOf(a)]?.item ?? a), ...kept].filter((a) => !moved.has(keyOf(a)));
    };
    return { overdue: sortOverdue(merge(data.overdue, true)), items: sortDay(merge(data.items, false)) };
  }, [data, ticks, moved]);

  const isDone = (a: AgendaItem) => ticks[keyOf(a)]?.done ?? !!a.done;

  async function toggle(a: AgendaItem, isOverdue: boolean) {
    const k = keyOf(a);
    const t = ticks[k];
    if (!a.complete || t?.pending) return;
    const item = t?.item ?? a;
    const was = isDone(a);
    setTicks((p) => ({ ...p, [k]: { item, overdue: isOverdue, done: !was, pending: true, response: t?.response } }));
    try {
      let response = t?.response;
      if (!was) {
        response = await api(a.complete, { method: "POST", json: { done: true, today } });
      } else {
        const how = undoTick(item, t?.response);
        if (how.moveTo && item.move) await api(item.move, { method: "PATCH", json: { dueDate: how.moveTo } });
        else await api(a.complete, { method: "POST", json: { done: false, today } });
        response = undefined;
      }
      setTicks((p) => ({ ...p, [k]: { item, overdue: isOverdue, done: !was, pending: false, response } }));
    } catch (e) {
      setTicks((p) => ({ ...p, [k]: { item, overdue: isOverdue, done: was, pending: false, response: t?.response } }));
      setStatus(errorOf(e, `Couldn't change "${a.title}".`));
    }
    refresh();
  }

  async function tomorrow(a: AgendaItem) {
    if (!a.move) return;
    const k = keyOf(a);
    setMoved((m) => new Set(m).add(k));
    try {
      await api(a.move, { method: "PATCH", json: { dueDate: addDays(today, 1) } });
    } catch (e) {
      setMoved((m) => {
        const n = new Set(m);
        n.delete(k);
        return n;
      });
      setStatus(errorOf(e, `Couldn't move "${a.title}".`));
    }
    refresh();
  }

  const open = (a: AgendaItem) => a.href && navigate(a.href);
  const view = pageState({ isPending: q.isPending, isError: q.isError, hasData: !!data });
  const date = new Date(`${today}T12:00:00`).toLocaleDateString(dateLocale(), { weekday: "long", day: "numeric", month: "long" });

  return (
    <PageFrame
      crumbs={["Today"]}
      title="Today"
      subtitle={date}
      actions={<Button variant="ghost" size="sm" icon="sliders" aria-label="What shows on Today" title="What shows" onClick={() => navigate("/settings/today/sources")} />}
    >
      <div className="td-page">
        <QuickAdd today={today} onAdded={refresh} onStatus={setStatus} />
        <CaptureLine onOpen={() => navigate("/capture")} />
        {(status || view === "stale") && (
          <p className="td-status" role="status">
            {status ?? "Couldn't refresh. Showing what loaded earlier."}
          </p>
        )}
        {view === "loading" ? (
          <ul className="td-list" aria-label="Loading">
            {[0, 1, 2, 3].map((i) => (
              <li key={i} className="td-row td-row--skel">
                <Skeleton width={20} height={20} />
                <Skeleton width={`${60 - i * 8}%`} />
              </li>
            ))}
          </ul>
        ) : view === "error" ? (
          <EmptyState icon="sun" title="Today didn't load." actions={<Button onClick={() => void q.refetch()}>Retry</Button>} compact />
        ) : (
          <>
            {overdue.length > 0 && (
              <section className="td-section" aria-labelledby="td-overdue">
                <h2 id="td-overdue" className="td-section__head">
                  <span>Overdue</span>
                  <span className="td-section__count">{overdue.length}</span>
                </h2>
                <ul className="td-list">
                  {overdue.map((a) => (
                    <Row key={keyOf(a)} item={a} done={isDone(a)} pending={!!ticks[keyOf(a)]?.pending} onTick={() => void toggle(a, true)} onOpen={() => open(a)} when={overdueLabel(a.date, today)} hideApp>
                      {a.move && !isDone(a) && (
                        <Button size="sm" variant="outline" className="td-row__later" onClick={() => void tomorrow(a)}>
                          Tomorrow
                        </Button>
                      )}
                    </Row>
                  ))}
                </ul>
              </section>
            )}
            {items.length > 0 ? (
              <ul className="td-list td-list--day" aria-label="Today">
                {items.map((a) => (
                  <Row key={keyOf(a)} item={a} done={isDone(a)} pending={!!ticks[keyOf(a)]?.pending} onTick={() => void toggle(a, false)} onOpen={() => open(a)} when={a.time ? formatClock(a.time) : undefined} />
                ))}
              </ul>
            ) : (
              overdue.length === 0 && <EmptyState icon="sun" title="Nothing due today" compact />
            )}
          </>
        )}
      </div>
    </PageFrame>
  );
}

/** "3 captures to sort", when Capture is on and has any. */
function CaptureLine({ onOpen }: { onOpen: () => void }) {
  const n = useShared<number>("capture.count");
  const line = captureLine(n ?? 0);
  if (!line) return null;
  return (
    <button type="button" className="td-capture" onClick={onOpen}>
      <Icon name="inbox" size={16} />
      <span className="td-capture__text">{line}</span>
      <Icon name="chevron-right" size={16} />
    </button>
  );
}

/**
 * One line: the tick (or a dot for things that can't be ticked), the title with
 * its details and app underneath, and on the right when it is (a time, or how
 * overdue) plus any action.
 */
function Row({ item, done, pending, when, hideApp, onTick, onOpen, children }: { item: AgendaItem; done: boolean; pending: boolean; when?: string; hideApp?: boolean; onTick: () => void; onOpen: () => void; children?: ReactNode }) {
  const label = LABEL.get(item.source) ?? item.source;
  const meta = item.meta && item.meta !== label ? item.meta : "";
  const app = hideApp ? "" : label;
  return (
    <li className={cx("td-row", done && "td-row--done")}>
      {item.complete ? (
        <button type="button" role="checkbox" aria-checked={done} aria-label={`Done: ${item.title}`} className="cx-check td-row__tick" disabled={pending} onClick={onTick}>
          <span className="cx-check__box" aria-hidden>
            {done && <Icon name="check" size={12} strokeWidth={2.25} />}
          </span>
        </button>
      ) : (
        <span className="td-row__tick td-row__mark" aria-hidden />
      )}
      <button type="button" className="td-row__main" onClick={onOpen} disabled={!item.href}>
        <span className="td-row__title">{item.title}</span>
        {(meta || app) && (
          <span className="td-row__meta">
            {meta}
            {meta && app && <span className="td-row__sep" aria-hidden> · </span>}
            {app && <span className="td-row__app">{app}</span>}
          </span>
        )}
      </button>
      {(when || children) && (
        <span className="td-row__end">
          {when && <span className="td-row__when">{when}</span>}
          {children}
        </span>
      )}
    </li>
  );
}

/** A to-do for today on a remembered list, through Lists' own action. */
function QuickAdd({ today, onAdded, onStatus }: { today: string; onAdded: () => void; onStatus: (s: string) => void }) {
  const addItems = useAction<AddItemsInput, AddItemsResult | null>("lists.addItems");
  const lists = useShared<SimpleListSummary[]>("lists.simple");
  const { prefs, setPrefs } = useTodayPrefs();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const phone = usePhone();
  if (!addItems) return null;
  const current = lists?.find((l) => l.id === prefs.listId);
  // No list chosen yet: Lists asks on the first add (and offers "New list: To do").
  const listLabel = current ? current.name : "Choose a list";

  async function submit(e: FormEvent) {
    e.preventDefault();
    const line = text.trim();
    if (!line || busy || !addItems) return;
    setBusy(true);
    try {
      const r = await addItems({ items: [line], suggestedName: "To do", icon: "list-todo", listId: current?.id, quickAdd: true, dueDefault: today });
      if (r) {
        setText("");
        if (r.listId !== prefs.listId) setPrefs({ listId: r.listId });
        if (!r.added) onStatus(`Already on ${r.listName}`);
        onAdded();
      }
    } catch (err) {
      onStatus(errorOf(err, "Couldn't add that."));
    } finally {
      setBusy(false);
      form.current?.querySelector("input")?.focus();
    }
  }

  return (
    <form ref={form} className="td-add" onSubmit={submit}>
      <Input className="td-add__field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a to-do for today" aria-label="Add a to-do for today" maxLength={500} enterKeyHint="done" />
      {lists && lists.length > 0 && (
        <>
          <button type="button" className="td-add__list" aria-label={`List: ${listLabel}`} onClick={(e) => setMenu(e.currentTarget)}>
            <span className="td-add__list-to">{current ? "To" : ""}</span>
            <span className="td-add__list-name">{listLabel}</span>
            <Icon name="chevron-down" size={14} />
          </button>
          <Menu open={!!menu} anchor={menu} onClose={() => setMenu(null)} placement="bottom-end" aria-label="Add to">
            {lists.map((l) => (
              <MenuItem
                key={l.id}
                checked={l.id === current?.id}
                onClick={() => {
                  setMenu(null);
                  setPrefs({ listId: l.id });
                }}
              >
                {l.name}
              </MenuItem>
            ))}
          </Menu>
        </>
      )}
      {phone ? (
        <Button type="submit" variant="primary" icon="plus" className="td-add__go" disabled={!text.trim() || busy} aria-label="Add" />
      ) : (
        <Button type="submit" variant="primary" icon="plus" className="td-add__go" disabled={!text.trim() || busy}>
          Add
        </Button>
      )}
    </form>
  );
}
