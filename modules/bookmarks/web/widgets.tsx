import { useEffect, useRef, useState } from "react";
import { storedSrc, strConf, useRouter, type WidgetProps } from "@cortex/core";
import { Icon } from "hexium";
import "./bookmarks.css";
import type { Bookmark } from "../shared/types";
import { CatIcon, Favicon, KIND_ICON, treeOf } from "./components";
import { BASE, useIndex } from "./data";

/* Home widgets: the newest bookmarks, or one collection, as a wall of tiles that fills its box. */

/** Columns and rows of near-square tiles that exactly fill the box. */
function useFit(active: boolean, target = 96) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ cols: 0, rows: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      if (!width || !height) return;
      const cols = Math.max(1, Math.round(width / target));
      const rows = Math.max(1, Math.round(height / (width / cols)));
      setFit((f) => (f.cols === cols && f.rows === rows ? f : { cols, rows }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [active, target]);
  return { ref, ...fit };
}

function Tiles({ items, empty }: { items: Bookmark[]; empty: string }) {
  const { navigate } = useRouter();
  const { ref, cols, rows } = useFit(items.length > 0);
  if (!items.length) return <div className="bm-w__empty">{empty}</div>;
  return (
    <div ref={ref} className="bm-w__grid" style={cols ? { gridTemplateColumns: `repeat(${cols}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` } : undefined}>
      {items.slice(0, cols * rows).map((b) => {
        const img = storedSrc(b.image);
        return (
          <button key={b.id} type="button" className="bm-w__tile" title={b.title} onClick={() => navigate(`${BASE}?open=${b.id}`)}>
            <span className="bm-w__inner">
              {img ? (
                <img src={img} alt="" loading="lazy" />
              ) : (
                <span className="bm-w__text">
                  <Favicon src={b.favicon} host={b.host} size={14} />
                  <span>{b.title || b.url}</span>
                </span>
              )}
              <span className="bm-w__cap">
                <Icon name={KIND_ICON[b.kind]} size={10} />
                <span>{b.title || b.site}</span>
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function RecentWidget(_: WidgetProps) {
  const idx = useIndex();
  const { navigate } = useRouter();
  if (!idx.loaded) return <div className="bm-w" />;
  const items = idx.items.filter((i) => i.status !== "archived" && i.status !== "inbox");
  return (
    <div className="bm-w">
      <button type="button" className="bm-w__head" onClick={() => navigate(BASE)}>
        <span className="cx-label">Recent bookmarks</span>
        <span className="bm-w__n">{items.length}</span>
      </button>
      <Tiles items={items} empty="Nothing saved yet. Paste a link in Bookmarks to start." />
    </div>
  );
}

export function CategoryWidget({ widget }: WidgetProps) {
  const idx = useIndex();
  const { navigate } = useRouter();
  const id = strConf(widget.config, "categoryId");
  if (!idx.loaded) return <div className="bm-w" />;
  const cat = idx.catById.get(id);
  if (!cat) return <div className="bm-w__empty">{idx.categories.length ? "Pick a collection in this widget's settings." : "Make a collection in Bookmarks first."}</div>;
  const fam = new Set([cat.id, ...idx.categories.filter((c) => c.parentId === cat.id).map((c) => c.id)]);
  const items = idx.items.filter((i) => i.status !== "archived" && i.categoryIds.some((c) => fam.has(c)));
  return (
    <div className="bm-w">
      <button type="button" className="bm-w__head" onClick={() => navigate(`${BASE}/c/${cat.id}`)}>
        <CatIcon cat={cat} size={12} />
        <span className="cx-label">{cat.name}</span>
        <span className="bm-w__n">{items.length}</span>
      </button>
      <Tiles items={items} empty="Nothing in this collection yet." />
    </div>
  );
}

export function CategoryConfig({ widget, dash }: WidgetProps) {
  const idx = useIndex();
  return (
    <div className="dw-config-form">
      <label className="dw-config-label">Collection</label>
      <select className="dw-config-select" value={strConf(widget.config, "categoryId")} onChange={(e) => dash.patchWidget(widget.id, { categoryId: e.target.value })}>
        <option value="">Choose…</option>
        {treeOf(idx.categories).map(({ cat, depth }) => (
          <option key={cat.id} value={cat.id}>
            {depth ? "— " : ""}
            {cat.name}
          </option>
        ))}
      </select>
    </div>
  );
}
