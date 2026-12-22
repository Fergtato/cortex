import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "@cortex/ui";

/*
 * Flows' floating pieces: a positioned popover (portalled to <body>, kept
 * on screen, flips above its anchor when there's no room), a searchable
 * grouped picker, a select, and token fields that highlight {{tokens}}.
 */

/* ---------------------------------------------------------------- popover */

export function Popover({ anchor, open, onClose, children, width, align = "start", className }: { anchor: RefObject<HTMLElement>; open: boolean; onClose: () => void; children: ReactNode; width?: number; align?: "start" | "end"; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden" });
  const place = useCallback(() => {
    const a = anchor.current;
    const el = ref.current;
    if (!a || !el) return;
    const r = a.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(width ?? Math.max(r.width, 220), vw - 16);
    const h = el.offsetHeight;
    let left = align === "end" ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, vw - w - 8));
    const below = vh - r.bottom - 8;
    const above = r.top - 8;
    const flip = h > below && above > below;
    const top = flip ? Math.max(8, r.top - h - 6) : Math.min(r.bottom + 6, vh - 8 - Math.min(h, below));
    setPos({ left, top, width: w, maxHeight: Math.max(160, (flip ? above : below) - 6), transformOrigin: flip ? "bottom left" : "top left" });
  }, [anchor, width, align]);
  useLayoutEffect(() => {
    if (!open) return;
    place();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    if (ref.current) ro?.observe(ref.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, place]);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
        anchor.current?.focus?.();
      }
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [open, onClose, anchor]);
  if (!open) return null;
  return createPortal(
    <div ref={ref} className={`fl-pop${className ? ` ${className}` : ""}`} style={pos} role="dialog">
      {children}
    </div>,
    document.body,
  );
}

/* ----------------------------------------------------------------- picker */

export interface PickItem {
  id: string;
  label: string;
  description?: string;
  icon?: IconName;
  group?: string;
  groupIcon?: IconName;
  disabled?: boolean;
  badge?: string;
}

/** A searchable list grouped by app, with arrow keys and Enter. */
export function PickList({ items, onPick, placeholder = "Search", empty = "Nothing matches." }: { items: PickItem[]; onPick: (id: string) => void; placeholder?: string; empty?: string }) {
  const [q, setQ] = useState("");
  const [cur, setCur] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => input.current?.focus(), []);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? items.filter((i) => `${i.label} ${i.description ?? ""} ${i.group ?? ""}`.toLowerCase().includes(s)) : items;
  }, [items, q]);
  useEffect(() => setCur(0), [q]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${cur}"]`)?.scrollIntoView({ block: "nearest" });
  }, [cur]);
  const pickable = (i: number) => shown[i] && !shown[i].disabled;
  const move = (d: number) => {
    let i = cur;
    for (let n = 0; n < shown.length; n++) {
      i = (i + d + shown.length) % shown.length;
      if (pickable(i)) break;
    }
    setCur(i);
  };
  let lastGroup: string | undefined;
  return (
    <div className="fl-pick">
      <div className="fl-pick__search">
        <Icon name="search" size={14} />
        <input
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") (e.preventDefault(), move(1));
            else if (e.key === "ArrowUp") (e.preventDefault(), move(-1));
            else if (e.key === "Enter" && pickable(cur)) (e.preventDefault(), onPick(shown[cur].id));
          }}
        />
      </div>
      <div className="fl-pick__list" ref={list} role="listbox">
        {!shown.length && <p className="fl-pick__empty">{empty}</p>}
        {shown.map((it, i) => {
          const head = it.group && it.group !== lastGroup ? it.group : null;
          lastGroup = it.group;
          return (
            <div key={it.id}>
              {head && (
                <div className="fl-pick__group">
                  {it.groupIcon && <Icon name={it.groupIcon} size={12} />}
                  {head}
                </div>
              )}
              <button type="button" role="option" aria-selected={i === cur} data-i={i} disabled={it.disabled} className={`fl-pick__item${i === cur ? " is-cur" : ""}`} onMouseEnter={() => setCur(i)} onClick={() => onPick(it.id)}>
                {it.icon && (
                  <span className="fl-pick__icon">
                    <Icon name={it.icon} size={14} />
                  </span>
                )}
                <span className="fl-pick__text">
                  <span className="fl-pick__label">{it.label}</span>
                  {it.description && <span className="fl-pick__desc">{it.description}</span>}
                </span>
                {it.badge && <span className="fl-pick__badge">{it.badge}</span>}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** A button that opens a PickList. */
export function PickButton({ items, onPick, children, className, width = 340, placeholder, title, align }: { items: PickItem[]; onPick: (id: string) => void; children: ReactNode; className?: string; width?: number; placeholder?: string; title?: string; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={ref} type="button" className={className} aria-haspopup="listbox" aria-expanded={open} title={title} onClick={() => setOpen((o) => !o)}>
        {children}
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={width} align={align}>
        <PickList
          items={items}
          placeholder={placeholder}
          onPick={(id) => {
            setOpen(false);
            onPick(id);
          }}
        />
      </Popover>
    </>
  );
}

/* ----------------------------------------------------------------- select */

export interface SelectOption {
  value: string;
  label: string;
}

export function Select({ value, options, onChange, placeholder = "Choose", loading, ariaLabel, allowEmpty, emptyLabel }: { value: string; options: SelectOption[]; onChange: (v: string) => void; placeholder?: string; loading?: boolean; ariaLabel?: string; allowEmpty?: boolean; emptyLabel?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const cur = options.find((o) => o.value === value);
  const missing = value && !cur && !loading;
  const all = allowEmpty ? [{ value: "", label: emptyLabel ?? "None" }, ...options] : options;
  return (
    <>
      <button ref={ref} type="button" className={`fl-select${!cur && !value ? " is-empty" : ""}${missing ? " is-missing" : ""}`} aria-haspopup="listbox" aria-expanded={open} aria-label={ariaLabel} onClick={() => setOpen((o) => !o)}>
        <span className="fl-select__value">{loading && !cur ? "Loading…" : (cur?.label ?? (missing ? "Not found" : value === "" && allowEmpty ? (emptyLabel ?? placeholder) : placeholder))}</span>
        <Icon name="chevron-down" size={14} />
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)}>
        <div className="fl-menu" role="listbox">
          {!all.length && <p className="fl-pick__empty">{loading ? "Loading…" : "Nothing to choose yet."}</p>}
          {all.map((o) => (
            <button
              key={o.value || "∅"}
              type="button"
              role="option"
              aria-selected={o.value === value}
              className={`fl-menu__item${o.value === value ? " is-on" : ""}`}
              onClick={() => {
                onChange(o.value);
                setOpen(false);
                ref.current?.focus();
              }}
            >
              <span>{o.label}</span>
              {o.value === value && <Icon name="check" size={14} />}
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
}

/** A small menu of commands under a button. */
export function MenuButton({ items, children, className, title, align = "end" }: { items: ({ id: string; label: string; icon?: IconName; danger?: boolean; disabled?: boolean; onSelect: () => void } | "sep")[]; children: ReactNode; className?: string; title?: string; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={ref} type="button" className={className} title={title} aria-label={title} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {children}
      </button>
      <Popover anchor={ref} open={open} onClose={() => setOpen(false)} width={220} align={align}>
        <div className="fl-menu" role="menu">
          {items.map((it, i) =>
            it === "sep" ? (
              <hr key={`s${i}`} className="fl-menu__sep" />
            ) : (
              <button
                key={it.id}
                type="button"
                role="menuitem"
                disabled={it.disabled}
                className={`fl-menu__item${it.danger ? " is-danger" : ""}`}
                onClick={() => {
                  setOpen(false);
                  it.onSelect();
                }}
              >
                {it.icon && <Icon name={it.icon} size={14} />}
                <span>{it.label}</span>
              </button>
            ),
          )}
        </div>
      </Popover>
    </>
  );
}

/* ----------------------------------------------------------------- tokens */

export interface Token {
  token: string;
  label: string;
  hint?: string;
}
export interface TokenGroup {
  label: string;
  tokens: Token[];
}

const TOKEN_RE = /(\{\{\s*[\w.]+\s*\}\})/g;

/** The text with tokens wrapped in highlight spans (for the mirror behind a field). */
function Highlight({ text, names }: { text: string; names: Map<string, string> }) {
  const parts = text.split(TOKEN_RE);
  return (
    <>
      {parts.map((p, i) => {
        if (i % 2 === 0) return <span key={i}>{p}</span>;
        const key = p.replace(/[{}\s]/g, "");
        return (
          <mark key={i} className={`fl-tok${names.has(key) || /^(trigger\.(json|query)|step\.\w+\.json)\./.test(key) ? "" : " is-unknown"}`}>
            {p}
          </mark>
        );
      })}
      {/* keeps a trailing newline's height in textareas */}
      {"​"}
    </>
  );
}

/** A text field (or textarea) whose {{tokens}} are highlighted, with a button to insert one. */
export function TokenField({ value, onChange, groups, multiline, placeholder, ariaLabel, invalid }: { value: string; onChange: (v: string) => void; groups: TokenGroup[]; multiline?: boolean; placeholder?: string; ariaLabel?: string; invalid?: boolean }) {
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const mirror = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const names = useMemo(() => new Map(groups.flatMap((g) => g.tokens.map((t) => [t.token.replace(/[{}\s]/g, ""), t.label] as const))), [groups]);
  const sync = () => {
    if (field.current && mirror.current) {
      mirror.current.scrollTop = field.current.scrollTop;
      mirror.current.scrollLeft = field.current.scrollLeft;
    }
  };
  useLayoutEffect(sync, [value]);
  const insert = (token: string) => {
    const el = field.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    onChange(next);
    setOpen(false);
    requestAnimationFrame(() => {
      el?.focus();
      const at = start + token.length;
      el?.setSelectionRange(at, at);
      sync();
    });
  };
  const items: PickItem[] = groups.flatMap((g) => g.tokens.map((t) => ({ id: t.token, label: t.label, description: t.hint ?? t.token, group: g.label })));
  const Tag = multiline ? "textarea" : "input";
  return (
    <div className={`fl-tf${multiline ? " fl-tf--multi" : ""}${invalid ? " is-invalid" : ""}`}>
      <div className="fl-tf__box">
        <div ref={mirror} className="fl-tf__mirror" aria-hidden>
          <Highlight text={value} names={names} />
        </div>
        <Tag
          ref={field}
          className="fl-tf__input"
          value={value}
          placeholder={placeholder}
          aria-label={ariaLabel}
          aria-invalid={invalid || undefined}
          spellCheck={false}
          rows={multiline ? 3 : undefined}
          onChange={(e: { target: { value: string } }) => onChange(e.target.value)}
          onScroll={sync}
          onKeyUp={sync}
        />
      </div>
      {groups.some((g) => g.tokens.length) && (
        <>
          <button ref={btn} type="button" className="fl-tf__btn" title="Insert a value from an earlier step" aria-label="Insert a value" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <Icon name="code" size={13} />
          </button>
          <Popover anchor={btn} open={open} onClose={() => setOpen(false)} width={300} align="end">
            <PickList items={items} onPick={insert} placeholder="Find a value" empty="No values match." />
          </Popover>
        </>
      )}
    </div>
  );
}
