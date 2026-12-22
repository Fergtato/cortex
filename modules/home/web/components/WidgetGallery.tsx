import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { WidgetDef } from "@cortex/core";
import { Button, Icon, type IconName } from "@cortex/ui";
import { categoryOf, GENERAL, useAvailableDefs } from "../available";
import { WidgetPreview } from "./previews";

interface Props {
  onAdd: (type: string, configure: boolean) => void;
  onClose: () => void;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

function matches(d: WidgetDef, q: string): boolean {
  if (!q) return true;
  const hay = norm([d.label, d.description, categoryOf(d), ...(d.keywords ?? [])].join(" "));
  return norm(q)
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

/**
 * The widget gallery: every widget the switched-on apps offer, by app, with
 * a preview, a line about it and its size. Click a card to add it (it goes in
 * the first free spot, or the cell you clicked); the sliders button adds it
 * and opens its settings. Type to search; Enter adds the first match.
 */
export function WidgetGallery({ onAdd, onClose }: Props) {
  const defs = useAvailableDefs();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>("all");
  const search = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);

  const categories = useMemo(() => {
    const map = new Map<string, { name: string; icon: IconName; defs: WidgetDef[] }>();
    for (const d of defs) {
      const name = categoryOf(d);
      const icon: IconName = name === GENERAL ? "grid" : (d.app?.icon ?? "grid");
      if (!map.has(name)) map.set(name, { name, icon, defs: [] });
      map.get(name)!.defs.push(d);
    }
    const list = [...map.values()];
    // General first, then apps in rail order (the order their widgets arrived).
    return list.sort((a, b) => (a.name === GENERAL ? -1 : b.name === GENERAL ? 1 : 0));
  }, [defs]);

  const shown = useMemo(() => {
    const pool = cat === "all" || q ? categories : categories.filter((c) => c.name === cat);
    return pool.map((c) => ({ ...c, defs: c.defs.filter((d) => matches(d, q)) })).filter((c) => c.defs.length);
  }, [categories, cat, q]);
  const first = shown[0]?.defs[0];
  const total = shown.reduce((n, c) => n + c.defs.length, 0);

  useEffect(() => {
    search.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [cat, q]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        if (q) setQ("");
        else onClose();
      } else if (e.key === "/" && document.activeElement !== search.current) {
        e.preventDefault();
        search.current?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [q, onClose]);

  return createPortal(
    <div className="wg-gallery-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="wg-gallery" role="dialog" aria-modal="true" aria-label="Add widget">
        <header className="wg-gallery__head">
          <h2>Add widget</h2>
          <label className="wg-gallery__search">
            <Icon name="search" size={14} />
            <input
              ref={search}
              value={q}
              placeholder="Search widgets"
              aria-label="Search widgets"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && first) onAdd(first.type, e.shiftKey);
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  body.current?.querySelector<HTMLElement>(".wg-card")?.focus();
                }
              }}
            />
            {q && (
              <button type="button" className="wg-gallery__clear" aria-label="Clear search" onClick={() => (setQ(""), search.current?.focus())}>
                <Icon name="x" size={12} />
              </button>
            )}
          </label>
          <Button size="sm" variant="ghost" icon="x" aria-label="Close" onClick={onClose} />
        </header>

        <div className="wg-gallery__main">
          <nav className="wg-gallery__nav" aria-label="Categories">
            <button type="button" className="wg-gallery__cat" aria-current={cat === "all" && !q} onClick={() => (setCat("all"), setQ(""))}>
              <Icon name="sparkle" size={14} />
              <span>All widgets</span>
              <span className="wg-gallery__count">{defs.length}</span>
            </button>
            <span className="wg-gallery__navlabel">Apps</span>
            {categories.map((c) => (
              <button key={c.name} type="button" className="wg-gallery__cat" aria-current={cat === c.name && !q} onClick={() => (setCat(c.name), setQ(""))}>
                <Icon name={c.icon} size={14} />
                <span>{c.name}</span>
                <span className="wg-gallery__count">{c.defs.length}</span>
              </button>
            ))}
          </nav>

          <div className="wg-gallery__body" ref={body}>
            {q && (
              <p className="wg-gallery__result">
                {total ? `${total} ${total === 1 ? "widget" : "widgets"}` : "No widgets match"}
                {total > 0 && <span> · Enter adds the first</span>}
              </p>
            )}
            {shown.map((c) => (
              <section key={c.name} className="wg-gallery__section">
                {(cat === "all" || q) && (
                  <h3 className="wg-gallery__sectiontitle">
                    <Icon name={c.icon} size={12} />
                    {c.name}
                  </h3>
                )}
                <div className="wg-gallery__grid">
                  {c.defs.map((d) => (
                    <Card key={d.type} def={d} onAdd={onAdd} />
                  ))}
                </div>
              </section>
            ))}
            {!total && (
              <div className="wg-gallery__none">
                <Icon name="search" size={18} />
                <span>Try another word, or browse by app.</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Card({ def, onAdd }: { def: WidgetDef; onAdd: Props["onAdd"] }) {
  return (
    <div className="wg-card-wrap">
      {/* A div, not a button: live previews contain buttons of their own. The hit area overlays it. */}
      <div className="wg-card">
        <WidgetPreview def={def} />
        <span className="wg-card__text">
          <span className="wg-card__name">{def.label}</span>
          {def.description && <span className="wg-card__desc">{def.description}</span>}
        </span>
        <span className="wg-card__meta">
          <span>{categoryOf(def)}</span>
          <span className="wg-card__size">
            {def.defaultSize.w}×{def.defaultSize.h}
          </span>
        </span>
        <button type="button" className="wg-card__hit" onClick={() => onAdd(def.type, false)} title={`Add ${def.label}`} aria-label={`Add ${def.label}`} />
      </div>
      {def.ConfigForm && (
        <button type="button" className="wg-card__configure" title="Add and open its settings" aria-label={`Add ${def.label} and open its settings`} onClick={() => onAdd(def.type, true)}>
          <Icon name="sliders" size={14} />
        </button>
      )}
      <span className="wg-card__add" aria-hidden>
        <Icon name="plus" size={14} />
        Add
      </span>
    </div>
  );
}
