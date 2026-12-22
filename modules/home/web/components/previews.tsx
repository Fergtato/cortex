import { Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { WidgetChromeProvider, WidgetSkeleton, type DashboardHandle, type WidgetDef, type WidgetInstance, type WidgetPreviewKind } from "@cortex/core";

/*
 * Gallery previews. "live" widgets render themselves at their default size
 * (scaled into the card, mounted only once the card scrolls into view);
 * the rest show a quiet illustration of their kind.
 */

const CELL_W = 88;
const CELL_H = 76;
const GAP = 8;

const noop = () => undefined;
const PREVIEW_DASH: DashboardHandle = { id: "preview", columns: 12, rows: 8, widgets: [], patchWidget: noop, setWidgets: noop };

function useVisible<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return { ref, seen };
}

function useBoxSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, ...size };
}

export function WidgetPreview({ def }: { def: WidgetDef }) {
  const kind = def.preview ?? "grid";
  return <div className="wg-preview">{kind === "live" ? <LivePreview def={def} /> : <Illustration kind={kind} />}</div>;
}

function LivePreview({ def }: { def: WidgetDef }) {
  const { ref, seen } = useVisible<HTMLDivElement>();
  const box = useBoxSize<HTMLDivElement>();
  const w = Math.min(def.defaultSize.w, 6);
  const h = Math.min(def.defaultSize.h, 4);
  const width = w * CELL_W + (w - 1) * GAP;
  const height = h * CELL_H + (h - 1) * GAP;
  const scale = box.w && box.h ? Math.min(1, (box.w - 24) / width, (box.h - 24) / height) : 0;
  const widget: WidgetInstance = useMemo(() => ({ id: `preview-${def.type}`, type: def.type, x: 0, y: 0, w, h, config: def.defaultConfig }), [def, w, h]);
  const chrome = useMemo(() => ({ frame: {}, width, height, preview: true }), [width, height]);
  const C = def.Component;
  return (
    <div
      ref={(el) => {
        (ref as { current: HTMLDivElement | null }).current = el;
        (box.ref as { current: HTMLDivElement | null }).current = el;
      }}
      className="wg-preview__live"
    >
      {seen && scale > 0 && (
        <div className="wg-preview__frame dash-widget dash-widget--panel" style={{ width, height, transform: `translate(-50%, -50%) scale(${scale})` } as CSSProperties} {...{ inert: "" }} aria-hidden>
          <div className="dash-widget-body">
            <WidgetChromeProvider value={chrome}>
              <Suspense fallback={<WidgetSkeleton />}>
                <C widget={widget} dash={PREVIEW_DASH} editing={false} preview />
              </Suspense>
            </WidgetChromeProvider>
          </div>
        </div>
      )}
    </div>
  );
}

/** Small abstract drawings in theme tokens, one per kind of widget. */
export function Illustration({ kind }: { kind: WidgetPreviewKind | "grid" }) {
  const bars = [0.42, 0.66, 0.5, 0.82, 0.58, 0.9];
  return (
    <div className={`wg-ill wg-ill--${kind}`} aria-hidden>
      {kind === "stat" && (
        <>
          <span className="wg-ill__label" />
          <span className="wg-ill__figure" />
          <span className="wg-ill__line wg-ill__line--short" />
        </>
      )}
      {kind === "list" &&
        [0, 1, 2, 3].map((i) => (
          <span key={i} className="wg-ill__row">
            <span className="wg-ill__dot" />
            <span className="wg-ill__line" style={{ width: `${[70, 52, 64, 40][i]}%` }} />
          </span>
        ))}
      {kind === "chart" && (
        <span className="wg-ill__bars">
          {bars.map((b, i) => (
            <span key={i} className={i === bars.length - 1 ? "is-hi" : undefined} style={{ height: `${b * 100}%` }} />
          ))}
        </span>
      )}
      {kind === "posters" && (
        <span className="wg-ill__posters">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} />
          ))}
        </span>
      )}
      {kind === "calendar" && (
        <span className="wg-ill__cal">
          {Array.from({ length: 21 }, (_, i) => (
            <span key={i} className={i === 9 ? "is-hi" : [3, 12, 16].includes(i) ? "is-on" : undefined} />
          ))}
        </span>
      )}
      {kind === "text" && (
        <>
          <span className="wg-ill__line" style={{ width: "86%" }} />
          <span className="wg-ill__line" style={{ width: "72%" }} />
          <span className="wg-ill__line" style={{ width: "80%" }} />
          <span className="wg-ill__line wg-ill__line--short" />
        </>
      )}
      {kind === "media" && <span className="wg-ill__media" />}
      {kind === "progress" &&
        [0.7, 0.45, 0.85].map((v, i) => (
          <span key={i} className="wg-ill__meter">
            <span style={{ width: `${v * 100}%` }} />
          </span>
        ))}
      {kind === "clock" && <span className="wg-ill__figure wg-ill__figure--wide" />}
      {kind === "grid" && (
        <span className="wg-ill__tiles">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span key={i} />
          ))}
        </span>
      )}
    </div>
  );
}
