import { useMemo, useState } from "react";
import { useRouter, type ModuleViewProps } from "@cortex/core";
import { Button, EmptyState, Icon, Sidebar } from "@cortex/ui";
import "./outfits.css";
import { CATEGORIES, COLOURS, SEASONS, type CategoryId, type ColourId, type Item, type Outfit, type Season } from "../shared/types";
import { ArchivePage, LaundryPage, StatsPage, WishlistPage } from "./admin";
import { BASE, ItemTile, OutfitTile, Swatch } from "./components";
import { dayPhrase, today, useCloset } from "./data";
import { Frame } from "./frame";
import { ItemEditor, ItemPage } from "./item";
import { OutfitEditor, OutfitPage } from "./outfit";
import { PlanPage, TripPage, TripsPage } from "./plan";

export { Frame, useWearNow } from "./frame";

/* ------------------------------------------------------------ shell */

export function OutfitsSidebar({ subpath }: ModuleViewProps) {
  const { navigate, search } = useRouter();
  const closet = useCloset();
  const owned = closet.items.filter((i) => i.status === "owned");
  const tag = subpath.startsWith("/outfits") ? new URLSearchParams(search).get("tag") : null;
  const active =
    tag ? `/outfits?tag=${tag}`
    : subpath.startsWith("/i/") ? "/"
    : subpath.startsWith("/o/") || subpath.startsWith("/outfits") ? "/outfits"
    : subpath.startsWith("/t/") ? "/trips"
    : subpath || "/";
  const upcomingTrips = closet.trips.filter((t) => t.end >= today()).length;
  const planned = closet.plans.filter((p) => p.date >= today()).length;
  return (
    <Sidebar
      title="Outfits"
      sections={[
        {
          items: [
            { id: "/", label: "Wardrobe", icon: "shirt", count: owned.length || undefined },
            { id: "/outfits", label: "Outfits", icon: "star", count: closet.outfits.length || undefined },
            { id: "/favourites", label: "Favourites", icon: "heart" },
            { id: "/plan", label: "Plan", icon: "calendar", count: planned || undefined },
            { id: "/trips", label: "Trips", icon: "map", count: upcomingTrips || undefined },
          ],
        },
        {
          label: "Wardrobe care",
          items: [
            { id: "/laundry", label: "In the wash", icon: "repeat", count: owned.filter((i) => i.laundry !== "clean").length || undefined },
            { id: "/wishlist", label: "Wishlist", icon: "basket", count: closet.items.filter((i) => i.status === "wishlist").length || undefined },
            { id: "/archive", label: "Archive", icon: "archive" },
            { id: "/stats", label: "Stats", icon: "pulse" },
          ],
        },
        ...(closet.tags.length
          ? [{ label: "Tags", items: closet.tags.slice(0, 16).map(([t, n]) => ({ id: `/outfits?tag=${t}`, label: t, icon: "tag" as const, count: n })) }]
          : []),
      ]}
      active={active}
      onSelect={(id) => navigate(id === "/" ? BASE : `${BASE}${id}`)}
    />
  );
}

export function OutfitsPage({ subpath }: ModuleViewProps) {
  const parts = subpath.split("/").filter(Boolean);
  if (parts[0] === "i" && parts[1]) return <ItemPage key={parts[1]} id={parts[1]} />;
  if (parts[0] === "o" && parts[1]) return parts[2] === "edit" ? <OutfitEditor key={`e${parts[1]}`} id={parts[1]} /> : <OutfitPage key={parts[1]} id={parts[1]} />;
  if (parts[0] === "outfits" && parts[1] === "new") return <OutfitEditor key="new" id={null} />;
  if (parts[0] === "outfits") return <OutfitsList />;
  if (parts[0] === "favourites") return <Favourites />;
  if (parts[0] === "plan") return <PlanPage />;
  if (parts[0] === "trips") return <TripsPage />;
  if (parts[0] === "t" && parts[1]) return <TripPage key={parts[1]} id={parts[1]} />;
  if (parts[0] === "laundry") return <LaundryPage />;
  if (parts[0] === "wishlist") return <WishlistPage />;
  if (parts[0] === "archive") return <ArchivePage />;
  if (parts[0] === "stats") return <StatsPage />;
  return <WardrobePage />;
}

/* ------------------------------------------------------------ wardrobe */

const SORTS = [
  { id: "recent", label: "Recently added" },
  { id: "name", label: "Name" },
  { id: "most", label: "Most worn" },
  { id: "least", label: "Least worn" },
  { id: "idle", label: "Longest since worn" },
  { id: "price", label: "Price" },
] as const;

function useQueryState() {
  const { search, path, navigate } = useRouter();
  const params = new URLSearchParams(search);
  const set = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(search);
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const s = next.toString();
    navigate(`${path}${s ? `?${s}` : ""}`, { replace: true });
  };
  return { params, set };
}

export function WardrobePage() {
  const closet = useCloset();
  const { navigate } = useRouter();
  const { params, set } = useQueryState();
  const [adding, setAdding] = useState(false);
  const q = (params.get("q") ?? "").trim().toLowerCase();
  const cat = (params.get("cat") ?? "") as CategoryId | "";
  const colour = (params.get("colour") ?? "") as ColourId | "";
  const season = (params.get("season") ?? "") as Season | "";
  const sort = params.get("sort") ?? "recent";
  const owned = useMemo(() => closet.items.filter((i) => i.status === "owned"), [closet.items]);

  const shown = useMemo(() => {
    const st = closet.stats.items;
    const list = owned.filter(
      (i) =>
        (!cat || i.category === cat) &&
        (!colour || i.colours.includes(colour)) &&
        (!season || i.seasons.includes(season) || !i.seasons.length) &&
        (!q || `${i.name} ${i.brand} ${i.kind} ${i.tags.join(" ")} ${i.materials}`.toLowerCase().includes(q)),
    );
    const worn = (i: Item) => st.get(i.id)?.count ?? 0;
    const last = (i: Item) => st.get(i.id)?.last ?? "";
    const by: Record<string, (a: Item, b: Item) => number> = {
      recent: (a, b) => b.createdAt.localeCompare(a.createdAt),
      name: (a, b) => a.name.localeCompare(b.name),
      most: (a, b) => worn(b) - worn(a) || a.name.localeCompare(b.name),
      least: (a, b) => worn(a) - worn(b) || a.name.localeCompare(b.name),
      idle: (a, b) => last(a).localeCompare(last(b)) || a.name.localeCompare(b.name),
      price: (a, b) => (b.price ?? -1) - (a.price ?? -1),
    };
    return [...list].sort(by[sort] ?? by.recent);
  }, [owned, cat, colour, season, q, sort, closet.stats.items]);

  const cats = CATEGORIES.filter((c) => owned.some((i) => i.category === c.id));
  const colours = COLOURS.filter((c) => owned.some((i) => i.colours.includes(c.id)));
  const filtered = !!(q || cat || colour || season);
  const away = owned.filter((i) => i.laundry !== "clean").length;

  return (
    <Frame
      crumbs={["Outfits", "Wardrobe"]}
      actions={
        <Button size="sm" variant="secondary" icon="plus" onClick={() => setAdding(true)}>
          Add item
        </Button>
      }
    >
      {closet.loaded && owned.length === 0 ? (
        <EmptyState
          icon="shirt"
          title="Your wardrobe is empty"
          actions={
            <Button icon="plus" variant="primary" onClick={() => setAdding(true)}>
              Add your first item
            </Button>
          }
        >
          Add the clothes you own with a photo, then put outfits together from them.
        </EmptyState>
      ) : (
        <>
          <div className="of-filters">
            <div className="of-filters__row">
              <label className="of-search">
                <Icon name="search" size={14} />
                <input type="search" value={params.get("q") ?? ""} onChange={(e) => set({ q: e.target.value })} placeholder="Search name, brand, tag" aria-label="Search your wardrobe" />
              </label>
              <select className="cx-select of-sort" value={season} onChange={(e) => set({ season: e.target.value })} aria-label="Season">
                <option value="">Any season</option>
                {SEASONS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
              <select className="cx-select of-sort" value={sort} onChange={(e) => set({ sort: e.target.value === "recent" ? null : e.target.value })} aria-label="Sort">
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="of-chips of-chips--scroll" role="group" aria-label="Category">
              <button type="button" className="of-chip" aria-pressed={!cat} onClick={() => set({ cat: null })}>
                All
              </button>
              {cats.map((c) => (
                <button key={c.id} type="button" className="of-chip" aria-pressed={cat === c.id} onClick={() => set({ cat: cat === c.id ? null : c.id })}>
                  {c.label}
                </button>
              ))}
            </div>
            {colours.length > 1 && (
              <div className="of-colourfilter" role="group" aria-label="Colour">
                {colours.map((c) => (
                  <button key={c.id} type="button" className="of-colour" aria-pressed={colour === c.id} title={c.label} aria-label={c.label} onClick={() => set({ colour: colour === c.id ? null : c.id })}>
                    <Swatch id={c.id} size={16} />
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="of-summary">
            {filtered ? `${shown.length} of ${owned.length} pieces` : `${owned.length} ${owned.length === 1 ? "piece" : "pieces"}`}
            {away > 0 && (
              <>
                {" · "}
                <button type="button" className="of-inline" onClick={() => navigate(`${BASE}/laundry`)}>
                  {away} in the wash
                </button>
              </>
            )}
            {filtered && (
              <>
                {" · "}
                <button type="button" className="of-inline" onClick={() => set({ q: null, cat: null, colour: null, season: null })}>
                  Clear filters
                </button>
              </>
            )}
          </p>
          {shown.length ? (
            <ul className="of-grid">
              {shown.map((i) => (
                <ItemTile key={i.id} item={i} stats={closet.stats.items.get(i.id)} onOpen={() => navigate(`${BASE}/i/${i.id}`)} note={sort === "idle" ? idleNote(closet.stats.items.get(i.id)?.last) : undefined} />
              ))}
            </ul>
          ) : (
            <EmptyState icon="search" title="Nothing matches" compact>
              Try another word or filter.
            </EmptyState>
          )}
        </>
      )}
      {adding && <ItemEditor open onClose={() => setAdding(false)} initial={cat ? { category: cat } : undefined} onSaved={(i) => navigate(`${BASE}/i/${i.id}`)} />}
    </Frame>
  );
}

const idleNote = (last: string | null | undefined) => (last ? `Last worn ${dayPhrase(last)}` : "Never worn");

/* ------------------------------------------------------------ outfits */

const OUTFIT_SORTS = [
  { id: "recent", label: "Recently made" },
  { id: "name", label: "Name" },
  { id: "most", label: "Most worn" },
  { id: "idle", label: "Longest since worn" },
] as const;

export function OutfitsList() {
  const closet = useCloset();
  const { navigate } = useRouter();
  const { params, set } = useQueryState();
  const tag = params.get("tag") ?? "";
  const q = (params.get("q") ?? "").trim().toLowerCase();
  const sort = params.get("sort") ?? "recent";
  const shown = useMemo(() => {
    const st = closet.stats.outfits;
    const list = closet.outfits.filter((o) => (!tag || o.tags.includes(tag)) && (!q || `${o.name} ${o.tags.join(" ")} ${o.notes}`.toLowerCase().includes(q)));
    const by: Record<string, (a: Outfit, b: Outfit) => number> = {
      recent: (a, b) => b.createdAt.localeCompare(a.createdAt),
      name: (a, b) => a.name.localeCompare(b.name),
      most: (a, b) => (st.get(b.id)?.count ?? 0) - (st.get(a.id)?.count ?? 0) || a.name.localeCompare(b.name),
      idle: (a, b) => (st.get(a.id)?.last ?? "").localeCompare(st.get(b.id)?.last ?? "") || a.name.localeCompare(b.name),
    };
    return [...list].sort(by[sort] ?? by.recent);
  }, [closet.outfits, closet.stats.outfits, tag, q, sort]);

  return (
    <Frame
      crumbs={tag ? ["Outfits", { label: "Outfits", to: `${BASE}/outfits` }, tag] : ["Outfits", "Outfits"]}
      actions={
        <Button size="sm" variant="secondary" icon="plus" onClick={() => navigate(`${BASE}/outfits/new`)}>
          New outfit
        </Button>
      }
    >
      {closet.loaded && closet.outfits.length === 0 ? (
        <EmptyState
          icon="star"
          title="No outfits yet"
          actions={
            <Button icon="plus" variant="primary" onClick={() => navigate(`${BASE}/outfits/new`)}>
              Make an outfit
            </Button>
          }
        >
          Pick pieces from your wardrobe, add a photo of you wearing them if you like, and tag it: smart, casual, date.
        </EmptyState>
      ) : (
        <>
          <div className="of-filters">
            <div className="of-filters__row">
              <label className="of-search">
                <Icon name="search" size={14} />
                <input type="search" value={params.get("q") ?? ""} onChange={(e) => set({ q: e.target.value })} placeholder="Search outfits" aria-label="Search outfits" />
              </label>
              <select className="cx-select of-sort" value={sort} onChange={(e) => set({ sort: e.target.value === "recent" ? null : e.target.value })} aria-label="Sort">
                {OUTFIT_SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            {closet.tags.length > 0 && (
              <div className="of-chips of-chips--scroll" role="group" aria-label="Tag">
                <button type="button" className="of-chip" aria-pressed={!tag} onClick={() => set({ tag: null })}>
                  All
                </button>
                {closet.tags.map(([t, n]) => (
                  <button key={t} type="button" className="of-chip" aria-pressed={tag === t} onClick={() => set({ tag: tag === t ? null : t })}>
                    {t} <span className="of-chip__n">{n}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {shown.length ? (
            <ul className="of-grid of-grid--outfits">
              {shown.map((o) => (
                <OutfitTile key={o.id} outfit={o} items={closet.itemById} stats={closet.stats.outfits.get(o.id)} onOpen={() => navigate(`${BASE}/o/${o.id}`)} note={sort === "idle" ? idleNote(closet.stats.outfits.get(o.id)?.last) : undefined} />
              ))}
            </ul>
          ) : (
            <EmptyState icon="search" title="Nothing matches" compact>
              Try another word or tag.
            </EmptyState>
          )}
        </>
      )}
    </Frame>
  );
}

function Favourites() {
  const closet = useCloset();
  const { navigate } = useRouter();
  const outfits = closet.outfits.filter((o) => o.favourite);
  const items = closet.items.filter((i) => i.favourite && i.status !== "archived");
  return (
    <Frame crumbs={["Outfits", "Favourites"]}>
      {closet.loaded && !outfits.length && !items.length ? (
        <EmptyState icon="heart" title="No favourites yet">
          Press the heart on an outfit or a piece you love.
        </EmptyState>
      ) : (
        <>
          {outfits.length > 0 && (
            <section className="of-section">
              <h2 className="cx-label of-section__head">
                Outfits <span className="of-count">{outfits.length}</span>
              </h2>
              <ul className="of-grid of-grid--outfits">
                {outfits.map((o) => (
                  <OutfitTile key={o.id} outfit={o} items={closet.itemById} stats={closet.stats.outfits.get(o.id)} onOpen={() => navigate(`${BASE}/o/${o.id}`)} />
                ))}
              </ul>
            </section>
          )}
          {items.length > 0 && (
            <section className="of-section">
              <h2 className="cx-label of-section__head">
                Pieces <span className="of-count">{items.length}</span>
              </h2>
              <ul className="of-grid">
                {items.map((i) => (
                  <ItemTile key={i.id} item={i} stats={closet.stats.items.get(i.id)} onOpen={() => navigate(`${BASE}/i/${i.id}`)} />
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Frame>
  );
}
