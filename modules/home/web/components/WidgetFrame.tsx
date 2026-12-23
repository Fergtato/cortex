import {
  Component as ReactComponent,
  Suspense,
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ErrorInfo,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { WidgetChromeProvider, WidgetEmpty, WidgetSkeleton, type DashboardHandle, type WidgetDef } from "@cortex/core";
import { Icon } from "@cortex/ui";
import type { Widget, WidgetStyle } from "../types";

export type ResizeEdges = { e: boolean; s: boolean; w?: boolean; n?: boolean };

interface Props {
  widget: Widget;
  /** Undefined when the widget's module isn't installed. */
  def: WidgetDef | undefined;
  dash: DashboardHandle;
  editing: boolean;
  selected: boolean;
  /** The dashboard's default style (the widget's own wins). */
  defaultStyle: WidgetStyle;
  /** Lifted and following the pointer: a px offset. */
  lift?: { dx: number; dy: number } | null;
  /** Live-resizing: the size it's being dragged to. */
  resizing?: boolean;
  style: CSSProperties;
  onPointerDown?: (e: ReactPointerEvent) => void;
  onResizeStart?: (e: ReactPointerEvent, edges: ResizeEdges) => void;
  onSettings?: () => void;
  onDuplicate?: () => void;
  onRemove?: () => void;
  onKeyDown?: (e: ReactKeyboardEvent) => void;
}

/** A widget that throws shows a quiet error instead of taking the dashboard down. */
class WidgetBoundary extends ReactComponent<{ children: ReactNode; resetKey: string }, { error: Error | null; key: string }> {
  state = { error: null as Error | null, key: this.props.resetKey };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  static getDerivedStateFromProps(props: { resetKey: string }, state: { key: string }) {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[cortex] widget failed:", error, info.componentStack);
  }
  render() {
    return this.state.error ? <WidgetEmpty icon="bolt" title="This widget hit a problem" hint="Check its settings, or remove it and add it again." /> : this.props.children;
  }
}

/** Measures the body so widgets can lay themselves out for the space they have. */
function useBodySize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      const width = Math.round(el.clientWidth);
      const height = Math.round(el.clientHeight);
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    };
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...size };
}

/**
 * Chrome around every widget. View mode: just the panel (style and accent
 * from the widget's frame settings). Edit mode: the content is frozen; the
 * whole widget drags, a small toolbar offers settings, duplicate and remove,
 * and handles resize it. Layout changes glide (FLIP) instead of jumping.
 */
export const WidgetFrame = memo(function WidgetFrame({ widget, def, dash, editing, selected, defaultStyle, lift, resizing, style, onPointerDown, onResizeStart, onSettings, onDuplicate, onRemove, onKeyDown }: Props) {
  const Component = def?.Component;
  const frame = widget.frame ?? {};
  const look: WidgetStyle = frame.style ?? defaultStyle;
  const body = useBodySize();
  const outer = useRef<HTMLDivElement>(null);
  const label = frame.title?.trim() || def?.label || widget.type;

  // FLIP: when the widget's cell moves, start it where it was drawn last and glide.
  const lastRect = useRef<DOMRect | null>(null);
  const lastKey = useRef(`${widget.x}:${widget.y}`);
  useLayoutEffect(() => {
    const el = outer.current;
    if (!el) return;
    const key = `${widget.x}:${widget.y}`;
    const prev = lastRect.current;
    if (!lift && prev && key !== lastKey.current) {
      el.style.transition = "none";
      el.style.transform = "";
      const now = el.getBoundingClientRect();
      const dx = prev.left - now.left;
      const dy = prev.top - now.top;
      if (Math.abs(dx) + Math.abs(dy) > 1) {
        el.style.transform = `translate(${dx}px, ${dy}px)`;
        void el.offsetWidth;
        el.style.transition = "";
        el.style.transform = "";
      } else {
        el.style.transition = "";
      }
    }
    lastKey.current = key;
    lastRect.current = el.getBoundingClientRect();
  });

  const chrome = useMemo(() => ({ frame, width: body.width, height: body.height, preview: false }), [frame, body.width, body.height]);
  const accent = frame.accent ? `var(--sel-${frame.accent})` : undefined;

  return (
    <div
      ref={outer}
      className={[
        "dash-widget",
        `dash-widget--${look}`,
        editing && "editing",
        selected && "selected",
        lift && "lifted",
        resizing && "resizing",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{
        ...style,
        ...(accent ? { "--wg-accent": accent } : null),
        ...(lift ? { transform: `translate(${lift.dx}px, ${lift.dy}px)` } : null),
      } as CSSProperties}
      data-widget={widget.id}
      tabIndex={editing ? 0 : undefined}
      role={editing ? "group" : undefined}
      aria-label={editing ? `${label} widget` : undefined}
      aria-roledescription={editing ? "Draggable widget" : undefined}
      onPointerDown={editing ? onPointerDown : undefined}
      onKeyDown={editing ? onKeyDown : undefined}
    >
      <div ref={body.ref} className="dash-widget-body" {...(editing ? { inert: "" } : null)}>
        {Component ? (
          <WidgetChromeProvider value={chrome}>
            <WidgetBoundary resetKey={widget.type}>
              <Suspense fallback={<WidgetSkeleton />}>
                <Component widget={widget} dash={dash} editing={editing} />
              </Suspense>
            </WidgetBoundary>
          </WidgetChromeProvider>
        ) : (
          <WidgetEmpty icon="grid" title="Unavailable" hint={`The app behind this widget is off or not installed (${widget.type}).`} />
        )}
      </div>
      {editing && (
        <>
          <div className="dash-widget-tools" onPointerDown={(e) => e.stopPropagation()}>
            <span className="dash-widget-tools__label">{label}</span>
            <button type="button" className="dash-tool" title="Settings" aria-label="Widget settings" onClick={onSettings}>
              <Icon name="sliders" size={14} />
            </button>
            <button type="button" className="dash-tool" title="Duplicate" aria-label="Duplicate widget" onClick={onDuplicate}>
              <Icon name="copy" size={14} />
            </button>
            <button type="button" className="dash-tool dash-tool--danger" title="Remove" aria-label="Remove widget" onClick={onRemove}>
              <Icon name="trash" size={14} />
            </button>
          </div>
          <div className="dash-rs dash-rs-e" onPointerDown={(e) => onResizeStart?.(e, { e: true, s: false })} />
          <div className="dash-rs dash-rs-s" onPointerDown={(e) => onResizeStart?.(e, { e: false, s: true })} />
          <div className="dash-rs dash-rs-se" onPointerDown={(e) => onResizeStart?.(e, { e: true, s: true })} aria-hidden />
        </>
      )}
    </div>
  );
});
