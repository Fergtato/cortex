import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { api, useRouter } from "@cortex/core";
import { Button, Icon, Kbd, Segmented } from "hexium";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { STATUS_LABELS, type MediaDetails, type MediaSummary, type TrackStatus } from "../shared/types";
import { StreamBadge } from "./availability";
import { collectionPath, genrePath, keywordPath, PeekModal, personPath, Popover, Poster, QuickAddMenu, titlePath, useImg, year } from "./components";
import { discoverPath, libApi, markWatched, useDetails, useEntryMap, useGenreNames, useInfinite, useLibMutation, useReleases } from "./data";
import { fmtRuntime } from "./format";
import { TrailerModal } from "./player";
import { Frame } from "./views";
import { useQueryParam } from "./browse";

/*
 * Discover: one title at a time, on a stage that fits the window. Skip it
 * (remembered on the server so it doesn't come round again) or file it with
 * one press. Drag the card left or right, use the buttons, or the arrow
 * keys. The next titles' posters, backdrops and details are fetched ahead,
 * so each card arrives complete.
 */

type Kind = "movie" | "tv" | "anime";
type Source = "popular" | "rating";
type Action = { media: MediaSummary; kind: "skip" | TrackStatus };

const DRAG_COMMIT = 110;
/** How many cards ahead to warm (images and details). */
const AHEAD = 3;

function useDismissed() {
  return useQuery({ queryKey: ["watchlist", "lib", "dismissed"], queryFn: () => api<string[]>("/watchlist/dismissed") });
}

export function DiscoverPage() {
  const { navigate } = useRouter();
  const qc = useQueryClient();
  const img = useImg();
  const [kindRaw, setKind] = useQueryParam("type", "movie");
  const [sourceRaw, setSource] = useQueryParam("source", "popular");
  const kind = kindRaw as Kind;
  const source = sourceRaw as Source;
  const entries = useEntryMap();
  const dismissed = useDismissed();
  const type = kind === "anime" ? "tv" : kind;
  // The feed and the skip list load side by side; the deck waits for both.
  const feed = useInfinite(["discover-deck", kind, source], discoverPath(type, { sort: source, anime: kind === "anime" }));

  // Titles acted on this session leave the deck at once, before the library refetches.
  const [gone, setGone] = useState<Set<string>>(new Set());
  const [history, setHistory] = useState<Action[]>([]);
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [leaving, setLeaving] = useState<"left" | "right" | "up" | null>(null);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [picker, setPicker] = useState<HTMLElement | null>(null);
  const [peek, setPeek] = useState(false);
  const [trailer, setTrailer] = useState(false);
  const actionsRef = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);

  const skipSet = useMemo(() => new Set(dismissed.data ?? []), [dismissed.data]);
  const deck = useMemo(() => {
    if (!dismissed.data) return [];
    const seen = new Set<string>();
    const out: MediaSummary[] = [];
    for (const m of feed.data?.pages.flatMap((p) => p.results) ?? []) {
      const k = `${m.mediaType}:${m.id}`;
      if (seen.has(k) || skipSet.has(k) || entries.has(k) || gone.has(k)) continue;
      seen.add(k);
      out.push(m);
    }
    return out;
  }, [feed.data, dismissed.data, skipSet, entries, gone]);

  // Keep a few cards queued.
  useEffect(() => {
    if (dismissed.data && deck.length < 6 && feed.hasNextPage && !feed.isFetchingNextPage) void feed.fetchNextPage();
  }, [deck.length, feed, dismissed.data]);

  const current = deck[0];
  const details = useDetails(current?.mediaType ?? "movie", current?.id ?? 0);
  const d = current && details.data?.id === current.id ? details.data : undefined;

  // Warm what the next cards need: poster, backdrop and details (one cached call each).
  useEffect(() => {
    for (const m of deck.slice(1, 1 + AHEAD)) {
      for (const src of [img(m.posterPath, "w500"), img(m.backdropPath, "w1280")]) if (src) new Image().src = src;
      void qc.prefetchQuery({ queryKey: ["watchlist", "tmdb", "details", m.mediaType, m.id], queryFn: () => api<MediaDetails>(`/watchlist/tmdb/details/${m.mediaType}/${m.id}`), staleTime: 30 * 60_000 });
    }
  }, [deck, img, qc]);

  const setStatus = useLibMutation((a: { m: MediaSummary; s: TrackStatus }) => (a.s === "completed" ? markWatched(a.m) : libApi.setStatus(a.m.mediaType, a.m.id, a.s)));

  const act = async (kindOf: Action["kind"], run?: (m: MediaSummary) => Promise<unknown>) => {
    if (!current || leaving) return;
    const m = current;
    // TV "Watched" asks how much first.
    if (kindOf === "completed" && !run && m.mediaType === "tv") {
      setDrag(null);
      setPicker(actionsRef.current);
      return;
    }
    setLeaving(kindOf === "skip" ? "left" : kindOf === "completed" ? "up" : "right");
    setTimeout(() => {
      setGone((g) => new Set(g).add(`${m.mediaType}:${m.id}`));
      setHistory((h) => [{ media: m, kind: kindOf }, ...h].slice(0, 20));
      setLeaving(null);
      setDrag(null);
    }, 200);
    if (kindOf === "skip") {
      await api("/watchlist/dismissed", { method: "POST", json: { mediaType: m.mediaType, tmdbId: m.id } });
      void qc.invalidateQueries({ queryKey: ["watchlist", "lib", "dismissed"] });
    } else if (run) {
      await run(m);
      void qc.invalidateQueries({ queryKey: ["watchlist", "lib"] });
    } else {
      setStatus.mutate({ m, s: kindOf });
    }
  };

  const undo = async () => {
    const last = history[0];
    if (!last) return;
    const k = `${last.media.mediaType}:${last.media.id}`;
    if (last.kind === "skip") await api(`/watchlist/dismissed/${last.media.mediaType}/${last.media.id}`, { method: "DELETE" });
    else await libApi.remove(last.media.mediaType, last.media.id);
    await qc.invalidateQueries({ queryKey: ["watchlist", "lib"] });
    setHistory((h) => h.slice(1));
    setGone((g) => {
      const n = new Set(g);
      n.delete(k);
      return n;
    });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (menu || picker || peek || trailer || e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === "ArrowLeft") act("skip");
      else if (e.key === "ArrowRight") act("watchlist");
      else if (e.key === "ArrowUp") act("completed");
      else if (e.key === "ArrowDown") act("watching");
      else if (e.key === "z" || e.key === "Z") void undo();
      else if ((e.key === "t" || e.key === "T") && d?.videos.length) setTrailer(true);
      else if (e.key === "Enter" && current && !(e.target as HTMLElement).closest("button, a")) navigate(titlePath(current));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const onDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest("button")) return;
    start.current = { x: e.clientX, y: e.clientY };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent) => start.current && setDrag({ x: e.clientX - start.current.x, y: e.clientY - start.current.y });
  const onUp = () => {
    const dr = drag;
    const began = start.current;
    start.current = null;
    if (!began) return;
    if (!dr) {
      if (current) navigate(titlePath(current));
      return;
    }
    if (dr.x < -DRAG_COMMIT) act("skip");
    else if (dr.x > DRAG_COMMIT) act("watchlist");
    else if (dr.y < -DRAG_COMMIT) act("completed");
    else if (Math.abs(dr.x) < 6 && Math.abs(dr.y) < 6 && current) navigate(titlePath(current));
    else setDrag(null);
  };

  const hint = drag ? (drag.x < -40 ? "skip" : drag.x > 40 ? "watchlist" : drag.y < -40 ? "completed" : null) : null;
  const transform = leaving
    ? leaving === "left"
      ? "translate(-140%, 0) rotate(-14deg)"
      : leaving === "right"
        ? "translate(140%, 0) rotate(14deg)"
        : "translate(0, -140%)"
    : drag
      ? `translate(${drag.x}px, ${Math.min(0, drag.y)}px) rotate(${drag.x / 18}deg)`
      : undefined;

  const loading = !dismissed.data || feed.isPending;
  const failed = feed.isError || dismissed.isError;

  return (
    <Frame
      crumbs={["Watchlist", "Discover"]}
      actions={
        <Button size="sm" variant="ghost" icon="undo" onClick={undo} disabled={!history.length} title="Undo (Z)">
          Undo
        </Button>
      }
    >
      <div className="wl-dsc">
        <div className="wl-shelfbar wl-dsc__bar">
          <Segmented
            size="sm"
            fold="always" aria-label="Type"
            options={[
              { value: "movie", label: "Movies" },
              { value: "tv", label: "TV" },
              { value: "anime", label: "Anime" },
            ]}
            value={kind}
            onChange={(v) => setKind(v as Kind)}
          />
          <Segmented
            size="sm"
            fold="always" aria-label="Source"
            options={[
              { value: "popular", label: "Popular" },
              { value: "rating", label: "Top rated" },
            ]}
            value={source}
            onChange={(v) => setSource(v as Source)}
          />
          <span className="wl-shelfbar__end wl-dsc__keys wl-muted wl-small">
            <Kbd>←</Kbd> skip <Kbd>→</Kbd> watchlist <Kbd>↓</Kbd> watching <Kbd>↑</Kbd> watched <Kbd>T</Kbd> trailer <Kbd>Z</Kbd> undo
          </span>
        </div>

        <section className="wl-dsc__stage" aria-live="polite">
          <Backdrops items={deck.slice(0, 1 + AHEAD)} />
          <span className="wl-dsc__shade" />
          <div className="wl-dsc__grid">
            <div className="wl-dsc__deck">
              {deck.slice(1, 3).reverse().map((m, i, arr) => (
                <div key={`${m.mediaType}:${m.id}`} className={`wl-swipe wl-swipe--next n${arr.length - i}${drag || leaving ? " is-visible" : ""}`} aria-hidden>
                  <Poster path={m.posterPath} title={m.title} size="w500" eager />
                </div>
              ))}
              {current ? (
                <article
                  key={`${current.mediaType}:${current.id}`}
                  className={`wl-swipe wl-swipe--current${drag ? " is-dragging" : ""}${hint ? ` hint-${hint}` : ""}${leaving ? " is-leaving" : ""}`}
                  style={{ transform }}
                  onPointerDown={onDown}
                  onDragStart={(e) => e.preventDefault()}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  onPointerCancel={() => {
                    start.current = null;
                    setDrag(null);
                  }}
                  aria-label={`${current.title}. Drag or use the arrow keys.`}
                >
                  <Poster path={current.posterPath} title={current.title} size="w500" eager />
                  <span className="wl-swipe__stamp" aria-hidden>
                    {hint === "skip" ? "Skip" : hint === "watchlist" ? "Watchlist" : hint === "completed" ? "Watched" : ""}
                  </span>
                </article>
              ) : (
                <div className={`wl-swipe wl-swipe--empty${loading ? " is-loading" : ""}`}>
                  {loading ? <span className="wl-skel wl-skel--poster" /> : <p className="wl-muted">{failed ? "Couldn't load titles. Try again in a moment." : "You've seen everything here. Try another type or source."}</p>}
                </div>
              )}
            </div>

            <div className="wl-dsc__info">
              {current ? (
                <Info key={`${current.mediaType}:${current.id}`} m={current} d={d} onTrailer={() => setTrailer(true)} onPeek={() => setPeek(true)} />
              ) : loading ? (
                <div className="wl-dsc__text" aria-hidden>
                  <span className="wl-skel wl-skel--line wl-skel--short" />
                  <span className="wl-skel wl-hero__skel-title" />
                  <span className="wl-skel wl-skel--line" />
                  <span className="wl-skel wl-skel--line" />
                  <span className="wl-skel wl-skel--line wl-skel--short" />
                </div>
              ) : null}
              <div className="wl-dsc__actions" ref={actionsRef}>
                <Button variant="secondary" icon="x" onClick={() => act("skip")} disabled={!current} title="Skip (←)">
                  Skip
                </Button>
                <Button variant="primary" icon="bell" onClick={() => act("watchlist")} disabled={!current} title="Watchlist (→)">
                  {STATUS_LABELS.watchlist}
                </Button>
                <Button variant="secondary" icon="clock" onClick={() => act("watching")} disabled={!current} title="Watching (↓)">
                  {STATUS_LABELS.watching}
                </Button>
                <Button variant="secondary" icon="check" onClick={() => act("completed")} disabled={!current} aria-haspopup={current?.mediaType === "tv" ? "menu" : undefined} title="Watched (↑)">
                  {current?.mediaType === "tv" ? `${STATUS_LABELS.completed}…` : STATUS_LABELS.completed}
                </Button>
                <Button variant="ghost" icon="more" aria-label="Lists and more" disabled={!current} onClick={(e) => setMenu(e.currentTarget)} />
              </div>
              {deck.length > 1 && (
                <div className="wl-dsc__next">
                  <span className="cx-label">Next</span>
                  <ol>
                    {deck.slice(1, 7).map((m) => (
                      <li key={`${m.mediaType}:${m.id}`} title={m.title}>
                        <Poster path={m.posterPath} title={m.title} size="w185" />
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
      {picker && current && current.mediaType === "tv" && (
        <WatchedPicker
          id={current.id}
          title={current.title}
          anchor={picker}
          onClose={() => setPicker(null)}
          onPick={(k, run) => {
            setPicker(null);
            void act(k, run);
          }}
        />
      )}
      {menu && current && <QuickAddMenu media={current} entry={entries.get(`${current.mediaType}:${current.id}`)} anchor={menu} onClose={() => setMenu(null)} />}
      {peek && current && <PeekModal media={current} onClose={() => setPeek(false)} />}
      {trailer && d && d.videos.length > 0 && <TrailerModal title={d.title} videos={d.videos} initial={d.trailerKey ?? undefined} onClose={() => setTrailer(false)} />}
    </Frame>
  );
}

/**
 * The stage's backdrops: the current card's and the next few, stacked and
 * already decoding, so a swipe crossfades to an image that's ready.
 */
function Backdrops({ items }: { items: MediaSummary[] }) {
  const img = useImg();
  const [loaded, setLoaded] = useState<Set<string>>(new Set());
  return (
    <div className="wl-dsc__backdrops" aria-hidden>
      {items.map((m, i) => {
        const src = img(m.backdropPath, "w1280");
        if (!src) return null;
        return (
          <img
            key={`${m.mediaType}:${m.id}`}
            src={src}
            alt=""
            decoding="async"
            className={i === 0 && loaded.has(src) ? "is-on" : ""}
            // @ts-expect-error: fetchpriority is valid HTML; React 18's types don't know it yet.
            fetchpriority={i === 0 ? "high" : "low"}
            ref={(el) => el?.complete && el.naturalWidth > 0 && !loaded.has(src) && setLoaded((s) => new Set(s).add(src))}
            onLoad={() => setLoaded((s) => new Set(s).add(src))}
          />
        );
      })}
    </div>
  );
}

/** Everything about the current card: summary first (instant), details as they arrive (usually prefetched). */
function Info({ m, d, onTrailer, onPeek }: { m: MediaSummary; d: MediaDetails | undefined; onTrailer: () => void; onPeek: () => void }) {
  const { navigate } = useRouter();
  const genres = useGenreNames();
  const cert = useReleases(m.mediaType, m.id).data?.certification;
  const facts = [
    m.mediaType === "movie" ? "Movie" : "TV",
    year(m.releaseDate) || "TBA",
    d?.runtime ? (m.mediaType === "movie" ? fmtRuntime(d.runtime) : `${d.runtime} min episodes`) : null,
    d && m.mediaType === "tv" ? ((n) => `${n} season${n === 1 ? "" : "s"}`)(d.seasons.filter((s) => s.seasonNumber > 0).length) : null,
    cert ?? null,
  ].filter(Boolean);
  const genreList = d?.genres ?? m.genreIds.map((id) => ({ id, name: genres.get(id) ?? "" })).filter((g) => g.name);
  const cast = d?.cast.slice(0, 4) ?? [];
  return (
    <div className="wl-dsc__text">
      <span className="cx-label">{facts.join(" · ")}</span>
      <h2 className="wl-dsc__title">{m.title}</h2>
      {d?.tagline && <p className="wl-tagline">{d.tagline}</p>}
      <div className="wl-dsc__meta">
        {m.rating > 0 && <span className="wl-score">★ {m.rating.toFixed(1)}</span>}
        {genreList.slice(0, 4).map((g) => (
          <button key={g.id} type="button" className="wl-genre" onClick={() => navigate(genrePath(m.mediaType, g.id))}>
            {g.name}
          </button>
        ))}
      </div>
      <StreamBadge mediaType={m.mediaType} id={m.id} releaseDate={m.releaseDate} size="sm" />
      <p className="wl-dsc__overview">{(d?.overview ?? m.overview) || "No overview yet."}</p>
      {cast.length > 0 && (
        <p className="wl-dsc__credits">
          <span className="cx-label">Starring</span>
          {cast.map((c, i) => (
            <span key={c.id}>
              <button type="button" className="wl-taglink" onClick={() => navigate(personPath(c.id))}>
                {c.name}
              </button>
              {i < cast.length - 1 ? ", " : ""}
            </span>
          ))}
        </p>
      )}
      {(d?.collection || (d?.keywords.length ?? 0) > 0) && (
        <div className="wl-dsc__tags">
          {d?.collection && (
            <button type="button" className="wl-chip wl-chip--tag" onClick={() => navigate(collectionPath(d.collection!.id))}>
              <Icon name="folder" size={12} />
              {d.collection.name}
            </button>
          )}
          {d?.keywords.slice(0, 4).map((k) => (
            <button key={k.id} type="button" className="wl-chip wl-chip--tag" onClick={() => navigate(keywordPath(k.id, m.mediaType))}>
              <Icon name="tag" size={12} />
              {k.name}
            </button>
          ))}
        </div>
      )}
      <div className="wl-dsc__links">
        <Button size="sm" variant="secondary" icon="play" onClick={onTrailer} disabled={!d?.videos.length} title={d && !d.videos.length ? "No trailer on TMDB" : "Trailer (T)"}>
          Trailer
        </Button>
        <Button size="sm" variant="ghost" icon="eye" onClick={onPeek}>
          Peek
        </Button>
        <Button size="sm" variant="ghost" iconRight="arrow-up-right" onClick={() => navigate(titlePath(m))}>
          Details
        </Button>
      </div>
    </div>
  );
}

/**
 * "How much have you watched?" for a show: not started, up to a season, all
 * of it; "I stopped watching" files it as stopped after marking.
 */
function WatchedPicker({ id, title, anchor, onClose, onPick }: { id: number; title: string; anchor: HTMLElement; onClose: () => void; onPick: (kind: TrackStatus, run: (m: MediaSummary) => Promise<unknown>) => void }) {
  const details = useDetails("tv", id);
  const [stopped, setStopped] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  // Seasons that have started airing (specials left out).
  const seasons = (details.data?.seasons ?? []).filter((s) => s.seasonNumber > 0 && (!s.airDate || s.airDate <= today)).map((s) => s.seasonNumber);
  const last = seasons.length ? Math.max(...seasons) : 0;
  const finish = async (mark: () => Promise<unknown>) => {
    await mark();
    if (stopped) await libApi.setStatus("tv", id, "dropped");
  };
  const pick = (label: string, kind: TrackStatus, mark: () => Promise<unknown>) => (
    <button key={label} type="button" role="menuitem" className="wl-pop__item" onClick={() => onPick(stopped ? "dropped" : kind, () => finish(mark))}>
      <span>{label}</span>
    </button>
  );
  return (
    <Popover anchor={anchor} onClose={onClose} align="start">
      <div className="wl-pop__title">
        <strong>{title}</strong>
        <span>How much have you watched?</span>
      </div>
      {!stopped && pick("Not started", "watchlist", () => libApi.setStatus("tv", id, "watchlist"))}
      {details.isPending && <p className="wl-pop__item wl-pop__item--muted">Loading seasons…</p>}
      {seasons
        .filter((n) => n < last)
        .map((n) => pick(n === 1 ? "Season 1" : `Up to season ${n}`, "watching", () => libApi.markUpTo(id, n)))}
      {!details.isPending && pick(last > 1 ? `All of it (${last} seasons)` : "All of it", "completed", () => markWatched({ mediaType: "tv", id }))}
      <div className="wl-pop__sep" />
      <button type="button" role="menuitemcheckbox" aria-checked={stopped} className="wl-pop__item" onClick={() => setStopped((s) => !s)}>
        <span className={`wl-check${stopped ? " is-on" : ""}`} aria-hidden>
          {stopped && <Icon name="check" size={10} strokeWidth={2.5} />}
        </span>
        <span>I stopped watching</span>
      </button>
    </Popover>
  );
}
