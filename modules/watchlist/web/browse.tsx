import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@cortex/core";
import { Input, Segmented } from "hexium";
import { MOVIE_TO_TV, type Genre, type MediaType } from "../shared/types";
import { BASE, MediaGrid } from "./components";
import { discoverPath, listPath, searchPath, useDebounced, useGenres, useInfinite, type DiscoverFilters } from "./data";
import { GridSizePref } from "./shelf";
import { Frame } from "./views";

const CATEGORIES: Record<MediaType, { value: string; label: string }[]> = {
  movie: [
    { value: "popular", label: "Popular" },
    { value: "trending", label: "Trending" },
    { value: "top_rated", label: "Top rated" },
    { value: "now_playing", label: "In cinemas" },
    { value: "upcoming", label: "Upcoming" },
  ],
  tv: [
    { value: "popular", label: "Popular" },
    { value: "trending", label: "Trending" },
    { value: "top_rated", label: "Top rated" },
    { value: "on_the_air", label: "On the air" },
    { value: "airing_today", label: "Airing today" },
  ],
};

/** TV genres "All" offers besides the movie ones (the rest have a movie equivalent). */
const TV_ONLY = [10762, 10763, 10764, 10766, 10767];

function GenreChips({ type, value, onChange, exclude = [] }: { type: MediaType | "all"; value: string; onChange: (g: string) => void; exclude?: number[] }) {
  const movie = useGenres("movie").data;
  const tv = useGenres("tv").data;
  const list: Genre[] = type === "movie" ? (movie ?? []) : type === "tv" ? (tv ?? []) : [...(movie ?? []), ...(tv ?? []).filter((g) => TV_ONLY.includes(g.id))];
  const genres = list.filter((g) => !exclude.includes(g.id));
  return (
    <div className="wl-chips" role="group" aria-label="Genre">
      <button type="button" className="wl-chip" aria-pressed={!value} onClick={() => onChange("")}>
        All
      </button>
      {genres.map((g) => (
        <button key={g.id} type="button" className="wl-chip" aria-pressed={value === String(g.id)} onClick={() => onChange(value === String(g.id) ? "" : String(g.id))}>
          {g.name}
        </button>
      ))}
    </div>
  );
}

/** Flattens infinite pages for a grid. */
export function useGridData(key: unknown[], path: (page: number) => string, enabled = true) {
  const q = useInfinite(key, path, enabled);
  const items = useMemo(() => q.data?.pages.flatMap((p) => p.results) ?? [], [q.data]);
  return { items, hasMore: !!q.hasNextPage, loadMore: () => !q.isFetchingNextPage && q.fetchNextPage(), loading: q.isPending || q.isFetchingNextPage, error: q.error };
}

/** Category and genre live in the query string so "See all" links and bookmarks land on the right list. */
export function useQueryParam(name: string, fallback: string): [string, (v: string) => void] {
  const { path, search, navigate } = useRouter();
  const value = new URLSearchParams(search).get(name) ?? fallback;
  const set = (v: string) => {
    const p = new URLSearchParams(search);
    if (v === fallback) p.delete(name);
    else p.set(name, v);
    navigate(`${path}${p.toString() ? `?${p}` : ""}`, { replace: true });
  };
  return [value, set];
}

export function BrowsePage({ type }: { type: MediaType }) {
  const [category, setCategory] = useQueryParam("category", "popular");
  const [genre, setGenre] = useQueryParam("genre", "");
  // A genre switches to Discover (TMDB's category lists can't filter by genre).
  const grid = useGridData(genre ? ["discover", type, genre, category] : ["list", type, category, "all"], genre ? discoverPath(type, { genre, sort: category === "top_rated" ? "rating" : "popular" }) : listPath(type, category));
  return (
    <Frame crumbs={["Watchlist", type === "movie" ? "Movies" : "TV shows"]} feed>
      <section className="wl-section">
        <div className="wl-shelfbar">
          <Segmented size="sm" fold="always" aria-label="Category" options={CATEGORIES[type]} value={category} onChange={setCategory} />
          <span className="wl-shelfbar__end">
            <GridSizePref />
          </span>
        </div>
        {/* Animation is left out here: anime has its own page. */}
        <GenreChips type={type} value={genre} onChange={setGenre} exclude={[16]} />
        <MediaGrid {...grid} empty="Nothing found." />
      </section>
    </Frame>
  );
}

export function AnimePage() {
  const [kindRaw, setKind] = useQueryParam("kind", "tv");
  const kind = kindRaw as MediaType;
  const [tab, setTab] = useQueryParam("list", "popular");
  const [genre, setGenre] = useQueryParam("genre", "");
  const f: DiscoverFilters = { anime: true, genre, sort: tab === "top" ? "rating" : tab === "new" ? "newest" : "popular", airing: tab === "airing" && kind === "tv" };
  const grid = useGridData(["anime", kind, tab, genre], discoverPath(kind, f));
  return (
    <Frame crumbs={["Watchlist", "Anime"]} feed>
      <section className="wl-section">
      <div className="wl-shelfbar">
        <Segmented
          size="sm"
          fold="always" aria-label="Anime type"
          options={[
            { value: "tv", label: "Series" },
            { value: "movie", label: "Movies" },
          ]}
          value={kind}
          onChange={(v) => setKind(v as MediaType)}
        />
        <Segmented
          size="sm"
          fold="always" aria-label="Anime list"
          options={[
            { value: "popular", label: "Popular" },
            ...(kind === "tv" ? [{ value: "airing", label: "Airing now" }] : []),
            { value: "top", label: "Top rated" },
            { value: "new", label: "New" },
          ]}
          value={tab === "airing" && kind === "movie" ? "popular" : tab}
          onChange={setTab}
        />
        <span className="wl-shelfbar__end">
          <GridSizePref />
        </span>
      </div>
      <GenreChips type={kind} value={genre} onChange={setGenre} exclude={[16]} />
      <MediaGrid {...grid} empty="No anime found." />
      </section>
    </Frame>
  );
}

/* ---------------------------------------------------------------- search */

const SORTS = [
  { value: "popular", label: "Popular" },
  { value: "rating", label: "Top rated" },
  { value: "newest", label: "Newest" },
];

export function SearchPage() {
  const { search, navigate } = useRouter();
  const params = new URLSearchParams(search);
  // Filters live only in the URL (so genre links and bookmarks just work); the title box is local so typing stays smooth.
  const type = params.get("type") ?? "all";
  const genre = params.get("genre") ?? "";
  const yr = params.get("year") ?? "";
  const minRating = params.get("rating") ?? "";
  const sort = params.get("sort") ?? "popular";
  const [q, setQ] = useState(params.get("q") ?? "");
  const dq = useDebounced(q.trim());
  const latest = useRef(search);
  latest.current = search;

  const write = (change: (p: URLSearchParams) => void) => {
    const p = new URLSearchParams(latest.current);
    change(p);
    navigate(`${BASE}/search${p.toString() ? `?${p}` : ""}`, { replace: true });
  };
  const set = (key: string, value: string, fallback = "") => write((p) => (value && value !== fallback ? p.set(key, value) : p.delete(key)));
  const setType = (t: string) =>
    write((p) => {
      if (t === "all") p.delete("type");
      else p.set("type", t);
      // Genre ids differ between movies and TV, except the shared ones.
      const g = Number(p.get("genre"));
      if (g && MOVIE_TO_TV[g] !== String(g) && t !== "all") p.delete("genre");
    });

  // The topbar search box (or a link) changed ?q=: pick that up.
  useEffect(() => {
    const p = new URLSearchParams(search).get("q") ?? "";
    if (p !== dq) setQ(p);
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps
  // The typed title goes into the URL once typing settles.
  useEffect(() => {
    if ((new URLSearchParams(latest.current).get("q") ?? "") !== dq) set("q", dq);
  }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps

  // Text search uses TMDB search; no text = browse by filters (Discover), movies and TV together for "All".
  const kind = type === "movie" || type === "tv" ? type : "all";
  const grid = useGridData(
    dq ? ["search", dq, type] : ["discover", kind, genre, yr, minRating, sort],
    dq ? searchPath(dq, kind === "all" ? "multi" : kind) : discoverPath(kind, { genre, year: yr, minRating, sort }),
  );
  const years = Array.from({ length: 60 }, (_, i) => String(new Date().getFullYear() + 1 - i));

  return (
    <Frame crumbs={["Watchlist", "Search"]} feed={!dq}>
      <div className="wl-search">
        <Input icon="search" placeholder="Title" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" autoFocus={!genre} />
        <Segmented
          size="sm"
          fold="always" aria-label="Type"
          options={[
            { value: "all", label: "All" },
            { value: "movie", label: "Movies" },
            { value: "tv", label: "TV" },
          ]}
          value={kind}
          onChange={setType}
        />
      </div>
      {!dq && (
        <div className="wl-filters">
          <select className="wl-select" value={yr} onChange={(e) => set("year", e.target.value)} aria-label="Year">
            <option value="">Any year</option>
            {years.map((y) => (
              <option key={y}>{y}</option>
            ))}
          </select>
          <select className="wl-select" value={minRating} onChange={(e) => set("rating", e.target.value)} aria-label="Minimum rating">
            <option value="">Any rating</option>
            {[9, 8, 7, 6, 5].map((r) => (
              <option key={r} value={r}>
                ★ {r}+
              </option>
            ))}
          </select>
          <Segmented size="sm" fold="always" aria-label="Sort" options={SORTS} value={sort} onChange={(v) => set("sort", v, "popular")} />
          <span className="wl-shelfbar__end">
            <GridSizePref />
          </span>
        </div>
      )}
      <section className="wl-section">
        {!dq && <GenreChips type={kind} value={genre} onChange={(g) => set("genre", g)} />}
        {dq && <p className="wl-muted wl-small">Filters apply when browsing without a title. Showing matches for “{dq}”.</p>}
        <MediaGrid {...grid} keepWatched={!!dq} empty={dq ? `No matches for “${dq}”.` : "Nothing matches these filters."} />
      </section>
    </Frame>
  );
}
