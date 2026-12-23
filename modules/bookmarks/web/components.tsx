import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { storedSrc } from "@cortex/core";
import { LazyIcon } from "@cortex/icons/lazy";
import { SELECT_COLORS, type SelectColor } from "@cortex/icons/colors";
import { dateLocale, Icon, type IconName } from "@cortex/ui";
import { KIND_LABELS, normTag, type Category, type Kind } from "../shared/types";

/* Small pieces shared by the Bookmarks views: kind icons, popovers, menus, the tag and collection pickers. */

export const KIND_ICON: Record<Kind, IconName> = { website: "link", article: "note", video: "play", image: "image", pin: "pin", tiktok: "music", reel: "film", post: "sticky", product: "basket" };

export function KindBadge({ kind, className }: { kind: Kind; className?: string }) {
  return (
    <span className={`bm-kind${className ? ` ${className}` : ""}`}>
      <Icon name={KIND_ICON[kind]} size={12} />
      {KIND_LABELS[kind].one}
    </span>
  );
}

const isColor = (c: string): c is SelectColor => (SELECT_COLORS as readonly string[]).includes(c);
export const colorVar = (c: string) => (isColor(c) ? `var(--sel-${c})` : "var(--ink-300)");

/** A collection's icon in its colour, or a dot. */
export function CatIcon({ cat, size = 14 }: { cat: Pick<Category, "icon" | "color">; size?: number }) {
  if (cat.icon) {
    return (
      <span className="bm-caticon" style={{ color: colorVar(cat.color), width: size, height: size }}>
        <LazyIcon name={cat.icon} size={size} />
      </span>
    );
  }
  return (
    <span className="bm-caticon" style={{ width: size, height: size }}>
      <span className="bm-catdot" style={{ background: colorVar(cat.color) }} />
    </span>
  );
}

export function Favicon({ src, host, size = 14 }: { src: string | null; host: string; size?: number }) {
  const [failed, setFailed] = useState(false);
  const url = storedSrc(src);
  if (url && !failed) return <img className="bm-favicon" src={url} alt="" width={size} height={size} loading="lazy" onError={() => setFailed(true)} />;
  return (
    <span className="bm-favicon bm-favicon--blank" style={{ width: size, height: size, fontSize: Math.round(size * 0.62) }} aria-hidden>
      {(host || "·").replace(/^www\./, "").charAt(0).toUpperCase()}
    </span>
  );
}

/** "3m", "5h", "2d", then a date. */
export function ago(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const s = (Date.now() - t) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  const d = new Date(t);
  return d.toLocaleDateString(dateLocale(), d.getFullYear() === new Date().getFullYear() ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
}

export function longDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  return Number.isNaN(t) ? "" : new Date(t).toLocaleDateString(dateLocale(), { day: "numeric", month: "long", year: "numeric" });
}

export function bytes(n: number | null | undefined): string {
  if (!n) return "";
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

/* ------------------------------------------------------------ popover */

/**
 * A floating layer next to `anchor`, portalled to <body> so nothing clips
 * it. Flips above when there's no room below and stays on screen.
 */
export function Popover({ anchor, onClose, children, align = "start", className, width }: { anchor: HTMLElement | null; onClose: () => void; children: ReactNode; align?: "start" | "end"; className?: string; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      if (!el || !anchor) return;
      const a = anchor.getBoundingClientRect();
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let top = a.bottom + 6;
      if (top + h > vh - 8 && a.top - h - 6 > 8) top = a.top - h - 6;
      top = Math.max(8, Math.min(top, vh - h - 8));
      let left = align === "end" ? a.right - w : a.left;
      left = Math.max(8, Math.min(left, vw - w - 8));
      setPos({ top, left });
    };
    place();
    const ro = new ResizeObserver(place);
    if (ref.current) ro.observe(ref.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, align]);
  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("mousedown", down, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", down, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div ref={ref} className={`bm-pop${className ? ` ${className}` : ""}`} style={{ ...pos, width }} role="dialog" onMouseDown={(e) => e.stopPropagation()}>
      {children}
    </div>,
    document.body,
  );
}

export interface MenuItem {
  label: string;
  icon?: IconName;
  danger?: boolean;
  hint?: string;
  onSelect: () => void;
}

/** A button that opens a menu of actions. */
export function MenuButton({ items, label = "More", icon = "more", align = "end", className, size = "sm" }: { items: (MenuItem | null | false | "" | undefined)[]; label?: string; icon?: IconName; align?: "start" | "end"; className?: string; size?: "sm" | "md" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const list = items.filter((i): i is MenuItem => !!i);
  return (
    <>
      <button
        ref={ref}
        type="button"
        className={`cx-btn cx-btn--ghost cx-btn--${size} cx-btn--icon${className ? ` ${className}` : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
      >
        <Icon name={icon} size={size === "sm" ? 14 : 16} />
      </button>
      {open && (
        <Popover anchor={ref.current} onClose={() => setOpen(false)} align={align} className="bm-menu">
          <div role="menu">
            {list.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className={`bm-menu__item${it.danger ? " is-danger" : ""}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  it.onSelect();
                }}
              >
                {it.icon && <Icon name={it.icon} size={14} />}
                <span>{it.label}</span>
                {it.hint && <span className="bm-menu__hint">{it.hint}</span>}
              </button>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

/* ---------------------------------------------------------- tag input */

/** Chips plus a text box: Enter, comma or Tab adds; Backspace on an empty box removes the last; existing tags are suggested. */
export function TagInput({ value, onChange, known, placeholder = "Add a tag", autoFocus }: { value: string[]; onChange: (tags: string[]) => void; known: string[]; placeholder?: string; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const [hi, setHi] = useState(0);
  const [focus, setFocus] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const q = normTag(text);
  const suggestions = useMemo(() => (focus ? known.filter((t) => !value.includes(t) && (!q || t.includes(q))).slice(0, 8) : []), [known, value, q, focus]);
  const add = (raw: string) => {
    const parts = raw.split(",").map(normTag).filter(Boolean);
    if (parts.length) onChange([...new Set([...value, ...parts])]);
    setText("");
    setHi(0);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === "Enter" || e.key === "," || (e.key === "Tab" && text)) && (text.trim() || (e.key === "Enter" && suggestions[hi] && text))) {
      e.preventDefault();
      add(q && suggestions[hi] && suggestions[hi].startsWith(q) && e.key !== "," ? suggestions[hi] : text);
    } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
    else if (e.key === "ArrowDown" && suggestions.length) {
      e.preventDefault();
      setHi((h) => (h + 1) % suggestions.length);
    } else if (e.key === "ArrowUp" && suggestions.length) {
      e.preventDefault();
      setHi((h) => (h - 1 + suggestions.length) % suggestions.length);
    }
  };
  return (
    <div className="bm-tags-input" ref={wrap} onClick={() => wrap.current?.querySelector("input")?.focus()}>
      {value.map((t) => (
        <span key={t} className="bm-chip">
          #{t}
          <button type="button" aria-label={`Remove ${t}`} onClick={(e) => {
            e.stopPropagation();
            onChange(value.filter((x) => x !== t));
          }}>
            <Icon name="x" size={10} />
          </button>
        </span>
      ))}
      <input
        value={text}
        autoFocus={autoFocus}
        placeholder={value.length ? "" : placeholder}
        aria-label="Add a tag"
        onChange={(e) => {
          if (e.target.value.endsWith(",")) add(e.target.value);
          else setText(e.target.value);
          setHi(0);
        }}
        onKeyDown={onKey}
        onFocus={() => setFocus(true)}
        onBlur={() => {
          setFocus(false);
          if (text.trim()) add(text);
        }}
      />
      {suggestions.length > 0 && (
        <Popover anchor={wrap.current} onClose={() => setFocus(false)} className="bm-menu bm-suggest">
          {suggestions.map((t, i) => (
            <button key={t} type="button" className={`bm-menu__item${i === hi ? " is-hi" : ""}`} onMouseDown={(e) => {
              e.preventDefault();
              add(t);
            }}>
              <span>#{t}</span>
            </button>
          ))}
        </Popover>
      )}
    </div>
  );
}

/* ---------------------------------------------------- collection picker */

/** Parents with their sub-collections under them, in order. */
export function treeOf(categories: Category[]): { cat: Category; depth: number }[] {
  const sorted = [...categories].sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
  const top = sorted.filter((c) => !c.parentId || !categories.some((p) => p.id === c.parentId));
  return top.flatMap((c) => [{ cat: c, depth: 0 }, ...sorted.filter((k) => k.parentId === c.id).map((k) => ({ cat: k, depth: 1 }))]);
}

/** Check collections on and off; type a new name to make one. */
export function CollectionPicker({ categories, value, onChange, onCreate }: { categories: Category[]; value: string[]; onChange: (ids: string[]) => void; onCreate: (name: string) => Promise<Category> }) {
  const [q, setQ] = useState("");
  const rows = treeOf(categories).filter(({ cat }) => !q.trim() || cat.name.toLowerCase().includes(q.trim().toLowerCase()));
  const exact = categories.some((c) => c.name.toLowerCase() === q.trim().toLowerCase());
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  const create = async () => {
    const name = q.trim();
    if (!name) return;
    const c = await onCreate(name);
    onChange([...value, c.id]);
    setQ("");
  };
  return (
    <div className="bm-picker">
      <input
        className="bm-picker__search"
        autoFocus
        value={q}
        placeholder="Find or make a collection"
        aria-label="Find or make a collection"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (rows.length === 1 && !exact) toggle(rows[0].cat.id);
          else if (!exact && q.trim()) void create();
          else if (rows[0]) toggle(rows[0].cat.id);
        }}
      />
      <div className="bm-picker__list" role="listbox" aria-multiselectable>
        {rows.map(({ cat, depth }) => {
          const on = value.includes(cat.id);
          return (
            <button key={cat.id} type="button" role="option" aria-selected={on} className={`bm-picker__row${on ? " is-on" : ""}`} style={{ paddingLeft: 8 + depth * 18 }} onClick={() => toggle(cat.id)}>
              <CatIcon cat={cat} />
              <span className="bm-picker__name">{cat.name}</span>
              <span className="bm-picker__check" aria-hidden>
                {on && <Icon name="check" size={12} strokeWidth={2} />}
              </span>
            </button>
          );
        })}
        {!rows.length && !q.trim() && <p className="bm-picker__empty">No collections yet. Type a name to make one.</p>}
        {q.trim() && !exact && (
          <button type="button" className="bm-picker__row bm-picker__new" onClick={() => void create()}>
            <Icon name="plus" size={14} />
            <span className="bm-picker__name">New collection “{q.trim()}”</span>
          </button>
        )}
      </div>
    </div>
  );
}

/** Selected collections as chips, with a button that opens the picker. */
export function CollectionChips({ categories, value, onChange, onCreate }: { categories: Category[]; value: string[]; onChange: (ids: string[]) => void; onCreate: (name: string) => Promise<Category> }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const chosen = value.map((id) => categories.find((c) => c.id === id)).filter((c): c is Category => !!c);
  return (
    <div className="bm-colchips">
      {chosen.map((c) => (
        <span key={c.id} className="bm-chip bm-chip--col">
          <CatIcon cat={c} size={12} />
          {c.name}
          <button type="button" aria-label={`Remove from ${c.name}`} onClick={() => onChange(value.filter((x) => x !== c.id))}>
            <Icon name="x" size={10} />
          </button>
        </span>
      ))}
      <button ref={ref} type="button" className="bm-chip bm-chip--add" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="plus" size={12} />
        {chosen.length ? "Add" : "Add to a collection"}
      </button>
      {open && (
        <Popover anchor={ref.current} onClose={() => setOpen(false)} width={280}>
          <CollectionPicker categories={categories} value={value} onChange={onChange} onCreate={onCreate} />
        </Popover>
      )}
    </div>
  );
}

/** Modal frame, portalled to <body>, closed by Escape or a click outside. */
export function Modal({ label, onClose, children, className }: { label: string; onClose: () => void; children: ReactNode; className?: string }) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && !e.defaultPrevented && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);
  return createPortal(
    <div className="bm-scrim" onMouseDown={onClose}>
      <div className={`bm-modal${className ? ` ${className}` : ""}`} role="dialog" aria-modal="true" aria-label={label} onMouseDown={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
