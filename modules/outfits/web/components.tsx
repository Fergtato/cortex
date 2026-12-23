import { useMemo, useRef, useState, type ReactNode } from "react";
import { storedSrc, storeImageFile } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import { CATEGORIES, COLOURS, LAUNDRY, SEASONS, type CategoryId, type ColourId, type Item, type Outfit, type Season, type WearStats } from "../shared/types";

export const BASE = "/outfits";

/* ------------------------------------------------------------ pictures */

/** An item's photo on a neutral ground (contained, so a whole garment shows), or its category initial. */
export function ItemPhoto({ item, className }: { item: Pick<Item, "photo" | "name" | "category">; className?: string }) {
  const src = storedSrc(item.photo);
  return (
    <span className={`of-photo${className ? ` ${className}` : ""}`}>
      {src ? <img src={src} alt="" loading="lazy" decoding="async" draggable={false} /> : <span className="of-photo__empty" aria-hidden><Icon name="shirt" size={22} /></span>}
    </span>
  );
}

/**
 * An outfit's picture: your photo if it has one, else a flat lay of its
 * items (up to four, the first one large).
 */
export function OutfitPicture({ outfit, items, className }: { outfit: Pick<Outfit, "photo" | "itemIds">; items: Map<string, Item>; className?: string }) {
  const src = storedSrc(outfit.photo);
  if (src)
    return (
      <span className={`of-pic of-pic--photo${className ? ` ${className}` : ""}`}>
        <img src={src} alt="" loading="lazy" decoding="async" draggable={false} />
      </span>
    );
  const parts = outfit.itemIds.map((id) => items.get(id)).filter((i): i is Item => !!i);
  const shown = parts.slice(0, 4);
  return (
    <span className={`of-pic of-pic--lay of-pic--n${shown.length}${className ? ` ${className}` : ""}`}>
      {shown.length === 0 && (
        <span className="of-photo__empty" aria-hidden>
          <Icon name="shirt" size={22} />
        </span>
      )}
      {shown.map((i) => (
        <ItemPhoto key={i.id} item={i} />
      ))}
      {parts.length > 4 && <span className="of-pic__more">+{parts.length - 4}</span>}
    </span>
  );
}

/* ------------------------------------------------------------ tiles */

export function Swatches({ colours, max = 4 }: { colours: ColourId[]; max?: number }) {
  if (!colours.length) return null;
  return (
    <span className="of-swatches" aria-label={colours.map((c) => COLOURS.find((x) => x.id === c)?.label).join(", ")}>
      {colours.slice(0, max).map((c) => (
        <Swatch key={c} id={c} />
      ))}
    </span>
  );
}

export function Swatch({ id, size = 10 }: { id: ColourId; size?: number }) {
  const c = COLOURS.find((x) => x.id === id);
  return <span className={`of-swatch${id === "multi" ? " of-swatch--multi" : ""}`} style={{ width: size, height: size, background: c?.hex || undefined }} />;
}

export function ItemTile({ item, stats, onOpen, selected, onToggle, note }: { item: Item; stats?: WearStats; onOpen?: () => void; selected?: boolean; onToggle?: () => void; note?: ReactNode }) {
  const laundry = item.laundry !== "clean" && item.status === "owned" ? LAUNDRY.find((l) => l.id === item.laundry)?.label : null;
  const sub = [item.brand, item.size].filter(Boolean).join(" · ");
  const picking = !!onToggle;
  return (
    <li className={`of-tile${selected ? " is-selected" : ""}${laundry ? " is-away" : ""}`}>
      <button type="button" className="of-tile__hit" onClick={picking ? onToggle : onOpen} aria-pressed={picking ? !!selected : undefined} aria-label={picking ? `${selected ? "Remove" : "Add"} ${item.name}` : item.name}>
        <ItemPhoto item={item} className="of-tile__photo" />
        <span className="of-tile__text">
          <span className="of-tile__name">{item.name}</span>
          <span className="of-tile__sub">
            {sub && <span className="of-tile__meta">{sub}</span>}
            <Swatches colours={item.colours} />
          </span>
          {note && <span className="of-tile__note">{note}</span>}
          {!note && stats && stats.count > 0 && <span className="of-tile__note">Worn {stats.count}×</span>}
        </span>
      </button>
      {picking && (
        <span className="of-tile__check" aria-hidden>
          <Icon name={selected ? "check" : "plus"} size={12} />
        </span>
      )}
      {!picking && item.favourite && (
        <span className="of-tile__fav" aria-label="Favourite">
          <Icon name="heart" size={13} />
        </span>
      )}
      {laundry && <span className="of-tile__away">{laundry}</span>}
    </li>
  );
}

export function OutfitTile({ outfit, items, stats, onOpen, note }: { outfit: Outfit; items: Map<string, Item>; stats?: WearStats; onOpen: () => void; note?: ReactNode }) {
  const away = outfit.itemIds.some((id) => {
    const i = items.get(id);
    return i && i.laundry !== "clean";
  });
  return (
    <li className="of-tile of-tile--outfit">
      <button type="button" className="of-tile__hit" onClick={onOpen} aria-label={outfit.name}>
        <OutfitPicture outfit={outfit} items={items} className="of-tile__photo" />
        <span className="of-tile__text">
          <span className="of-tile__name">{outfit.name}</span>
          <span className="of-tile__sub">
            <span className="of-tile__meta">
              {outfit.itemIds.length} {outfit.itemIds.length === 1 ? "piece" : "pieces"}
              {outfit.tags.length ? ` · ${outfit.tags.slice(0, 3).join(", ")}` : ""}
            </span>
          </span>
          {note ? <span className="of-tile__note">{note}</span> : stats && stats.count > 0 ? <span className="of-tile__note">Worn {stats.count}×</span> : null}
        </span>
      </button>
      {outfit.favourite && (
        <span className="of-tile__fav" aria-label="Favourite">
          <Icon name="heart" size={13} />
        </span>
      )}
      {away && <span className="of-tile__away">Something's in the wash</span>}
    </li>
  );
}

/* ------------------------------------------------------------ form pieces */

export function ColourPicker({ value, onChange }: { value: ColourId[]; onChange: (v: ColourId[]) => void }) {
  return (
    <div className="of-colours" role="group" aria-label="Colours">
      {COLOURS.map((c) => {
        const on = value.includes(c.id);
        return (
          <button
            key={c.id}
            type="button"
            className="of-colour"
            aria-pressed={on}
            title={c.label}
            aria-label={c.label}
            onClick={() => onChange(on ? value.filter((x) => x !== c.id) : value.length >= 6 ? value : [...value, c.id])}
          >
            <Swatch id={c.id} size={18} />
            {on && <Icon name="check" size={10} />}
          </button>
        );
      })}
    </div>
  );
}

export function Chips<T extends string>({ options, value, onChange, label }: { options: readonly { id: T; label: string }[]; value: T[]; onChange: (v: T[]) => void; label: string }) {
  return (
    <div className="of-chips" role="group" aria-label={label}>
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button key={o.id} type="button" className="of-chip" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o.id) : [...value, o.id])}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export const SeasonChips = ({ value, onChange }: { value: Season[]; onChange: (v: Season[]) => void }) => <Chips options={SEASONS} value={value} onChange={onChange} label="Seasons" />;

/** Tags as chips plus a box; Enter or comma adds. Suggestions show the ones not picked yet. */
export function TagInput({ value, onChange, suggestions = [], placeholder = "Add a tag" }: { value: string[]; onChange: (v: string[]) => void; suggestions?: string[]; placeholder?: string }) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const t = raw.trim().toLowerCase().replace(/^#/, "").slice(0, 40);
    if (t && !value.includes(t)) onChange([...value, t]);
    setText("");
  };
  const left = suggestions.filter((s) => !value.includes(s)).slice(0, 12);
  return (
    <div className="of-tags">
      <div className="of-tags__box cx-input">
        {value.map((t) => (
          <span key={t} className="of-tag">
            {t}
            <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}>
              <Icon name="x" size={10} />
            </button>
          </span>
        ))}
        <input
          value={text}
          placeholder={value.length ? "" : placeholder}
          aria-label="Add a tag"
          onChange={(e) => (e.target.value.endsWith(",") ? add(e.target.value.slice(0, -1)) : setText(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(text);
            } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => text.trim() && add(text)}
        />
      </div>
      {left.length > 0 && (
        <div className="of-tags__suggest">
          {left.map((s) => (
            <button key={s} type="button" className="of-chip of-chip--ghost" onClick={() => add(s)}>
              + {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** A photo: click to choose, or drop an image on it. Uploads straight away; returns the `cortex-file:` ref. */
export function PhotoField({ value, onChange, label = "Photo", fit = "contain", hint }: { value: string; onChange: (ref: string) => void; label?: string; fit?: "contain" | "cover"; hint?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const take = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("That isn't a picture.");
    setBusy(true);
    setError(null);
    try {
      onChange(await storeImageFile(file, { maxDim: 2000 }));
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The photo didn't upload.");
    } finally {
      setBusy(false);
    }
  };
  const src = storedSrc(value);
  return (
    <div className="of-photofield">
      <span className="cx-label">{label}</span>
      <button
        type="button"
        className={`of-photofield__drop of-photofield__drop--${fit}${over ? " is-over" : ""}${src ? " has-photo" : ""}`}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void take(e.dataTransfer.files?.[0]);
        }}
        aria-label={src ? "Change photo" : "Add a photo"}
        disabled={busy}
      >
        {src ? <img src={src} alt="" /> : <span className="of-photofield__empty"><Icon name="image" size={20} />{busy ? "Uploading…" : "Add a photo, or drop one here"}</span>}
        {busy && src && <span className="of-photofield__busy">Uploading…</span>}
      </button>
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => void take(e.target.files?.[0] ?? undefined)} />
      {src && (
        <div className="of-photofield__actions">
          <Button size="sm" variant="ghost" icon="image" onClick={() => input.current?.click()} disabled={busy}>
            Replace
          </Button>
          <Button size="sm" variant="ghost" icon="x" onClick={() => onChange("")} disabled={busy}>
            Remove
          </Button>
        </div>
      )}
      {error ? <p className="of-error" role="alert">{error}</p> : hint ? <p className="of-hint">{hint}</p> : null}
    </div>
  );
}

/* ------------------------------------------------------------ picking items */

/** The wardrobe as a pickable grid, with a search box and category chips. Wishlist and archived items stay out. */
export function ItemPicker({ items, selected, onChange }: { items: Item[]; selected: string[]; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<CategoryId | "">("");
  const owned = useMemo(() => items.filter((i) => i.status === "owned"), [items]);
  const cats = CATEGORIES.filter((c) => owned.some((i) => i.category === c.id));
  const shown = owned.filter((i) => (!cat || i.category === cat) && (!q || `${i.name} ${i.brand} ${i.kind}`.toLowerCase().includes(q.trim().toLowerCase())));
  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <div className="of-picker">
      <div className="of-picker__bar">
        <label className="of-search">
          <Icon name="search" size={14} />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your wardrobe" aria-label="Search your wardrobe" />
        </label>
        <div className="of-chips of-chips--scroll" role="group" aria-label="Category">
          <button type="button" className="of-chip" aria-pressed={!cat} onClick={() => setCat("")}>
            All
          </button>
          {cats.map((c) => (
            <button key={c.id} type="button" className="of-chip" aria-pressed={cat === c.id} onClick={() => setCat(cat === c.id ? "" : c.id)}>
              {c.label}
            </button>
          ))}
        </div>
      </div>
      {owned.length === 0 ? (
        <p className="of-hint">Add some clothes to your wardrobe first.</p>
      ) : (
        <ul className="of-grid of-grid--small">
          {shown.map((i) => (
            <ItemTile key={i.id} item={i} selected={selected.includes(i.id)} onToggle={() => toggle(i.id)} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** A heart button for the top bar. */
export function FavButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button type="button" className={`of-iconbtn${on ? " is-on" : ""}`} aria-pressed={on} title={on ? "Remove from favourites" : "Add to favourites"} aria-label="Favourite" onClick={onToggle}>
      <Icon name="heart" size={14} />
    </button>
  );
}
