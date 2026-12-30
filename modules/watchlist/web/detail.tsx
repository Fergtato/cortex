import { useMemo, useRef, useState } from "react";
import { useDialog, useRouter } from "@cortex/core";
import { dateLocale, Badge, Button, Icon, Meter, Segmented } from "hexium";
import { REGIONS, STATUS_LABELS, type Episode, type MediaDetails, type MediaType, type Provider, type SeasonSummary, type TrackStatus, type Video } from "../shared/types";
import { StreamBadge } from "./availability";
import { collectionPath, genrePath, keywordPath, MediaRow, personPath, Poster, ProviderLogos, QuickAddMenu, regionalDates, useGridColumns, useImg, year } from "./components";
import { libApi, markWatched, useCollection, useDetails, useEntryMap, useEvents, useLibMutation, usePrefs, useProviders, useQueueToggle, useRegion, useReleases, useSeason } from "./data";
import { ago, fmtDate, fmtRuntime, releaseLabel, todayIso as today } from "./format";
import { TrailerModal } from "./player";
import { Frame } from "./views";
import { SeerrRequest, SeerrSeason } from "./seerr";

export function DetailPage({ type, id }: { type: MediaType; id: number }) {
  const q = useDetails(type, id);
  const d = q.data;
  const crumbs = ["Watchlist", type === "movie" ? { label: "Movies", to: "/watchlist/movies" } : { label: "TV shows", to: "/watchlist/tv" }];
  if (q.isError) return <Frame crumbs={[...crumbs, "Not found"]} title="Couldn't load this title" subtitle={String((q.error as Error)?.message ?? q.error)}>{null}</Frame>;
  if (!d)
    return (
      <Frame crumbs={crumbs}>
        <section className="wl-detail is-skeleton" aria-hidden>
          <div className="wl-detail__body">
            <span className="wl-skel wl-detail__poster wl-skel--poster" />
            <div className="wl-detail__info">
              <span className="wl-skel wl-skel--line wl-skel--short" />
              <span className="wl-skel wl-hero__skel-title" />
              <span className="wl-skel wl-skel--line" />
              <span className="wl-skel wl-skel--line" />
            </div>
          </div>
        </section>
      </Frame>
    );
  return <Detail d={d} />;
}

function Detail({ d }: { d: MediaDetails }) {
  const img = useImg();
  const dialog = useDialog();
  const { navigate } = useRouter();
  const { prefs } = usePrefs();
  const entry = useEntryMap().get(`${d.mediaType}:${d.id}`);
  const releases = useReleases(d.mediaType, d.id).data;
  const [listAnchor, setListAnchor] = useState<HTMLElement | null>(null);
  const [trailer, setTrailer] = useState<string | null>(null);
  const [heroLoaded, setHeroLoaded] = useState(false);
  const setStatus = useLibMutation((s: TrackStatus | "none") => {
    if (s === "none") return libApi.remove(d.mediaType, d.id);
    return s === "completed" ? markWatched(d) : libApi.setStatus(d.mediaType, d.id, s);
  });
  const rate = useLibMutation((r: number | null) => libApi.rate(d.mediaType, d.id, r));
  const queue = useQueueToggle(d, entry);
  const backdrop = img(d.backdropPath, "w1280");
  const regional = d.mediaType === "movie" && releases ? regionalDates(releases.theatrical, releases.digital) : null;
  const seasons = d.seasons.filter((s) => s.seasonNumber > 0).length;

  return (
    <Frame crumbs={["Watchlist", d.mediaType === "movie" ? { label: "Movies", to: "/watchlist/movies" } : { label: "TV shows", to: "/watchlist/tv" }, d.title]}>
      <section className={`wl-detail${heroLoaded ? " is-loaded" : ""}${backdrop ? "" : " no-backdrop"}`}>
        {backdrop && <img className="wl-detail__backdrop" src={backdrop} alt="" decoding="async" onLoad={() => setHeroLoaded(true)} />}
        <div className="wl-detail__shade" />
        <div className="wl-detail__body">
          <Poster path={d.posterPath} title={d.title} size="w500" className="wl-detail__poster" eager />
          <div className="wl-detail__info">
            <span className="wl-detail__kicker">
              <span className="cx-label">{d.mediaType === "movie" ? "Movie" : "TV series"}</span>
              {d.genres.map((g) => (
                <button key={g.id} type="button" className="wl-genre" title={`Browse ${g.name}`} onClick={() => navigate(genrePath(d.mediaType, g.id))}>
                  {g.name}
                </button>
              ))}
            </span>
            <h1 className="wl-detail__title">
              {d.title} {year(d.releaseDate) && <span className="wl-detail__year">{year(d.releaseDate)}</span>}
            </h1>
            {d.tagline && <p className="wl-tagline">{d.tagline}</p>}
            <div className="wl-facts">
              {d.rating > 0 && (
                <span className="wl-score" title={`${d.voteCount.toLocaleString()} votes on TMDB`}>
                  ★ {d.rating.toFixed(1)}
                </span>
              )}
              {releases?.certification && <span className="wl-cert">{releases.certification}</span>}
              {regional ? <span title="Release dates in your region">{regional}</span> : <span title="Release date">{releaseLabel(d.mediaType, d.releaseDate)}</span>}
              {d.runtime > 0 && <span>{d.mediaType === "tv" ? `${fmtRuntime(d.runtime)} per episode` : fmtRuntime(d.runtime)}</span>}
              {d.mediaType === "tv" && d.numberOfEpisodes !== null && (
                <span>
                  {seasons} season{seasons === 1 ? "" : "s"} · {d.numberOfEpisodes} episodes
                </span>
              )}
              {d.status && !(d.mediaType === "movie" && d.status === "Released") && <span>{d.status}</span>}
            </div>
            <StreamBadge mediaType={d.mediaType} id={d.id} releaseDate={d.releaseDate} />
            <p className="wl-overview">{d.overview || "No overview yet."}</p>

            <div className="wl-actions">
              <Segmented
                className="wl-status"
                fold="always" aria-label="Status"
                options={[
                  { value: "none", label: "Not tracked" },
                  { value: "watchlist", label: STATUS_LABELS.watchlist },
                  { value: "watching", label: STATUS_LABELS.watching },
                  { value: "completed", label: STATUS_LABELS.completed },
                  ...(d.mediaType === "tv" || entry?.status === "dropped" ? [{ value: "dropped", label: STATUS_LABELS.dropped }] : []),
                ]}
                value={entry?.status ?? "none"}
                onChange={async (v) => {
                  if (v === "none" && entry?.watchedCount) {
                    if (!(await dialog.confirm(`Remove "${d.title}" and its watch history?`, { confirmLabel: "Remove", danger: true }))) return;
                  }
                  setStatus.mutate(v as TrackStatus | "none");
                }}
              />
              {entry && (
                <label className="wl-rate">
                  <span className="cx-label">Your rating</span>
                  <select className="wl-select" value={entry.rating ?? ""} onChange={(e) => rate.mutate(e.target.value ? Number(e.target.value) : null)}>
                    <option value="">—</option>
                    {[10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((r) => (
                      <option key={r} value={r}>
                        {r} / 10
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <div className="wl-actions">
              {d.videos.length > 0 && (
                <Button variant="primary" icon="play" onClick={() => setTrailer(d.trailerKey ?? d.videos[0].key)}>
                  Trailer
                </Button>
              )}
              <Button variant="secondary" icon="list" aria-haspopup="menu" onClick={(e) => setListAnchor(e.currentTarget)}>
                Lists
              </Button>
              <Button variant={queue.queued ? "primary" : "secondary"} icon={queue.queued ? "check" : "plus"} aria-pressed={queue.queued} disabled={queue.busy} onClick={queue.toggle} title={queue.queued ? "Remove from Up next" : "Add to Up next"}>
                Up next
              </Button>
              <SeerrRequest type={d.mediaType} id={d.id} />
              <span className="wl-links">
                {d.imdbId && (
                  <a className="cx-btn cx-btn--ghost cx-btn--sm" href={`https://www.imdb.com/title/${d.imdbId}/`} target="_blank" rel="noreferrer">
                    <Icon name="arrow-up-right" size={14} /> IMDb
                  </a>
                )}
                <a className="cx-btn cx-btn--ghost cx-btn--sm" href={`https://www.themoviedb.org/${d.mediaType}/${d.id}`} target="_blank" rel="noreferrer">
                  <Icon name="arrow-up-right" size={14} /> TMDB
                </a>
              </span>
            </div>
          </div>
        </div>
      </section>

      <WhereToWatch d={d} />

      {d.mediaType === "movie" ? <MovieWatches d={d} /> : <TvProgress d={d} />}

      {d.collection && <CollectionStrip id={d.collection.id} current={d.id} />}
      {d.videos.length > 0 && <VideoRow videos={d.videos} onPlay={(k) => setTrailer(k)} />}
      {d.cast.length > 0 && <CastGrid cast={d.cast} onPick={(id) => navigate(personPath(id))} />}
      {d.keywords.length > 0 && (
        <section className="wl-row">
          <header className="wl-row__head">
            <h2 className="cx-label">Keywords</h2>
          </header>
          <div className="wl-keywords">
            {d.keywords.slice(0, 24).map((k) => (
              <button key={k.id} type="button" className="wl-chip wl-chip--tag" onClick={() => navigate(keywordPath(k.id, d.mediaType))} title={`More titles tagged “${k.name}”`}>
                <Icon name="tag" size={12} />
                {k.name}
              </button>
            ))}
          </div>
        </section>
      )}
      <MediaRow title="More like this" items={prefs.hideForeign && prefs.languages.length ? d.recommendations.filter((m) => prefs.languages.includes(m.originalLanguage)) : d.recommendations} />
      {listAnchor && <QuickAddMenu media={d} entry={entry} anchor={listAnchor} onClose={() => setListAnchor(null)} />}
      {trailer && <TrailerModal title={d.title} videos={d.videos} initial={trailer} onClose={() => setTrailer(null)} />}
    </Frame>
  );
}

/* ---------------------------------------------------------- collection */

/** "Part of the … collection": the series' films in order, this one marked, with a link to the full page. */
function CollectionStrip({ id, current }: { id: number; current: number }) {
  const { navigate } = useRouter();
  const img = useImg();
  const entries = useEntryMap();
  const q = useCollection(id);
  const c = q.data;
  if (!c || c.parts.length < 2) return null;
  const watched = c.parts.filter((p) => entries.get(`movie:${p.id}`)?.status === "completed").length;
  const backdrop = img(c.backdropPath, "w780");
  return (
    <section className="wl-collection">
      {backdrop && <img className="wl-collection__img" src={backdrop} alt="" loading="lazy" decoding="async" />}
      <span className="wl-collection__shade" />
      <div className="wl-collection__body">
        <div className="wl-collection__text">
          <span className="cx-label">Part of a collection</span>
          <h2 className="wl-collection__name">{c.name}</h2>
          <span className="wl-muted wl-small">
            {c.parts.length} films · {watched} watched
          </span>
          <div>
            <Button size="sm" variant="secondary" iconRight="arrow-up-right" onClick={() => navigate(collectionPath(c.id))}>
              View collection
            </Button>
          </div>
        </div>
        <ol className="wl-collection__parts">
          {c.parts.slice(0, 6).map((p, i) => {
            const status = entries.get(`movie:${p.id}`)?.status;
            return (
              <li key={p.id} className={p.id === current ? "is-current" : ""}>
                <button type="button" onClick={() => navigate(`/watchlist/movie/${p.id}`)} aria-label={`${i + 1}. ${p.title}${p.id === current ? " (this film)" : ""}`} aria-current={p.id === current || undefined}>
                  <Poster path={p.posterPath} title={p.title} size="w185" />
                  {status === "completed" && (
                    <span className="wl-collection__tick" aria-hidden>
                      <Icon name="check" size={10} strokeWidth={2.5} />
                    </span>
                  )}
                </button>
                <span className="wl-collection__part">{year(p.releaseDate) || "TBA"}</span>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- videos */

/** Trailers, teasers and clips. Thumbnails are YouTube's still images; playing uses the privacy-enhanced embed. */
function VideoRow({ videos, onPlay }: { videos: Video[]; onPlay: (key: string) => void }) {
  const grid = useRef<HTMLDivElement>(null);
  const cols = useGridColumns(grid, true);
  const [all, setAll] = useState(false);
  const shown = all ? videos : videos.slice(0, cols);
  return (
    <section className="wl-row">
      <header className="wl-row__head">
        <h2 className="cx-label">
          Videos<span className="wl-row__meta">{videos.length}</span>
        </h2>
        {videos.length > cols && (
          <Button size="sm" variant="ghost" iconRight={all ? "arrow-up" : "chevron-down"} onClick={() => setAll((a) => !a)}>
            {all ? "Show less" : `See all ${videos.length}`}
          </Button>
        )}
      </header>
      <div ref={grid} className="wl-trailers wl-trailers--compact">
        {shown.map((v) => (
          <div key={v.key} className="wl-tcard">
            <button type="button" className="wl-tcard__img is-loaded" onClick={() => onPlay(v.key)} aria-label={`Play ${v.name}`}>
              <img src={`https://i.ytimg.com/vi/${encodeURIComponent(v.key)}/mqdefault.jpg`} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(e) => (e.currentTarget.style.visibility = "hidden")} />
              <span className="wl-tcard__shade" />
              <span className="wl-tcard__play" aria-hidden>
                <Icon name="play" size={16} />
              </span>
              <span className="wl-tcard__kind">{v.type || "Video"}</span>
            </button>
            <div className="wl-tcard__meta">
              <span className="wl-tcard__title is-static">{v.name}</span>
              <span className="wl-tcard__sub">{[v.official ? "Official" : null, ago(v.publishedAt)].filter(Boolean).join(" · ")}</span>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------ where to watch */

const OFFER_KINDS: { key: "stream" | "free" | "ads" | "rent" | "buy"; label: string }[] = [
  { key: "stream", label: "Stream" },
  { key: "free", label: "Free" },
  { key: "ads", label: "With ads" },
  { key: "rent", label: "Rent" },
  { key: "buy", label: "Buy" },
];

const regionName = (code: string) => REGIONS.find((r) => r.code === code)?.name ?? code;

/** Streaming, rental and purchase offers in one country (JustWatch data, via TMDB). */
function WhereToWatch({ d }: { d: MediaDetails }) {
  const home = useRegion() || "GB";
  const [picked, setRegion] = useState<string | null>(null);
  const region = picked ?? home;
  const q = useProviders(d.mediaType, d.id, region);
  const p = q.data;
  const rows = p ? OFFER_KINDS.filter((k) => p[k.key].length) : [];
  const regions = p ? [...new Set([home, ...p.regions])] : [home];
  return (
    <section className="wl-panel wl-wtw">
      <header className="wl-row__head">
        <h2 className="cx-label">Where to watch</h2>
        <select className="wl-select" value={region} onChange={(e) => setRegion(e.target.value)} aria-label="Country">
          {regions.map((r) => (
            <option key={r} value={r}>
              {regionName(r)}
            </option>
          ))}
        </select>
      </header>
      {q.isPending ? (
        <p className="wl-muted wl-small">Loading…</p>
      ) : rows.length ? (
        <div className="wl-wtw__rows">
          {rows.map((k) => (
            <div key={k.key} className="wl-wtw__row">
              <span className="cx-label">{k.label}</span>
              <ProviderLogos providers={p![k.key] as Provider[]} />
              <span className="wl-muted wl-small wl-wtw__names">{(p![k.key] as Provider[]).map((x) => x.name).join(", ")}</span>
            </div>
          ))}
        </div>
      ) : (
        <p className="wl-empty">
          Not available to stream, rent or buy in {regionName(region)}
          {p && p.regions.length ? `. Offers exist in ${p.regions.length} other ${p.regions.length === 1 ? "country" : "countries"}.` : "."}
        </p>
      )}
      <p className="wl-muted wl-small wl-wtw__credit">
        Data from JustWatch.
        {p?.link && (
          <>
            {" "}
            <a href={p.link} target="_blank" rel="noreferrer">
              See offers
            </a>
          </>
        )}
      </p>
    </section>
  );
}

/* ------------------------------------------------------------- movies */

function MovieWatches({ d }: { d: MediaDetails }) {
  const events = useEvents("movie", d.id);
  const log = useLibMutation(() => libApi.watchMovie(d.id));
  const del = useLibMutation((id: string) => libApi.deleteEvent(id));
  const list = events.data ?? [];
  return (
    <section className="wl-panel">
      <header className="wl-row__head">
        <h2 className="cx-label">Watches</h2>
        <Button size="sm" variant={list.length ? "secondary" : "primary"} icon="check" onClick={() => log.mutate()} disabled={log.isPending}>
          {list.length ? "Log a rewatch" : "Mark as watched"}
        </Button>
      </header>
      {list.length ? (
        <ul className="wl-history">
          {list.map((e, i) => (
            <li key={e.id}>
              <span>{new Date(e.watchedAt).toLocaleDateString(dateLocale(), { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</span>
              <span className="wl-muted">{i === list.length - 1 ? "First watch" : "Rewatch"}</span>
              <Button size="sm" variant="ghost" icon="x" aria-label="Delete this watch" onClick={() => del.mutate(e.id)} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="wl-empty">Not watched yet.</p>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ TV */

function TvProgress({ d }: { d: MediaDetails }) {
  const entry = useEntryMap().get(`tv:${d.id}`);
  const events = useEvents("tv", d.id);
  const markAll = useLibMutation(() => libApi.markAll(d.id));
  const watched = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of events.data ?? []) if (e.season !== null) m.set(`${e.season}x${e.episode}`, (m.get(`${e.season}x${e.episode}`) ?? 0) + 1);
    return m;
  }, [events.data]);
  const watchedMain = [...watched.keys()].filter((k) => !k.startsWith("0x")).length;
  const aired = entry?.airedEpisodes ?? countAired(d);
  const seasons = [...d.seasons.filter((s) => s.seasonNumber > 0), ...d.seasons.filter((s) => s.seasonNumber === 0)];
  return (
    <section className="wl-panel">
      <header className="wl-row__head">
        <h2 className="cx-label">Episodes</h2>
        <Button size="sm" variant="secondary" icon="check" onClick={() => markAll.mutate()} disabled={markAll.isPending || (aired > 0 && watchedMain >= aired)}>
          {markAll.isPending ? "Marking…" : "Mark all as watched"}
        </Button>
      </header>
      {aired > 0 && (
        <Meter value={watchedMain} max={aired} segments={Math.min(aired, 50)} tone={watchedMain >= aired ? "positive" : "accent"} label="Progress" valueLabel={`${watchedMain} / ${aired} aired`} height={10} />
      )}
      {d.nextEpisode && (
        <p className="wl-muted wl-small">
          Next: S{d.nextEpisode.seasonNumber} E{d.nextEpisode.episodeNumber} on {fmtDate(d.nextEpisode.airDate)}
        </p>
      )}
      <div className="wl-seasons">
        {seasons.map((s) => (
          <SeasonBlock key={s.seasonNumber} showId={d.id} season={s} seasons={d.seasons} watched={watched} />
        ))}
      </div>
    </section>
  );
}

function countAired(d: MediaDetails): number {
  const last = d.lastAiredEpisode;
  if (!last) return 0;
  return d.seasons.reduce((n, s) => (s.seasonNumber <= 0 ? n : s.seasonNumber < last.seasonNumber ? n + s.episodeCount : s.seasonNumber === last.seasonNumber ? n + last.episodeNumber : n), 0);
}

function SeasonBlock({ showId, season, seasons, watched }: { showId: number; season: SeasonSummary; seasons: SeasonSummary[]; watched: Map<string, number> }) {
  const dialog = useDialog();
  const img = useImg();
  const [open, setOpen] = useState(false);
  const episodes = useSeason(showId, season.seasonNumber, open);
  const watch = useLibMutation((eps: { season: number; episode: number }[]) => libApi.watchEpisodes(showId, eps));
  const unwatch = useLibMutation((eps: { season: number; episode: number }[]) => libApi.unwatchEpisodes(showId, eps));
  const markSeason = useLibMutation(() => libApi.markAll(showId, season.seasonNumber));
  const done = [...watched.keys()].filter((k) => k.startsWith(`${season.seasonNumber}x`)).length;
  const day = today();

  /** Ticking an episode with unwatched earlier ones (this season and earlier seasons) offers to mark those too. */
  const tick = async (e: Episode, all: Episode[]) => {
    const missed: { season: number; episode: number }[] = [];
    if (season.seasonNumber > 0) {
      for (const s of seasons) {
        if (s.seasonNumber <= 0 || s.seasonNumber >= season.seasonNumber) continue;
        for (let n = 1; n <= s.episodeCount; n++) if (!watched.has(`${s.seasonNumber}x${n}`)) missed.push({ season: s.seasonNumber, episode: n });
      }
      for (const x of all) {
        if (x.episodeNumber >= e.episodeNumber || !x.airDate || x.airDate > day) continue;
        if (!watched.has(`${x.seasonNumber}x${x.episodeNumber}`)) missed.push({ season: x.seasonNumber, episode: x.episodeNumber });
      }
    }
    const self = { season: e.seasonNumber, episode: e.episodeNumber };
    if (!missed.length) return watch.mutate([self]);
    const n = missed.length;
    const choice = await dialog.choose(`You haven't marked ${n === 1 ? "the episode" : `${n} episodes`} before this one. Mark ${n === 1 ? "it" : "them"} as watched too?`, [
      { value: "all", label: `Mark ${n + 1} episodes as watched` },
      { value: "one", label: `Just episode ${e.episodeNumber}` },
    ]);
    if (choice === "all") watch.mutate([...missed, self]);
    else if (choice === "one") watch.mutate([self]);
  };

  return (
    <div className={`wl-season${open ? " is-open" : ""}`}>
      <div className="wl-season__head">
        <button type="button" className="wl-season__toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Icon name={open ? "chevron-down" : "chevron-right"} size={14} />
          <span className="wl-season__poster">{img(season.posterPath, "w92") ? <img src={img(season.posterPath, "w92")!} alt="" loading="lazy" /> : <Icon name="film" size={14} />}</span>
          <span className="wl-season__text">
            <span className="wl-season__name">{season.name}</span>
            <span className="wl-muted wl-small">
              {done}/{season.episodeCount} watched
              {season.airDate ? ` · ${year(season.airDate)}` : ""}
            </span>
          </span>
        </button>
        <span className="wl-season__acts">
        {season.seasonNumber > 0 && <SeerrSeason id={showId} season={season.seasonNumber} />}
        {season.seasonNumber > 0 && done < season.episodeCount && (
          <Button size="sm" variant="ghost" onClick={() => markSeason.mutate()} disabled={markSeason.isPending}>
            Mark season
          </Button>
        )}
        </span>
      </div>
      {open && (
        <ul className="wl-episodes">
          {episodes.isPending && <li className="wl-muted">Loading episodes…</li>}
          {episodes.data?.map((e) => {
            const key = `${e.seasonNumber}x${e.episodeNumber}`;
            const times = watched.get(key) ?? 0;
            const aired = !!e.airDate && e.airDate <= day;
            const eps = [{ season: e.seasonNumber, episode: e.episodeNumber }];
            return (
              <li key={e.id} className={times ? "is-watched" : ""}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={times > 0}
                  aria-label={`${times ? "Unmark" : "Mark"} episode ${e.episodeNumber} watched`}
                  className={`wl-check${times ? " is-on" : ""}`}
                  disabled={!aired && !times}
                  onClick={() => (times ? unwatch.mutate(eps) : tick(e, episodes.data ?? []))}
                >
                  {times > 0 && <Icon name="check" size={10} strokeWidth={2.5} />}
                </button>
                <span className="wl-ep__still">{img(e.stillPath, "w185") ? <img src={img(e.stillPath, "w185")!} alt="" loading="lazy" /> : <Icon name="film" size={14} />}</span>
                <span className="wl-ep__text">
                  <span className="wl-ep__name">
                    <span className="wl-ep__num">{e.episodeNumber}</span>
                    <span className="wl-ep__title">{e.name}</span>
                    {times > 1 && <Badge>Watched {times}×</Badge>}
                  </span>
                  <span className="wl-muted wl-small wl-ep__date">
                    {aired ? fmtDate(e.airDate) : `Airs ${fmtDate(e.airDate)}`}
                    {e.runtime ? ` · ${fmtRuntime(e.runtime)}` : ""}
                  </span>
                  {e.overview && <span className="wl-ep__overview">{e.overview}</span>}
                </span>
                {times > 0 && (
                  <Button size="sm" variant="ghost" aria-label="Log a rewatch" title="Log a rewatch" icon="plus" onClick={() => watch.mutate(eps)} />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ cast */

/** One line of cast members; "See all" expands the rest (no sideways scrolling). */
function CastGrid({ cast, onPick }: { cast: MediaDetails["cast"]; onPick: (id: number) => void }) {
  const img = useImg();
  const grid = useRef<HTMLDivElement>(null);
  const cols = useGridColumns(grid, true);
  const [all, setAll] = useState(false);
  const shown = all ? cast : cast.slice(0, cols);
  return (
    <section className="wl-row">
      <header className="wl-row__head">
        <h2 className="cx-label">Cast</h2>
        {cast.length > cols && (
          <Button size="sm" variant="ghost" iconRight={all ? "arrow-up" : "chevron-down"} onClick={() => setAll((a) => !a)}>
            {all ? "Show less" : `See all ${cast.length}`}
          </Button>
        )}
      </header>
      <div ref={grid} className="wl-cast">
        {shown.map((c) => (
          <button key={`${c.id}-${c.character}`} type="button" className="wl-person-chip" onClick={() => onPick(c.id)}>
            <span className="wl-person-chip__photo">{img(c.profilePath, "w185") ? <img src={img(c.profilePath, "w185")!} alt="" loading="lazy" /> : <Icon name="user" size={20} />}</span>
            <span className="wl-person-chip__name">{c.name}</span>
            <span className="wl-person-chip__role">
              {c.character}
              {c.episodeCount ? ` · ${c.episodeCount} eps` : ""}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
