import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { EIcon, type EIconName } from "./icons";

/*
 * Floating layers for the editor chrome. Portalled to <body> so no parent
 * can clip them, placed next to an anchor, flipped and clamped to stay on
 * screen, closed by Escape or a click outside. By default a mousedown inside
 * doesn't take focus, so the editor keeps its selection.
 */

export type Placement = "bottom-start" | "bottom-end" | "top-start" | "right-start" | "left-start";
export type Anchor = HTMLElement | DOMRect | (() => DOMRect | null);

const rectOf = (a: Anchor): DOMRect | null => (typeof a === "function" ? a() : a instanceof HTMLElement ? a.getBoundingClientRect() : a);

export interface PopoverProps {
  anchor: Anchor;
  placement?: Placement;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** Elements whose clicks don't count as "outside" (the button that opened it). */
  ignore?: (HTMLElement | null)[];
  /** Let mousedowns inside move focus (for popovers with their own inputs). */
  takeFocus?: boolean;
  gap?: number;
  role?: string;
  label?: string;
}

export function Popover({ anchor, placement = "bottom-start", onClose, children, className, ignore = [], takeFocus = false, gap = 6, role, label }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; side: string } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const ignoreRef = useRef(ignore);
  ignoreRef.current = ignore;

  const place = () => {
    const el = ref.current;
    const r = rectOf(anchor);
    if (!el || !r) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left: number;
    let top: number;
    let side = placement.split("-")[0];
    if (placement === "right-start" || placement === "left-start") {
      left = placement === "right-start" ? r.right + gap : r.left - gap - w;
      if (left + w > vw - 8) left = r.left - gap - w;
      if (left < 8) left = Math.min(r.right + gap, vw - w - 8);
      top = r.top - 4;
    } else {
      left = placement.endsWith("end") ? r.right - w : r.left;
      const below = r.bottom + gap;
      const above = r.top - gap - h;
      top = placement.startsWith("top") ? (above >= 8 ? above : below) : below + h > vh - 8 && above >= 8 ? above : below;
      side = top === above ? "top" : "bottom";
    }
    left = Math.max(8, Math.min(left, vw - w - 8));
    top = Math.max(8, Math.min(top, vh - h - 8));
    setPos((p) => (p && p.left === left && p.top === top && p.side === side ? p : { left, top, side }));
  };

  useLayoutEffect(place);

  // A popover is hidden until placed, and hidden elements can't take focus:
  // focus its first field (or [data-autofocus]) once it is visible.
  const placed = !!pos;
  useEffect(() => {
    if (!placed || !takeFocus) return;
    const el = ref.current?.querySelector<HTMLElement>("[data-autofocus], input, textarea, select");
    if (el && !ref.current?.contains(document.activeElement)) {
      el.focus();
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.select();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placed]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t)) return;
      if (ignoreRef.current.some((el) => el?.contains(t))) return;
      // Nested popovers (submenus) sit outside this one in the DOM.
      if ((t as Element).closest?.("[data-nx-popover]") && !ref.current?.contains(t)) {
        const owner = (t as Element).closest("[data-nx-popover]");
        if (owner && Number((owner as HTMLElement).dataset.depth ?? 0) > Number(ref.current?.dataset.depth ?? 0)) return;
      }
      closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeRef.current();
      }
    };
    const onMove = () => place();
    document.addEventListener("mousedown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      document.removeEventListener("mousedown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const depth = useRef(document.querySelectorAll("[data-nx-popover]").length);
  return createPortal(
    <div
      ref={ref}
      className={`nx-pop${className ? ` ${className}` : ""}`}
      data-nx-popover=""
      data-depth={depth.current}
      data-side={pos?.side}
      role={role}
      aria-label={label}
      style={{ position: "fixed", left: pos?.left ?? -9999, top: pos?.top ?? -9999, visibility: pos ? "visible" : "hidden" }}
      onMouseDown={(e) => {
        if (takeFocus) return;
        const t = e.target as HTMLElement;
        if (t.closest("input, textarea, select, [contenteditable='true']")) return;
        e.preventDefault();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ menus */

export interface MenuItem {
  key: string;
  label: string;
  icon?: EIconName;
  kbd?: string;
  danger?: boolean;
  disabled?: boolean;
  checked?: boolean;
  onSelect?: () => void;
  submenu?: MenuItem[];
  /** A swatch or other leading visual instead of an icon. */
  lead?: ReactNode;
}

export type MenuEntry = MenuItem | { key: string; separator: true } | { key: string; heading: string };

const isItem = (e: MenuEntry): e is MenuItem => !("separator" in e) && !("heading" in e);

/**
 * A keyboard-driven menu (↑ ↓ Enter, → into a submenu, ← back out). The
 * editor keeps focus, so keys are read on window while it's open.
 */
export function Menu({ entries, onClose, keyboard = true, className }: { entries: MenuEntry[]; onClose: () => void; keyboard?: boolean; className?: string }) {
  const items = entries.filter(isItem);
  const [active, setActive] = useState(-1);
  const [sub, setSub] = useState<{ key: string; el: HTMLElement } | null>(null);
  const rowRefs = useRef(new Map<string, HTMLElement>());
  const state = useRef({ active, items, sub });
  state.current = { active, items, sub };

  const choose = (it: MenuItem, el?: HTMLElement | null) => {
    if (it.disabled) return;
    if (it.submenu) {
      const row = el ?? rowRefs.current.get(it.key);
      if (row) setSub({ key: it.key, el: row });
      return;
    }
    it.onSelect?.();
    onClose();
  };

  useEffect(() => {
    if (!keyboard) return;
    const onKey = (e: KeyboardEvent) => {
      const { active: a, items: its, sub: s } = state.current;
      if (s) return; // the submenu has the keys
      const n = its.length;
      if (!n) return;
      const step = (d: number) => {
        let i = a;
        for (let k = 0; k < n; k++) {
          i = (i + d + n) % n;
          if (!its[i].disabled) break;
        }
        setActive(i);
      };
      if (e.key === "ArrowDown") step(1);
      else if (e.key === "ArrowUp") step(-1);
      else if ((e.key === "Enter" || e.key === " ") && a >= 0) choose(its[a]);
      else if (e.key === "ArrowRight" && a >= 0 && its[a].submenu) choose(its[a]);
      else if (e.key === "ArrowLeft" || e.key === "Tab") onClose();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyboard]);

  const subItem = sub ? items.find((i) => i.key === sub.key) : undefined;
  return (
    <div className={`nx-mlist${className ? ` ${className}` : ""}`} role="menu">
      {entries.map((e) => {
        if ("separator" in e) return <div key={e.key} className="nx-mlist__sep" role="separator" />;
        if ("heading" in e) return <div key={e.key} className="nx-mlist__head">{e.heading}</div>;
        const idx = items.indexOf(e);
        return (
          <button
            key={e.key}
            ref={(el) => {
              if (el) rowRefs.current.set(e.key, el);
            }}
            type="button"
            role={e.checked !== undefined ? "menuitemcheckbox" : "menuitem"}
            aria-checked={e.checked}
            aria-haspopup={e.submenu ? "menu" : undefined}
            aria-expanded={e.submenu ? sub?.key === e.key : undefined}
            disabled={e.disabled}
            className={`nx-mlist__item${idx === active ? " is-active" : ""}${e.danger ? " is-danger" : ""}`}
            onMouseEnter={(ev) => {
              setActive(idx);
              if (e.submenu) setSub({ key: e.key, el: ev.currentTarget });
              else if (sub) setSub(null);
            }}
            onClick={(ev) => choose(e, ev.currentTarget)}
          >
            <span className="nx-mlist__lead">{e.lead ?? (e.icon ? <EIcon name={e.icon} size={16} /> : null)}</span>
            <span className="nx-mlist__label">{e.label}</span>
            {e.kbd && <kbd className="nx-mlist__kbd">{e.kbd}</kbd>}
            {e.checked && <EIcon name="check" size={14} className="nx-mlist__check" />}
            {e.submenu && <EIcon name="chevron-right" size={14} className="nx-mlist__chev" />}
          </button>
        );
      })}
      {sub && subItem?.submenu && (
        <Popover anchor={sub.el} placement="right-start" gap={4} onClose={() => setSub(null)} ignore={[sub.el]}>
          <Menu entries={subItem.submenu} onClose={() => (setSub(null), onClose())} />
        </Popover>
      )}
    </div>
  );
}

/** Platform-aware shortcut label: "Ctrl+B" or "⌘B". */
export const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export function kbd(spec: string): string {
  // spec like "Mod+Shift+B"
  if (IS_MAC) return spec.replace(/Mod\+?/g, "⌘").replace(/Shift\+?/g, "⇧").replace(/Alt\+?/g, "⌥").replace(/\+/g, "");
  return spec.replace(/Mod/g, "Ctrl");
}
