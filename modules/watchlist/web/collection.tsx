import { useState } from "react";
import { Button, Meter, Segmented } from "hexium";
import type { MediaType } from "../shared/types";
import { MediaGrid, Poster, useImg, year } from "./components";
import { discoverPath, libApi, useCollection, useEntryMap, useKeyword, useLibMutation } from "./data";
import { Frame } from "./views";
import { useGridData, useQueryParam } from "./browse";
import { GridSizePref } from "./shelf";

/*
 * Browsing by connection: a film series (TMDB collection) in release order,
 * and every title sharing a keyword.
 */

export function CollectionPage({ id }: { id: number }) {
  const q = useCollection(id);
  const img = useImg();
  const entries = useEntryMap();
  const [loaded, setLoaded] = useState(false);
  const addAll = useLibMutation(async (ids: number[]) => {
    for (const i of ids) await libApi.setStatus("movie", i, "watchlist");
  });
  const c = q.data;
  if (q.isError) return <Frame crumbs={["Watchlist", "Collections"]} title="Couldn't load this collection" subtitle={String((q.error as Error).message ?? q.error)}>{null}</Frame>;
  if (!c)
    return (
      <Frame crumbs={["Watchlist", "Collections"]}>
        <div className="wl-banner is-skeleton" aria-hidden />
      </Frame>
    );
  const parts = c.parts;
  const statusOf = (pid: number) => entries.get(`movie:${pid}`)?.status;
  const watched = parts.filter((p) => statusOf(p.id) === "completed").length;
  const untracked = parts.filter((p) => !statusOf(p.id)).map((p) => p.id);
  const years = parts.map((p) => year(p.releaseDate)).filter(Boolean);
  const span = years.length ? (years[0] === years[years.length - 1] ? years[0] : `${years[0]}–${years[years.length - 1]}`) : null;
  const backdrop = img(c.backdropPath, "w1280");
  return (
    <Frame crumbs={["Watchlist", "Collections", c.name]}>
      <section className={`wl-banner${loaded ? " is-loaded" : ""}`}>
        {backdrop && <img className="wl-banner__img" src={backdrop} alt="" onLoad={() => setLoaded(true)} />}
        <span className="wl-banner__shade" />
        <div className="wl-banner__body">
          <Poster path={c.posterPath} title={c.name} size="w342" className="wl-banner__poster" eager />
          <div className="wl-banner__info">
            <span className="cx-label">Collection{span ? ` · ${span}` : ""}</span>
            <h1 className="wl-banner__title">{c.name}</h1>
            {c.overview && <p className="wl-banner__overview">{c.overview}</p>}
            <div className="wl-banner__progress">
              <Meter value={watched} max={Math.max(1, parts.length)} segments={Math.max(1, parts.length)} tone={watched && watched >= parts.length ? "positive" : "accent"} label="Watched" valueLabel={`${watched} of ${parts.length} films`} height={8} />
            </div>
            {untracked.length > 0 && (
              <div>
                <Button variant="secondary" icon="bell" disabled={addAll.isPending} onClick={() => addAll.mutate(untracked)}>
                  {addAll.isPending ? "Adding…" : untracked.length === parts.length ? "Add all to watchlist" : `Add the other ${untracked.length} to watchlist`}
                </Button>
              </div>
            )}
          </div>
        </div>
      </section>
      <section className="wl-section">
        <header className="wl-row__head">
          <h2 className="cx-label">
            Films<span className="wl-row__meta">{parts.length}</span>
          </h2>
          <GridSizePref />
        </header>
        <MediaGrid items={parts} keepWatched subtitle={(m) => `Part ${parts.indexOf(m) + 1} · ${year(m.releaseDate) || "TBA"}`} empty="TMDB lists no films in this collection yet." />
      </section>
    </Frame>
  );
}

const KEYWORD_SORTS = [
  { value: "popular", label: "Popular" },
  { value: "rating", label: "Top rated" },
  { value: "newest", label: "Newest" },
];

export function KeywordPage({ id }: { id: number }) {
  const keyword = useKeyword(id);
  const [typeRaw, setType] = useQueryParam("type", "movie");
  const [sort, setSort] = useQueryParam("sort", "popular");
  const type = (typeRaw === "tv" ? "tv" : "movie") as MediaType;
  const grid = useGridData(["keyword", id, type, sort], discoverPath(type, { keyword: String(id), sort }));
  const name = keyword.data?.name;
  return (
    <Frame crumbs={["Watchlist", "Keywords", name ?? "…"]} title={name ? <span className="wl-keyword-title">{name}</span> : undefined} subtitle={name ? `Titles TMDB tags with “${name}”.` : undefined} feed>
      <section className="wl-section">
      <div className="wl-shelfbar">
        <Segmented
          size="sm"
          fold="always" aria-label="Type"
          options={[
            { value: "movie", label: "Movies" },
            { value: "tv", label: "TV" },
          ]}
          value={type}
          onChange={setType}
        />
        <Segmented size="sm" fold="always" aria-label="Sort" options={KEYWORD_SORTS} value={sort} onChange={setSort} />
        <span className="wl-shelfbar__end">
          <GridSizePref />
        </span>
      </div>
      <MediaGrid {...grid} empty={type === "movie" ? "No films with this keyword." : "No shows with this keyword."} />
      </section>
    </Frame>
  );
}
