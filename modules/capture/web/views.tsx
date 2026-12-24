import { useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { PageFrame, useAction, type AddItemsInput, type AddItemsResult, type ModuleViewProps } from "@cortex/core";
import { Button, EmptyState, Icon, Menu, MenuItem, Modal, Skeleton, dateLocale, usePhone } from "@cortex/ui";
import type { Capture } from "../shared/types";
import { MAX_TEXT } from "../shared/types";
import { captureApi, KEY, useCaptures } from "./data";
import { useDestinations, type Destination } from "./destinations";
import { fileCapture } from "./file";
import { Picker, usePickState } from "./picker";
import { useCapture } from "./provider";
import { listLines } from "./text";

/*
 * The inbox: captures newest first, to send on to another app, edit or
 * delete. Captures not yet sent from this device show first. Several can
 * go to one list together, or be deleted together.
 */

function ago(iso: string, nowMs = Date.now()): string {
  const s = Math.round((nowMs - Date.parse(iso)) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} d ago`;
  return new Date(iso).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" });
}

const errorOf = (e: unknown, fallback: string) => (e instanceof Error && e.message) || fallback;

export function InboxPage(_props: ModuleViewProps) {
  const cap = useCapture();
  const q = useCaptures();
  const qc = useQueryClient();
  const phone = usePhone();
  const items = q.data ?? [];
  const pending = cap?.pending ?? [];
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });

  // Selection: the Select button, a long press, or Ctrl/⌘/Shift-click.
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const order = items.map((i) => i.id);
  const orderKey = order.join(",");
  useEffect(() => setPicked((p) => (([...p].every((id) => order.includes(id)) ? p : new Set([...p].filter((id) => order.includes(id)))))), [orderKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = selecting || picked.size > 0;
  const clearSel = () => {
    setPicked(new Set());
    setSelecting(false);
    anchor.current = null;
  };
  const pick = (id: string, e?: { shiftKey?: boolean }) =>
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
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !(e.target as HTMLElement).closest("input, textarea, [role=dialog]") && clearSel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const count = items.length + pending.length;
  return (
    <PageFrame
      crumbs={["Capture"]}
      title="Capture"
      subtitle={count ? `${count} waiting` : undefined}
      actions={
        items.length > 0 &&
        (active ? (
          <Button variant="ghost" size="sm" onClick={clearSel}>
            Cancel
          </Button>
        ) : (
          <Button variant="ghost" size="sm" icon="check-square" onClick={() => setSelecting(true)}>
            Select
          </Button>
        ))
      }
    >
      <div className="cp-inbox">
        <Composer />
        {pending.length > 0 && (
          <ul className="cp-list" aria-label="Not saved yet">
            {pending.map((d) => (
              <li key={d.id} className="cp-row cp-row--pending">
                <div className="cp-row__main">
                  <Clamp text={d.text} />
                  <div className="cp-row__meta">
                    <span className="cp-tag">Not saved yet</span>
                    <span>{ago(d.createdAt)}</span>
                  </div>
                </div>
                <div className="cp-row__tools">
                  <Button variant="ghost" size="sm" icon="trash" aria-label="Delete" title="Delete" onClick={() => cap?.discard(d.id)} />
                </div>
              </li>
            ))}
          </ul>
        )}
        {q.isPending ? (
          <div className="cp-list">
            <Skeleton height={64} />
            <Skeleton height={64} />
          </div>
        ) : q.isError ? (
          <p className="cp-error">The inbox didn't load. {errorOf(q.error, "")}</p>
        ) : items.length === 0 && !pending.length ? (
          <EmptyState icon="inbox" title="Nothing to sort">
            Captures you save land here.
          </EmptyState>
        ) : (
          <ul className="cp-list" aria-label="Inbox">
            {items.map((it) => (
              <Row key={it.id} item={it} selecting={active} picked={picked.has(it.id)} onPick={(e) => pick(it.id, e)} onLongPress={() => (setSelecting(true), pick(it.id))} onChanged={refresh} phone={phone} />
            ))}
          </ul>
        )}
      </div>
      {active && <SelectBar items={items.filter((i) => picked.has(i.id))} onDone={() => (clearSel(), void refresh())} />}
    </PageFrame>
  );
}

/** The inline box at the top of the inbox: Save only (the full box has Send to). */
function Composer() {
  const cap = useCapture();
  const [text, setText] = useState("");
  const ok = !!text.trim() && text.length <= MAX_TEXT;
  const save = () => {
    if (!ok || !cap) return;
    cap.save(text);
    setText("");
  };
  return (
    <div className="cp-compose">
      <textarea
        className="cx-textarea cp-compose__text"
        value={text}
        rows={2}
        placeholder="A thought, a note, a link"
        aria-label="New capture"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            save();
          }
        }}
      />
      <Button variant="primary" size="sm" disabled={!ok} onClick={save}>
        Save
      </Button>
    </div>
  );
}

/** Long text shows four lines; tapping shows the rest. */
function Clamp({ text, onOpen }: { text: string; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <p
      className="cp-row__text"
      data-open={open || undefined}
      onClick={() => {
        if (window.getSelection()?.toString()) return;
        setOpen((o) => !o);
        onOpen?.();
      }}
    >
      {text}
    </p>
  );
}

function Row({ item, selecting, picked, onPick, onLongPress, onChanged, phone }: { item: Capture; selecting: boolean; picked: boolean; onPick: (e?: { shiftKey?: boolean }) => void; onLongPress: () => void; onChanged: () => void; phone: boolean }) {
  const cap = useCapture();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.text);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const press = useRef<number | undefined>(undefined);
  // A long press picks; the click the browser sends after it mustn't undo that.
  const pressed = useRef(false);
  const [menu, setMenu] = useState<HTMLElement | null>(null);

  const saveEdit = async () => {
    const t = draft.trim();
    if (!t || t === item.text) return setEditing(false);
    setBusy(true);
    try {
      await captureApi.patch(item.id, draft);
      setEditing(false);
      onChanged();
    } catch (e) {
      setError(errorOf(e, "That edit didn't save."));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await captureApi.remove(item.id);
      onChanged();
    } catch (e) {
      setError(errorOf(e, "That capture wasn't deleted."));
      setBusy(false);
    }
  };

  return (
    <li
      className="cp-row"
      data-picked={picked || undefined}
      onPointerDown={(e) => {
        pressed.current = false;
        if (!phone || selecting || editing || e.pointerType !== "touch") return;
        press.current = window.setTimeout(() => {
          pressed.current = true;
          onLongPress();
        }, 500);
      }}
      onPointerUp={() => window.clearTimeout(press.current)}
      onPointerCancel={() => window.clearTimeout(press.current)}
      onPointerMove={() => window.clearTimeout(press.current)}
      onClickCapture={(e) => {
        if (pressed.current) {
          pressed.current = false;
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (selecting || e.ctrlKey || e.metaKey || e.shiftKey) {
          if ((e.target as HTMLElement).closest(".cp-row__edit")) return;
          e.preventDefault();
          e.stopPropagation();
          onPick({ shiftKey: e.shiftKey });
        }
      }}
    >
      {selecting && (
        <span className="cp-row__tick" aria-hidden="true">
          <Icon name={picked ? "check-square" : "square"} size={18} />
        </span>
      )}
      <div className="cp-row__main">
        {editing ? (
          <textarea
            className="cx-textarea cp-row__edit"
            value={draft}
            autoFocus
            rows={Math.min(8, Math.max(2, draft.split("\n").length))}
            aria-label="Edit capture"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void saveEdit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setDraft(item.text);
                setEditing(false);
              }
            }}
            onBlur={() => void saveEdit()}
          />
        ) : (
          <Clamp text={item.text} />
        )}
        <div className="cp-row__meta">
          <span>{ago(item.createdAt)}</span>
          {item.source === "api" && <span>From the API</span>}
        </div>
        {error && (
          <p className="cp-error" role="alert">
            {error}
          </p>
        )}
      </div>
      {!selecting && !editing && (
        <div className="cp-row__tools">
          <Button variant="secondary" size="sm" disabled={busy || !cap?.online} title={cap?.online ? undefined : "Needs a connection"} onClick={() => setSending(true)}>
            Send to
          </Button>
          <Button variant="ghost" size="sm" icon="more" aria-label="More" onClick={(e) => setMenu(e.currentTarget)} />
          <Menu open={!!menu} anchor={menu} onClose={() => setMenu(null)} placement="bottom-end" aria-label="Capture">
            <MenuItem
              icon="pencil"
              onClick={() => {
                setMenu(null);
                setDraft(item.text);
                setEditing(true);
              }}
            >
              Edit
            </MenuItem>
            <MenuItem
              icon="trash"
              danger
              onClick={() => {
                setMenu(null);
                void remove();
              }}
            >
              Delete
            </MenuItem>
          </Menu>
        </div>
      )}
      {sending && (
        <SendSheet
          text={item.text}
          onClose={() => setSending(false)}
          markFiled={() => captureApi.filed(item.id).then(() => undefined)}
          onFiled={(label, open) => {
            setSending(false);
            onChanged();
            cap?.toast({ text: `Added to ${label}`, open });
          }}
          onError={(msg) => {
            setSending(false);
            setError(msg);
          }}
        />
      )}
    </li>
  );
}

/** Send one capture on: the destinations, then any picker they need. */
function SendSheet({ text, onClose, markFiled, onFiled, onError }: { text: string; onClose: () => void; markFiled: () => Promise<void>; onFiled: (label: string, open?: () => void) => void; onError: (msg: string) => void }) {
  const { picking, pick, answer } = usePickState();
  const dests = useDestinations(text, pick);
  const [busy, setBusy] = useState(false);
  const go = async (d: Destination) => {
    setBusy(true);
    const r = await fileCapture(() => d.run(text), markFiled);
    setBusy(false);
    if (r.ok) onFiled(r.label, r.open);
    else if (!("cancelled" in r)) onError(r.error);
  };
  return (
    <Modal
      open
      onClose={() => (answer(null), onClose())}
      title={picking ? picking.title : "Send to"}
      size="sm"
      className="cp-box"
      footer={
        picking ? (
          <Button variant="secondary" icon="chevron-left" onClick={() => answer(null)}>
            Back
          </Button>
        ) : undefined
      }
    >
      {picking ? (
        <Picker state={picking} onPick={answer} />
      ) : (
        <div className="cp-dests">
          <p className="cp-dests__text">{text}</p>
          {dests.length ? (
            dests.map((d) => (
              <button key={d.id} type="button" className="cp-pick__item" disabled={busy} onClick={() => void go(d)}>
                <Icon name={d.icon} size={16} />
                <span className="cp-pick__label">{d.label}</span>
              </button>
            ))
          ) : (
            <p className="cp-pick__none">Turn on Lists, Notes or Bookmarks to send captures there.</p>
          )}
        </div>
      )}
    </Modal>
  );
}

/** The bar for selected captures: all their lines to one list, or delete them. */
function SelectBar({ items, onDone }: { items: Capture[]; onDone: () => void }) {
  const addItems = useAction<AddItemsInput, AddItemsResult | null>("lists.addItems");
  const cap = useCapture();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ids = useMemo(() => items.map((i) => i.id), [items]);
  const n = items.length;
  const toList = async () => {
    if (!addItems) return;
    setBusy(true);
    setError("");
    const r = await fileCapture(
      async () => {
        const ok = listLines(items.map((i) => i.text).join("\n"));
        if (!ok.ok) throw new Error(ok.error);
        const res = await addItems({ items: ok.items, suggestedName: "Captured", icon: "list-todo", quickAdd: true });
        return res ? { label: res.listName || "your list", open: res.open } : null;
      },
      () => captureApi.bulk(ids, "filed").then(() => undefined),
    );
    setBusy(false);
    if (r.ok) {
      cap?.toast({ text: `Added to ${r.label}`, open: r.open });
      onDone();
    } else if (!("cancelled" in r)) setError(r.error);
  };
  const remove = async () => {
    setBusy(true);
    try {
      await captureApi.bulk(ids, "delete");
      onDone();
    } catch (e) {
      setError(errorOf(e, "Those captures weren't deleted."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cp-selbar cx-floating" role="toolbar" aria-label="Selected captures">
      <span className="cp-selbar__count">{n ? `${n} selected` : "Select captures"}</span>
      {error && <span className="cp-error">{error}</span>}
      {addItems && (
        <Button size="sm" variant="secondary" icon="checklist" disabled={!n || busy || !cap?.online} onClick={() => void toList()}>
          Send to list
        </Button>
      )}
      <Button size="sm" variant="danger" icon="trash" disabled={!n || busy} onClick={() => void remove()}>
        Delete
      </Button>
    </div>
  );
}
