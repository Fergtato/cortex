import { lazy, memo, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { storedSrc } from "@cortex/core";
import { LazyIcon } from "@cortex/icons/lazy";
import { Icon, type IconName } from "@cortex/ui";
import type { Item, ItemKind, ShapeKind } from "../../shared/types";
import { css, edgeOf, onColor, shapePath, smoothPath, textCss, tint, type Pt } from "./geometry";

/*
 * Item kinds. Each kind registers how it looks, its default size and which
 * field (if any) is edited as text. This registry is where other apps'
 * cards will plug in later.
 */

export interface ItemViewProps<T extends Item = Item> {
  item: T;
  selected: boolean;
  /** Inline text editing is open for this item. */
  editing: boolean;
  onText: (id: string, text: string) => void;
  onDoneEditing: () => void;
  /** Reports a measured height (auto-height text). */
  onMeasure: (id: string, h: number) => void;
}

export interface KindDef {
  label: string;
  icon: IconName;
  minW: number;
  minH: number;
  /** Resizing keeps the aspect ratio unless Shift is held. */
  keepAspect?: boolean;
  /** Height follows the content; only width resizes. */
  autoHeight?: boolean;
  /** The text field edited on double-click. */
  textField?: "text" | "title";
  View: ComponentType<ItemViewProps<any>>;
}

/* ----------------------------------------------------------- text editing */

function TextEdit({ value, onText, onDone, className, style }: { value: string; onText: (t: string) => void; onDone: () => void; className?: string; style?: React.CSSProperties }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <textarea
      ref={ref}
      className={`cv-edit ${className ?? ""}`}
      style={style}
      defaultValue={value}
      spellCheck
      onChange={(e) => onText(e.target.value)}
      onBlur={onDone}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
          e.preventDefault();
          ref.current?.blur();
        }
      }}
    />
  );
}

/* ------------------------------------------------------------------ views */

const NoteView = memo(function NoteView({ item, editing, onText, onDoneEditing }: ItemViewProps<Extract<Item, { kind: "note" }>>) {
  // The note is the colour picked (a plain "ink" note stays a soft paper).
  const plain = item.color === "ink";
  const t = textCss(item, item.size);
  const style = { ...t, color: t.color ?? (plain ? undefined : onColor(item.color)) };
  return (
    <div className="cv-note" style={plain ? { background: tint(item.color, 6), borderColor: tint(item.color, 55) } : { background: css(item.color), borderColor: edgeOf(item.color) }}>
      {editing ? <TextEdit value={item.text} onText={(t) => onText(item.id, t)} onDone={onDoneEditing} className="cv-note__text" style={style} /> : <div className="cv-note__text" style={style}>{item.text || <span className="cv-placeholder">Note</span>}</div>}
    </div>
  );
});

const TextView = memo(function TextView({ item, editing, onText, onDoneEditing, onMeasure }: ItemViewProps<Extract<Item, { kind: "text" }>>) {
  const ref = useRef<HTMLDivElement>(null);
  const hl = item.highlight && item.highlight !== "none";
  // Default ink on a highlight switches to whatever reads on it.
  const color = hl && item.color === "ink" ? onColor(item.highlight!) : css(item.color);
  const style = { ...textCss({ ...item, ink: undefined }, item.size), textAlign: item.align, color };
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && Math.abs(el.offsetHeight - item.h) > 1) onMeasure(item.id, el.offsetHeight);
  });
  return (
    <div ref={ref} className={`cv-text${hl ? " has-bg" : ""}`} style={{ ...style, background: hl ? css(item.highlight!) : undefined }}>
      {editing ? (
        <>
          {/* The hidden copy keeps the box sized while typing. */}
          <div className="cv-text__body cv-text__ghost" aria-hidden>{item.text + " "}</div>
          <TextEdit value={item.text} onText={(t) => onText(item.id, t)} onDone={onDoneEditing} className="cv-text__body cv-text__input" style={style} />
        </>
      ) : (
        <div className="cv-text__body">{item.text || <span className="cv-placeholder">Text</span>}</div>
      )}
    </div>
  );
});

const ShapeView = memo(function ShapeView({ item, editing, onText, onDoneEditing }: ItemViewProps<Extract<Item, { kind: "shape" }>>) {
  const sw = 2;
  const t = textCss(item, item.size);
  const label = { ...t, color: t.color ?? onColor(item.fill) };
  return (
    <div className="cv-shape">
      <svg className="cv-shape__svg" width={item.w} height={item.h} viewBox={`${-sw} ${-sw} ${item.w + sw * 2} ${item.h + sw * 2}`} preserveAspectRatio="none">
        <path d={shapePath(item.shape, item.w, item.h)} style={{ fill: css(item.fill), stroke: css(item.stroke) }} strokeWidth={sw} strokeDasharray={item.dash ? "8 6" : undefined} vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="cv-shape__label" style={{ ...label, padding: labelPad(item.shape), justifyContent: JUSTIFY[item.align ?? "center"] }}>
        {editing ? <TextEdit value={item.text} onText={(t) => onText(item.id, t)} onDone={onDoneEditing} className="cv-shape__input" style={label} /> : item.text}
      </div>
    </div>
  );
});

const JUSTIFY = { left: "flex-start", center: "center", right: "flex-end" } as const;

const labelPad = (s: ShapeKind) => (s === "diamond" ? "18% 22%" : s === "triangle" ? "38% 18% 6%" : s === "ellipse" ? "12% 14%" : s === "hexagon" || s === "parallelogram" ? "8px 18%" : "8px 12px");

const ImageView = memo(function ImageView({ item }: ItemViewProps<Extract<Item, { kind: "image" }>>) {
  const [failed, setFailed] = useState(false);
  const src = storedSrc(item.src);
  return (
    <div className="cv-image">
      {src && !failed ? <img src={src} alt="" draggable={false} style={{ objectFit: item.fit, objectPosition: item.focus ? `${item.focus.x}% ${item.focus.y}%` : undefined }} onError={() => setFailed(true)} /> : <span className="cv-media__empty"><Icon name="image" size={20} />Image unavailable</span>}
    </div>
  );
});

/** YouTube / Vimeo id from a page URL. */
export function videoEmbed(url: string): { kind: "youtube" | "vimeo"; id: string } | null {
  const yt = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{6,})/i);
  if (yt) return { kind: "youtube", id: yt[1] };
  const vm = url.match(/vimeo\.com\/(?:video\/)?(\d+)/i);
  return vm ? { kind: "vimeo", id: vm[1] } : null;
}

const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

/** Embeds stay inert (so they never swallow drags) until played. */
const VideoView = memo(function VideoView({ item, selected }: ItemViewProps<Extract<Item, { kind: "video" }>>) {
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    if (!selected) setPlaying(false);
  }, [selected]);
  const embed = videoEmbed(item.url);
  const file = item.url.startsWith("cortex-file:") ? storedSrc(item.url) : null;
  const label = embed ? (embed.kind === "youtube" ? "YouTube" : "Vimeo") : file ? "Video" : host(item.url);
  return (
    <div className="cv-media">
      <div className="cv-media__bar">
        <Icon name="video" size={12} />
        <span>{label}</span>
        {playing && (
          <button type="button" className="cv-media__stop" onPointerDown={(e) => e.stopPropagation()} onClick={() => setPlaying(false)}>
            Done
          </button>
        )}
      </div>
      <div className="cv-media__body">
        {playing && embed ? (
          <iframe
            src={embed.kind === "youtube" ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(embed.id)}?autoplay=1&rel=0` : `https://player.vimeo.com/video/${encodeURIComponent(embed.id)}?autoplay=1&dnt=1`}
            title={label}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        ) : playing && file ? (
          <video src={file} controls autoPlay />
        ) : (
          <>
            {embed?.kind === "youtube" && <img src={`https://i.ytimg.com/vi/${encodeURIComponent(embed.id)}/hqdefault.jpg`} alt="" draggable={false} />}
            {file && <video src={file} preload="metadata" muted />}
            <button type="button" className="cv-media__play" aria-label="Play" onPointerDown={(e) => e.stopPropagation()} onClick={() => setPlaying(true)}>
              <Icon name="play" size={20} />
            </button>
          </>
        )}
      </div>
    </div>
  );
});

const LinkView = memo(function LinkView({ item }: ItemViewProps<Extract<Item, { kind: "link" }>>) {
  const img = storedSrc(item.image);
  return (
    <div className={`cv-link${img ? " has-image" : ""}`}>
      {img && <img className="cv-link__img" src={img} alt="" draggable={false} />}
      <div className="cv-link__body">
        <span className="cv-link__title">{item.title || host(item.url)}</span>
        {item.description && <span className="cv-link__desc">{item.description}</span>}
        <span className="cv-link__host">
          <Icon name="link" size={12} />
          {host(item.url)}
          <a className="cv-link__open" href={item.url} target="_blank" rel="noreferrer noopener" onPointerDown={(e) => e.stopPropagation()} aria-label="Open link" title="Open link">
            <Icon name="arrow-up-right" size={12} />
          </a>
        </span>
      </div>
    </div>
  );
});

const MermaidLazy = lazy(() => import("./mermaid").then((m) => ({ default: m.MermaidView })));

const MermaidItemView = memo(function MermaidItemView({ item }: ItemViewProps<Extract<Item, { kind: "mermaid" }>>) {
  return (
    <div className="cv-mermaid">
      <Suspense fallback={<span className="cv-media__empty">Loading diagram…</span>}>
        <MermaidLazy code={item.code} />
      </Suspense>
    </div>
  );
});

const FrameView = memo(function FrameView({ item, editing, onText, onDoneEditing }: ItemViewProps<Extract<Item, { kind: "frame" }>>) {
  return (
    <div className="cv-frame" style={{ background: tint(item.color, 6), borderColor: tint(item.color, 45) }}>
      <div className="cv-frame__title" data-frame-title>
        {editing ? <TextEdit value={item.title} onText={(t) => onText(item.id, t.replace(/\n/g, " "))} onDone={onDoneEditing} className="cv-frame__input" /> : item.title || "Frame"}
      </div>
    </div>
  );
});

const DrawView = memo(function DrawView({ item }: ItemViewProps<Extract<Item, { kind: "draw" }>>) {
  return (
    <svg className="cv-draw" width="100%" height="100%" viewBox={`0 0 ${item.vw} ${item.vh}`} preserveAspectRatio="none">
      <path d={smoothPath(item.points)} style={{ stroke: css(item.color) }} strokeWidth={item.width} fill="none" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
});

const IconView = memo(function IconView({ item }: ItemViewProps<Extract<Item, { kind: "icon" }>>) {
  return (
    <div className="cv-icon" style={{ color: css(item.color) }}>
      <LazyIcon name={item.name} size={Math.max(8, Math.min(item.w, item.h))} strokeWidth={item.width} />
    </div>
  );
});

export const KINDS: Record<ItemKind, KindDef> = {
  icon: { label: "Icon", icon: "star", minW: 12, minH: 12, keepAspect: true, View: IconView },
  note: { label: "Note", icon: "sticky", minW: 80, minH: 60, textField: "text", View: NoteView },
  text: { label: "Text", icon: "type", minW: 40, minH: 20, autoHeight: true, textField: "text", View: TextView },
  shape: { label: "Shape", icon: "square", minW: 24, minH: 24, textField: "text", View: ShapeView },
  image: { label: "Image", icon: "image", minW: 32, minH: 32, keepAspect: true, View: ImageView },
  video: { label: "Video", icon: "video", minW: 160, minH: 110, keepAspect: true, View: VideoView },
  link: { label: "Link", icon: "link", minW: 180, minH: 72, View: LinkView },
  mermaid: { label: "Diagram", icon: "code", minW: 80, minH: 60, View: MermaidItemView },
  frame: { label: "Frame", icon: "frame", minW: 120, minH: 80, textField: "title", View: FrameView },
  draw: { label: "Drawing", icon: "pen", minW: 4, minH: 4, View: DrawView },
};

/* --------------------------------------------------------------- defaults */

type NewItem = Omit<Item, "id" | "z">;

/** A new item of a kind centred on p (or filling `box` when the person dragged one out). */
export function defaultItem(kind: "note" | "text" | "shape" | "frame" | "mermaid", p: Pt, opts: { shape?: ShapeKind; box?: { x: number; y: number; w: number; h: number } } = {}): NewItem {
  const sized = (w: number, h: number) => opts.box ?? { x: p.x - w / 2, y: p.y - h / 2, w, h };
  switch (kind) {
    case "note":
      return { kind, ...sized(200, 200), text: "", color: "sand", size: 18 } as NewItem;
    case "text":
      return { kind, ...(opts.box ? { ...opts.box, h: 30 } : { x: p.x - 4, y: p.y - 15, w: 240, h: 30 }), text: "", color: "ink", size: 20, align: "left" } as NewItem;
    case "shape": {
      const s = opts.shape ?? "rect";
      const [w, h] = s === "ellipse" || s === "diamond" || s === "triangle" ? [160, 120] : s === "cylinder" ? [120, 140] : [180, 100];
      return { kind, ...sized(w, h), shape: s, text: "", fill: "info", stroke: "info", dash: false, size: 16 } as NewItem;
    }
    case "frame":
      return { kind, ...sized(640, 420), title: "Frame", color: "muted" } as NewItem;
    case "mermaid":
      return { kind, ...sized(480, 320), code: "flowchart LR\n  A[Idea] --> B{Worth doing?}\n  B -- Yes --> C[Plan it]\n  B -- No --> D[Park it]" } as NewItem;
  }
}
