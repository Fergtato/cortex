import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { cx } from "../cx";
import { Icon, type IconName } from "./Icon";
import { Button } from "./controls";

/*
 * Floating layers: Popover (anchored), Menu (a popover of actions), Modal.
 * All portal to <body>, so no parent's overflow or transform can clip them,
 * and all close on Escape, topmost first.
 */

// ---------------------------------------------------------------- layer stack

const layers: symbol[] = [];

/** Registers an open layer; `isTop()` says whether it should react to Escape. */
function useLayer(open: boolean) {
  const id = useRef(Symbol("layer"));
  useEffect(() => {
    if (!open) return;
    const me = id.current;
    layers.push(me);
    return () => {
      const i = layers.lastIndexOf(me);
      if (i >= 0) layers.splice(i, 1);
    };
  }, [open]);
  return useCallback(() => layers[layers.length - 1] === id.current, []);
}

function useEscape(open: boolean, onClose: () => void) {
  const isTop = useLayer(open);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !isTop()) return;
      e.stopPropagation();
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, isTop]);
}

/** How many floating layers are on screen: a new one's depth. */
const layerCount = () => document.querySelectorAll(".cx-pop, .cx-dialog").length;

// ---------------------------------------------------------------- positioning

export type Placement = "bottom-start" | "bottom-end" | "bottom" | "top-start" | "top-end" | "top" | "right-start" | "left-start";

/** Where a popover points: an element, a ref to one, a rectangle, or a point (context menus). */
export type Anchor = HTMLElement | RefObject<HTMLElement | null> | DOMRect | { x: number; y: number } | null | undefined;

const MARGIN = 8;

function anchorRect(a: Anchor): DOMRect | null {
  if (!a) return null;
  if (typeof (a as HTMLElement).getBoundingClientRect === "function") return (a as HTMLElement).getBoundingClientRect();
  if ("current" in (a as RefObject<HTMLElement>)) return (a as RefObject<HTMLElement>).current?.getBoundingClientRect() ?? null;
  if ("width" in (a as DOMRect)) return a as DOMRect;
  const p = a as { x: number; y: number };
  return new DOMRect(p.x, p.y, 0, 0);
}

function anchorEl(a: Anchor): HTMLElement | null {
  if (!a) return null;
  if (typeof (a as HTMLElement).getBoundingClientRect === "function" && (a as HTMLElement).nodeType === 1) return a as HTMLElement;
  if ("current" in (a as RefObject<HTMLElement>)) return (a as RefObject<HTMLElement>).current ?? null;
  return null;
}

interface Position {
  top: number;
  left: number;
  maxHeight: number;
  side: "top" | "bottom" | "left" | "right";
  origin: string;
}

/**
 * Places a box of size w×h next to rect: tries the preferred side, flips when
 * the other side has more room, then clamps into the viewport.
 */
export function placeFloating(rect: DOMRect, w: number, h: number, placement: Placement, offset = 6): Position {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const [side, align = "center"] = placement.split("-") as [string, string?];
  if (side === "right" || side === "left") {
    const roomRight = vw - rect.right - offset - MARGIN;
    const roomLeft = rect.left - offset - MARGIN;
    const goRight = side === "right" ? roomRight >= w || roomRight >= roomLeft : !(roomLeft >= w || roomLeft >= roomRight);
    let left = goRight ? rect.right + offset : rect.left - offset - w;
    left = Math.max(MARGIN, Math.min(left, vw - MARGIN - w));
    let top = rect.top - 4;
    const maxHeight = vh - 2 * MARGIN;
    top = Math.max(MARGIN, Math.min(top, vh - MARGIN - Math.min(h, maxHeight)));
    return { top, left, maxHeight, side: goRight ? "right" : "left", origin: goRight ? "top left" : "top right" };
  }
  const below = vh - rect.bottom - offset - MARGIN;
  const above = rect.top - offset - MARGIN;
  const wantBelow = side !== "top";
  const goBelow = wantBelow ? below >= h || below >= above : !(above >= h || above >= below);
  const room = goBelow ? below : above;
  const maxHeight = Math.max(120, room);
  const shown = Math.min(h, maxHeight);
  const top = goBelow ? rect.bottom + offset : rect.top - offset - shown;
  let left = align === "start" ? rect.left : align === "end" ? rect.right - w : rect.left + rect.width / 2 - w / 2;
  left = Math.max(MARGIN, Math.min(left, vw - MARGIN - w));
  const ox = align === "end" ? "right" : align === "start" ? "left" : "center";
  return { top: Math.max(MARGIN, top), left, maxHeight, side: goBelow ? "bottom" : "top", origin: `${goBelow ? "top" : "bottom"} ${ox}` };
}

// ---------------------------------------------------------------- Popover

export interface PopoverProps {
  open: boolean;
  onClose: () => void;
  anchor: Anchor;
  placement?: Placement;
  offset?: number;
  /** Make the popover at least as wide as its anchor (selects, comboboxes). */
  matchWidth?: boolean;
  className?: string;
  style?: CSSProperties;
  role?: string;
  "aria-label"?: string;
  /** Focus the first focusable element inside on open (default true). */
  autoFocus?: boolean;
  children?: ReactNode;
}

/** A floating panel next to an anchor, portalled to <body>. Flips and clamps so it always stays on screen. */
export function Popover({
  open,
  onClose,
  anchor,
  placement = "bottom-start",
  offset = 6,
  matchWidth,
  className,
  style,
  role = "dialog",
  autoFocus = true,
  children,
  ...aria
}: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Position | null>(null);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  useEscape(open, onClose);

  const measure = useCallback(() => {
    const el = ref.current;
    const rect = anchorRect(anchorRef.current);
    if (!el || !rect) return;
    if (matchWidth) el.style.minWidth = `${rect.width}px`;
    // Measure at natural size: drop the previous max-height first.
    el.style.maxHeight = "";
    const w = el.offsetWidth;
    const h = el.scrollHeight;
    setPos(placeFloating(rect, w, h, placement, offset));
  }, [placement, offset, matchWidth]);

  useLayoutEffect(() => {
    if (!open) return setPos(null);
    measure();
  }, [open, measure]);

  // Follow the anchor through scrolls and resizes; refit when the content changes size.
  useEffect(() => {
    if (!open) return;
    let raf = 0;
    const again = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    window.addEventListener("resize", again);
    window.addEventListener("scroll", again, true);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(again) : null;
    if (ref.current) ro?.observe(ref.current);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", again);
      window.removeEventListener("scroll", again, true);
      ro?.disconnect();
    };
  }, [open, measure]);

  // Nesting depth, so a press inside a popover opened from this one doesn't close it.
  const depth = useRef(0);
  useLayoutEffect(() => {
    if (open) depth.current = layerCount();
  }, [open]);

  // Outside presses close it (a press on the anchor is left to the anchor's own toggle).
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t)) return;
      if (anchorEl(anchorRef.current)?.contains(t)) return;
      const other = (t as Element).closest?.(".cx-pop, .cx-dialog");
      if (other && Number(other.getAttribute("data-depth") ?? -1) > depth.current) return;
      close.current();
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  // Focus moves in on open and back to the anchor on close.
  useEffect(() => {
    if (!open || !pos || !autoFocus) return;
    const el = ref.current;
    if (!el || el.contains(document.activeElement)) return;
    const first = el.querySelector<HTMLElement>("[autofocus], input, textarea, select, [role=menuitem], [role=option], button, [tabindex]:not([tabindex='-1'])");
    (first ?? el).focus({ preventScroll: true });
  }, [open, pos, autoFocus]);
  useEffect(() => {
    if (!open) return;
    const back = anchorEl(anchorRef.current);
    return () => {
      if (back && document.activeElement && ref.current?.contains(document.activeElement)) back.focus({ preventScroll: true });
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div
      ref={ref}
      role={role}
      tabIndex={-1}
      data-side={pos?.side}
      data-depth={depth.current}
      className={cx("cx-pop cx-floating", !pos && "is-measuring", className)}
      style={{
        ...style,
        ...(pos ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight, ["--pop-origin" as string]: pos.origin } : null),
      }}
      {...aria}
    >
      {children}
    </div>,
    document.body,
  );
}

/** State helper for a button that toggles a popover: `const pop = usePopover(); <button ref={pop.ref} onClick={pop.toggle}>`. */
export function usePopover<T extends HTMLElement = HTMLButtonElement>() {
  const ref = useRef<T>(null);
  const [open, setOpen] = useState(false);
  return {
    ref,
    open,
    setOpen,
    toggle: () => setOpen((o) => !o),
    close: () => setOpen(false),
    /** Props for the trigger button. */
    trigger: { ref, "aria-expanded": open, "aria-haspopup": true as const, onClick: () => setOpen((o) => !o) },
  };
}

// ---------------------------------------------------------------- Menu

export interface MenuProps extends Omit<PopoverProps, "role"> {
  "aria-label"?: string;
}

function focusItem(menu: HTMLElement, dir: 1 | -1 | "first" | "last") {
  const items = [...menu.querySelectorAll<HTMLElement>("[role=menuitem]:not(:disabled), [role=menuitemcheckbox]:not(:disabled), [role=menuitemradio]:not(:disabled)")];
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = dir === "first" ? 0 : dir === "last" ? items.length - 1 : (i + dir + items.length) % items.length;
  items[next]?.focus();
}

/** A popover of actions with arrow-key navigation. Children are MenuItem / MenuSeparator / MenuTitle. */
export function Menu({ className, children, ...rest }: MenuProps) {
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const menu = e.currentTarget;
    if (e.key === "ArrowDown") (e.preventDefault(), focusItem(menu, 1));
    else if (e.key === "ArrowUp") (e.preventDefault(), focusItem(menu, -1));
    else if (e.key === "Home") (e.preventDefault(), focusItem(menu, "first"));
    else if (e.key === "End") (e.preventDefault(), focusItem(menu, "last"));
    else if (e.key === "Tab") rest.onClose();
  };
  return (
    <Popover {...rest} role="menu" className={cx("cx-menu-pop", className)}>
      <div className="cx-menu" onKeyDown={onKeyDown}>
        {children}
      </div>
    </Popover>
  );
}

export interface MenuItemProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon?: IconName;
  /** Right-aligned hint (a shortcut, a count). */
  hint?: ReactNode;
  /** Shows a tick and marks the item checked (radio-like choices). */
  checked?: boolean;
  danger?: boolean;
}

export function MenuItem({ icon, hint, checked, danger, className, children, ...rest }: MenuItemProps) {
  return (
    <button
      type="button"
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      className={cx("cx-menu__item", danger && "cx-menu__item--danger", className)}
      {...rest}
    >
      {icon && <Icon name={icon} size={15} />}
      <span className="cx-menu__label">{children}</span>
      {hint != null && <span className="cx-menu__hint">{hint}</span>}
      {checked && <Icon name="check" size={14} className="cx-menu__check" />}
    </button>
  );
}

export function MenuSeparator() {
  return <hr className="cx-menu__sep" role="separator" />;
}

export function MenuTitle({ children }: { children?: ReactNode }) {
  return <div className="cx-menu__title">{children}</div>;
}

// ---------------------------------------------------------------- Modal

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  subtitle?: ReactNode;
  /** sm 420 · md 560 · lg 760 · xl 960 */
  size?: "sm" | "md" | "lg" | "xl";
  footer?: ReactNode;
  /** Pressing the scrim closes (default true). Turn off for forms that would lose work. */
  dismissable?: boolean;
  className?: string;
  bodyClassName?: string;
  children?: ReactNode;
  /** Hide the header's close button. */
  hideClose?: boolean;
}

const FOCUSABLE = "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])";

/** Keeps Tab inside `box` and restores focus to where it was when the box goes away. */
export function useFocusTrap(open: boolean, box: RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const el = box.current;
    if (el && !el.contains(document.activeElement)) {
      const first = el.querySelector<HTMLElement>("[autofocus], [data-autofocus]") ?? el.querySelector<HTMLElement>("input, textarea, select") ?? el;
      first.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !box.current) return;
      const items = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === box.current)) (e.preventDefault(), last.focus());
      else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [open, box]);
}

/** A centred dialog over a blurred scrim (a bottom sheet on phones), portalled to <body>. */
export function Modal({ open, onClose, title, subtitle, size = "md", footer, dismissable = true, className, bodyClassName, hideClose, children }: ModalProps) {
  const box = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [depth, setDepth] = useState(0);
  useLayoutEffect(() => {
    if (open) setDepth(layerCount());
  }, [open]);
  useEscape(open, onClose);
  useFocusTrap(open, box);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div
      className="cx-dialog-scrim"
      onMouseDown={(e) => {
        if (dismissable && e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={box}
        className={cx("cx-dialog cx-modal", `cx-modal--${size}`, className)}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        data-depth={depth}
        tabIndex={-1}
      >
        {(title || !hideClose) && (
          <div className="cx-modal__head">
            <div style={{ flex: 1, minWidth: 0 }}>
              {title && (
                <h2 id={titleId} className="cx-modal__title">
                  {title}
                </h2>
              )}
              {subtitle && <p className="cx-modal__sub">{subtitle}</p>}
            </div>
            {!hideClose && <Button variant="ghost" size="sm" icon="x" aria-label="Close" onClick={onClose} />}
          </div>
        )}
        <div className={cx("cx-modal__body", bodyClassName)}>{children}</div>
        {footer && <div className="cx-modal__foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

// ---------------------------------------------------------------- states

export function Skeleton({ width, height = 14, radius, className, style }: { width?: number | string; height?: number | string; radius?: number | string; className?: string; style?: CSSProperties }) {
  return <span aria-hidden className={cx("cx-skel", className)} style={{ width, height, borderRadius: radius, ...style }} />;
}

export function Spinner({ size = 16, label = "Loading", className }: { size?: number; label?: string; className?: string }) {
  return <span role="status" aria-label={label} className={cx("cx-spinner", className)} style={{ width: size, height: size }} />;
}

export interface EmptyStateProps {
  icon?: IconName;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  compact?: boolean;
  className?: string;
}

/** What an empty screen or panel shows: an icon, one line on what goes here, and the action that fills it. */
export function EmptyState({ icon, title, children, actions, compact, className }: EmptyStateProps) {
  return (
    <div className={cx("cx-empty", compact && "cx-empty--compact", className)}>
      {icon && (
        <span className="cx-empty__icon" aria-hidden>
          <Icon name={icon} size={22} />
        </span>
      )}
      <p className="cx-empty__title">{title}</p>
      {children && <p className="cx-empty__text">{children}</p>}
      {actions && <div className="cx-empty__actions">{actions}</div>}
    </div>
  );
}
