import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { pushLayer, revealFocused, usePhone } from "@cortex/ui";
import "./pop.css";

/*
 * One anchored popover for every Lists menu and cell picker. It is portalled
 * to <body> (inside a `lists-root` layer so the advanced-list classes and
 * variables still apply), so no scroll box or transformed ancestor can clip
 * or shift it. It opens below the anchor (or above when there's no room),
 * stays inside the viewport, follows the anchor as anything scrolls, and
 * closes on Escape, on a click outside, or when the anchor scrolls away.
 */

export type Placement = "bottom-start" | "bottom-end" | "top-start" | "top-end";

interface Props {
  /** The element the popover hangs from (or a ref to it, read after mount). */
  anchor: HTMLElement | null | { readonly current: HTMLElement | null };
  onClose: () => void;
  children: ReactNode;
  className?: string;
  placement?: Placement;
  /** At least as wide as the anchor. */
  matchWidth?: boolean;
  /** Space between anchor and popover. */
  gap?: number;
  role?: string;
  "aria-label"?: string;
  /** Put focus back on the anchor when closed with Escape (default true). */
  restoreFocus?: boolean;
}

const MARGIN = 8;
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

interface Pos {
  left: number;
  top: number;
  minWidth?: number;
  maxHeight: number;
  origin: string;
}

export function computePosition(a: DOMRect, w: number, h: number, placement: Placement, gap: number, vw: number, vh: number): Pos {
  const wantTop = placement.startsWith("top");
  const spaceBelow = vh - a.bottom - gap - MARGIN;
  const spaceAbove = a.top - gap - MARGIN;
  // Flip when the preferred side is too short and the other side is roomier.
  const top = wantTop ? !(spaceAbove < h && spaceBelow > spaceAbove) : spaceBelow < h && spaceAbove > spaceBelow;
  const room = Math.max(120, top ? spaceAbove : spaceBelow);
  const height = Math.min(h, room);
  let y = top ? a.top - gap - height : a.bottom + gap;
  y = Math.max(MARGIN, Math.min(y, vh - MARGIN - height));
  let x = placement.endsWith("end") ? a.right - w : a.left;
  x = Math.max(MARGIN, Math.min(x, vw - MARGIN - w));
  return { left: Math.round(x), top: Math.round(y), maxHeight: Math.floor(room), origin: `${placement.endsWith("end") ? "right" : "left"} ${top ? "bottom" : "top"}` };
}

export function Popover({ anchor, onClose, children, className, placement = "bottom-start", matchWidth, gap = 4, role, restoreFocus = true, ...rest }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Pos | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const anchorEl = useCallback(() => (anchor && "current" in anchor ? anchor.current : anchor), [anchor]);
  // Phones: a sheet at the bottom (pop.css), so there's nothing to place and the anchor may scroll away.
  const sheet = usePhone();
  useEffect(() => pushLayer(Symbol("lists-pop")), []);

  const place = useCallback(() => {
    const el = ref.current;
    const anchor = anchorEl();
    if (!anchor || !el) return;
    if (!anchor.isConnected) return closeRef.current();
    if (sheet) return setPos((cur) => cur ?? { left: 0, top: 0, maxHeight: 0, origin: "bottom center" });
    const a = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    // The anchor scrolled out of sight: a floating menu with nothing under it is confusing.
    if (a.bottom < 0 || a.top > vh || a.right < 0 || a.left > vw) return closeRef.current();
    // Measure without the previous max-height so content can grow back.
    const prev = el.style.maxHeight;
    el.style.maxHeight = "none";
    const w = Math.max(el.offsetWidth, matchWidth ? a.width : 0);
    const h = el.offsetHeight;
    el.style.maxHeight = prev;
    const p = computePosition(a, w, h, placement, gap, vw, vh);
    if (matchWidth) p.minWidth = Math.round(a.width);
    setPos((cur) => (cur && cur.left === p.left && cur.top === p.top && cur.maxHeight === p.maxHeight && cur.minWidth === p.minWidth ? cur : p));
  }, [anchorEl, placement, gap, matchWidth, sheet]);

  useLayoutEffect(place);

  // Menus: focus the first item on open; arrows, Home and End move between items.
  useEffect(() => {
    if (role !== "menu") return;
    const el = ref.current;
    if (el && !el.contains(document.activeElement)) el.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true });
  }, [role]);
  const onMenuKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (role !== "menu" || !["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : e.key === "ArrowDown" ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next].focus();
  };

  useEffect(() => {
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(place);
    };
    window.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(schedule) : null;
    if (ref.current) ro?.observe(ref.current);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      ro?.disconnect();
    };
  }, [place]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const anchor = anchorEl();
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      // Dialogs and shared popovers opened from inside it (confirm, a date field's calendar)
      // are outside it in the DOM, but not "away" from it.
      if ((t as Element).closest?.(".cx-dialog, .cx-dialog-scrim, .cx-pop, .cx-sheet-scrim:not(.ls-pop-scrim)")) return;
      closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector(".cx-dialog")) return;
      // Fields inside the popover that use Escape themselves (an inline rename) opt out.
      if ((e.target as Element | null)?.closest?.("[data-own-escape]")) return;
      const anchor = anchorEl();
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
      if (restoreFocus && anchor && typeof anchor.focus === "function") anchor.focus({ preventScroll: true });
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [anchorEl, restoreFocus]);

  const style: CSSProperties = sheet
    ? pos ? {} : { visibility: "hidden" }
    : pos
    ? { position: "fixed", left: pos.left, top: pos.top, right: "auto", bottom: "auto", ...(pos.minWidth ? { ["--anchor-w" as string]: `${pos.minWidth}px` } : {}), maxHeight: pos.maxHeight, transformOrigin: pos.origin }
    : { position: "fixed", left: -10000, top: 0, pointerEvents: "none" };

  return createPortal(
    // React events bubble through portals to the anchor's ancestors (rows, cells, draggable items); keep them here.
    <div className="lists-root ls-pop-layer" onClick={stop} onMouseDown={stop} onPointerDown={stop} onDoubleClick={stop} onKeyDown={stop} onDragStart={stop}>
      {sheet && <div className="cx-sheet-scrim ls-pop-scrim" />}
      <div ref={ref} className={`ls-pop${sheet ? " ls-pop--sheet" : ""}${className ? ` ${className}` : ""}`} role={role} aria-label={rest["aria-label"]} style={style} onKeyDown={onMenuKey} onFocus={sheet ? revealFocused : undefined}>
        {children}
        {sheet && role === "menu" && (
          <button type="button" role="menuitem" className="ls-menu__item ls-pop__cancel" onClick={() => closeRef.current()}>
            Cancel
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
