import { memo, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { storedSrc } from "@cortex/core";
import { Icon } from "@cortex/ui";
import { KIND_LABELS, type Bookmark, type Category } from "../shared/types";
import { ago, CatIcon, Favicon, KIND_ICON, KindBadge } from "./components";

/* The library's two layouts: a masonry of image-first cards and a compact list. */

export const DRAG_TYPE = "application/x-cortex-bookmarks";

const VIDEO_KINDS = new Set(["video", "tiktok", "reel"]);
const clampRatio = (r: number | null) => Math.max(0.56, Math.min(2.2, r && Number.isFinite(r) ? r : 4 / 3));

export interface CardProps {
  item: Bookmark;
  selected: boolean;
  selecting: boolean;
  showDesc: boolean;
  /** Details sit on the picture and show on hover, instead of below it. */
  overlay?: boolean;
  index: number;
  onOpen: (item: Bookmark, e: MouseEvent) => void;
  onSelect: (item: Bookmark, e: MouseEvent) => void;
  onFavourite: (item: Bookmark) => void;
  dragIds: (item: Bookmark) => string[];
}

function onDragStart(e: DragEvent, ids: string[], item: Bookmark) {
  e.dataTransfer.effectAllowed = "copyLink";
  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
  if (item.url) {
    e.dataTransfer.setData("text/uri-list", item.url);
    e.dataTransfer.setData("text/plain", item.url);
  }
}

function CopyMark({ item }: { item: Bookmark }) {
  const c = item.copy;
  if (!c) return null;
  if (c.status === "done") return <span className="bm-copymark is-done" title="Saved locally" aria-label="Saved locally"><Icon name="download" size={12} /></span>;
  if (c.status === "failed") return <span className="bm-copymark is-failed" title={c.error ?? "Copy failed"} aria-label="Copy failed"><Icon name="x" size={12} /></span>;
  return <span className="bm-copymark is-busy" title="Saving a copy" aria-label="Saving a copy"><Icon name="download" size={12} /></span>;
}

export const Card = memo(function Card({ item, selected, selecting, showDesc, overlay, index, onOpen, onSelect, onFavourite, dragIds }: CardProps) {
  const [broken, setBroken] = useState(false);
  const img = !broken ? storedSrc(item.image) : undefined;
  const isVideo = VIDEO_KINDS.has(item.kind);
  const text = item.description || item.note;
  return (
    <article
      className={`bm-card${selected ? " is-selected" : ""}${selecting ? " is-selecting" : ""}${img ? (overlay ? " bm-card--overlay" : "") : " bm-card--text"}`}
      style={{ animationDelay: `${Math.min(index, 14) * 22}ms` }}
      draggable
      onDragStart={(e) => onDragStart(e, dragIds(item), item)}
    >
      <button type="button" className="bm-card__hit" aria-label={item.title || item.url} onClick={(e) => (selecting || e.metaKey || e.ctrlKey || e.shiftKey ? onSelect(item, e) : onOpen(item, e))} />
      {img ? (
        <div className="bm-card__media" style={{ aspectRatio: String(clampRatio(item.imageRatio)) }}>
          <img src={img} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
          {isVideo && (
            <span className="bm-card__play" aria-hidden>
              <Icon name="play" size={16} />
            </span>
          )}
          <KindBadge kind={item.kind} className="bm-card__kind" />
          {item.gallery.length > 0 && (
            <span className="bm-card__count" title={`${item.gallery.length + 1} pictures`}>
              <Icon name="copy" size={12} />
              {item.gallery.length + 1}
            </span>
          )}
        </div>
      ) : (
        <div className="bm-card__textmedia">
          <span className="bm-card__textkind">
            <Icon name={KIND_ICON[item.kind]} size={12} />
            {KIND_LABELS[item.kind].one}
          </span>
          {text ? <p className="bm-card__quote">{text}</p> : <p className="bm-card__host">{item.host || "Saved"}</p>}
        </div>
      )}
      <div className="bm-card__body">
        <h3 className="bm-card__title">{item.title || item.url || "Untitled"}</h3>
        {showDesc && img && item.description && <p className="bm-card__desc">{item.description}</p>}
        {item.tags.length > 0 && (
          <div className="bm-card__tags">
            {item.tags.slice(0, 3).map((t) => (
              <span key={t}>#{t}</span>
            ))}
            {item.tags.length > 3 && <span>+{item.tags.length - 3}</span>}
          </div>
        )}
        <div className="bm-card__meta">
          <Favicon src={item.favicon} host={item.host} />
          <span className="bm-card__site">{item.site || item.host || "Upload"}</span>
          <CopyMark item={item} />
          <span className="bm-card__date">{ago(item.createdAt)}</span>
        </div>
      </div>
      <button type="button" className={`bm-card__check${selected ? " is-on" : ""}`} aria-pressed={selected} aria-label={selected ? "Deselect" : "Select"} onClick={(e) => onSelect(item, e)}>
        <Icon name="check" size={12} strokeWidth={2.5} />
      </button>
      <div className="bm-card__tools">
        <button type="button" className={`bm-card__tool${item.favourite ? " is-fav" : ""}`} aria-pressed={item.favourite} aria-label={item.favourite ? "Remove from favourites" : "Add to favourites"} title={item.favourite ? "Favourite" : "Add to favourites"} onClick={() => onFavourite(item)}>
          <Icon name="heart" size={14} />
        </button>
        {item.url && (
          <a className="bm-card__tool" href={item.url} target="_blank" rel="noopener noreferrer" aria-label="Open link" title="Open link" onClick={(e) => e.stopPropagation()}>
            <Icon name="arrow-up-right" size={14} />
          </a>
        )}
      </div>
    </article>
  );
});

/** Shortest-column masonry: cards keep reading order left to right, and heights come from the stored picture shape, so nothing jumps as pictures load. */
export function Masonry({ items, size, overlay, render }: { items: Bookmark[]; size: "s" | "m" | "l"; overlay?: boolean; render: (item: Bookmark, index: number) => ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const gap = width < 640 ? 10 : 16;
  const min = { s: 170, m: 230, l: 320 }[size] * (width < 640 ? 0.72 : 1);
  const cols = width ? Math.max(width < 300 ? 1 : 2, Math.floor((width + gap) / (min + gap))) : 0;
  const columns = useMemo(() => {
    if (!cols) return [];
    const colW = (width - gap * (cols - 1)) / cols;
    const heights = new Array(cols).fill(0);
    const out: { item: Bookmark; index: number }[][] = Array.from({ length: cols }, () => []);
    items.forEach((item, index) => {
      // overlay cards are just the picture; text-only cards always keep their footer
      const h = item.image && overlay ? colW / clampRatio(item.imageRatio) : (item.image ? colW / clampRatio(item.imageRatio) : 150) + 64 + (item.tags.length ? 18 : 0);
      let c = 0;
      for (let i = 1; i < cols; i++) if (heights[i] < heights[c] - 1) c = i;
      heights[c] += h + gap;
      out[c].push({ item, index });
    });
    return out;
  }, [items, cols, width, gap, overlay]);
  return (
    <div ref={ref} className="bm-masonry" style={{ gap }}>
      {columns.map((col, i) => (
        <div key={i} className="bm-masonry__col" style={{ gap }}>
          {col.map(({ item, index }) => render(item, index))}
        </div>
      ))}
    </div>
  );
}

export const Row = memo(function Row({ item, selected, selecting, onOpen, onSelect, onFavourite, dragIds, categories }: Omit<CardProps, "showDesc" | "index"> & { categories: Map<string, Category> }) {
  const img = storedSrc(item.image);
  const cats = item.categoryIds.map((id) => categories.get(id)).filter((c): c is Category => !!c);
  return (
    <div className={`bm-row${selected ? " is-selected" : ""}${selecting ? " is-selecting" : ""}`} draggable onDragStart={(e) => onDragStart(e, dragIds(item), item)}>
      <button type="button" className="bm-row__hit" aria-label={item.title || item.url} onClick={(e) => (selecting || e.metaKey || e.ctrlKey || e.shiftKey ? onSelect(item, e) : onOpen(item, e))} />
      <button type="button" className={`bm-card__check bm-row__check${selected ? " is-on" : ""}`} aria-pressed={selected} aria-label={selected ? "Deselect" : "Select"} onClick={(e) => onSelect(item, e)}>
        <Icon name="check" size={12} strokeWidth={2.5} />
      </button>
      <span className="bm-row__thumb">{img ? <img src={img} alt="" loading="lazy" /> : <Icon name={KIND_ICON[item.kind]} size={16} />}</span>
      <span className="bm-row__main">
        <span className="bm-row__title">{item.title || item.url || "Untitled"}</span>
        <span className="bm-row__sub">
          <Favicon src={item.favicon} host={item.host} size={12} />
          <span className="bm-row__site">{item.site || item.host || "Upload"}</span>
          {item.description && <span className="bm-row__desc">{item.description}</span>}
        </span>
      </span>
      <span className="bm-row__cols">
        {cats.slice(0, 2).map((c) => (
          <span key={c.id} className="bm-chip bm-chip--col bm-chip--static">
            <CatIcon cat={c} size={12} />
            {c.name}
          </span>
        ))}
        {item.tags.slice(0, 2).map((t) => (
          <span key={t} className="bm-row__tag">#{t}</span>
        ))}
      </span>
      <span className="bm-row__kind">
        <Icon name={KIND_ICON[item.kind]} size={12} />
        {KIND_LABELS[item.kind].one}
      </span>
      {item.copy ? <CopyMark item={item} /> : <span className="bm-copymark" aria-hidden />}
      <span className="bm-row__date">{ago(item.createdAt)}</span>
      <span className="bm-row__tools">
        <button type="button" className={`bm-card__tool${item.favourite ? " is-fav" : ""}`} aria-pressed={item.favourite} aria-label={item.favourite ? "Remove from favourites" : "Add to favourites"} onClick={() => onFavourite(item)}>
          <Icon name="heart" size={14} />
        </button>
      </span>
    </div>
  );
});

/**
 * Draws a long library a page at a time: the first `step` items, then more
 * as the end comes into view. Starts again when `scope` (the filters) changes.
 */
export function useProgressive<T>(items: T[], scope: string, step = 150): { shown: T[]; more: boolean; sentinel: (el: HTMLElement | null) => void } {
  const [limit, setLimit] = useState(step);
  const [seen, setSeen] = useState(scope);
  if (seen !== scope) {
    setSeen(scope);
    setLimit(step);
  }
  const io = useRef<IntersectionObserver | null>(null);
  const more = items.length > limit;
  const sentinel = useMemo(
    () => (el: HTMLElement | null) => {
      io.current?.disconnect();
      if (!el) return;
      io.current = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) setLimit((l) => l + step);
      }, { rootMargin: "1200px 0px" });
      io.current.observe(el);
    },
    [step],
  );
  return { shown: more ? items.slice(0, limit) : items, more, sentinel };
}
