import React, { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useDialog, useRouter } from "@cortex/core";
import { Badge, Button, Icon } from "@cortex/ui";
import { isCaughtUp, STATUS_LABELS, type LibraryEntry, type MediaSummary, type MediaType, type TrackStatus } from "../shared/types";
import { StreamBadge } from "./availability";
import { libApi, markWatched, useConfig, useDetails, useEntryMap, useGenreNames, useLibMutation, useLibrary, useQueueToggle, useReleases, useWatchedFilter } from "./data";
import { fmtDateShort, fmtRuntime, releaseLabel, todayIso } from "./format";
import { TrailerModal } from "./player";
import { SeerrRequest } from "./seerr";

export const BASE = "/watchlist";
export const titlePath = (m: { mediaType: MediaType; id: number }) => `${BASE}/${m.mediaType}/${m.id}`;
export const year = (d: string) => (d ? d.slice(0, 4) : "");
export const personPath = (id: number) => `${BASE}/person/${id}`;
/** The search page, browsing one genre. */
export const genrePath = (type: MediaType, genreId: number) => `${BASE}/search?type=${type}&genre=${genreId}`;
/** Titles sharing a TMDB keyword. */
export const keywordPath = (id: number, type?: MediaType) => `${BASE}/keyword/${id}${type ? `?type=${type}` : ""}`;
export const collectionPath = (id: number) => `${BASE}/collection/${id}`;
export const customListPath = (id: string) => `${BASE}/lists/${id}`;

/* ----------------------------------------------------------------- images */

export function useImg() {
  const base = useConfig().data?.imageBase;
  return (path: string | null | undefined, size: "w92" | "w185" | "w342" | "w500" | "w780" | "w1280" | "original" = "w342") => (base && path ? `${base}/${size}${path}` : null);
}

export function Poster({ path, title, size = "w342", className, eager }: { path: string | null; title: string; size?: "w185" | "w342" | "w500"; className?: string; eager?: boolean }) {
  const img = useImg();
  const src = img(path, size);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  return (
    <span className={`wl-poster${loaded ? " is-loaded" : ""} ${className ?? ""}`}>
      {src && !failed ? (
        <img
          src={src}
          alt=""
          loading={eager ? "eager" : "lazy"}
          decoding="async"
          ref={(el) => el?.complete && el.naturalWidth > 0 && !loaded && setLoaded(true)}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="wl-poster__fallback" aria-hidden>
          <Icon name="film" size={24} />
          <span>{title}</span>
        </span>
      )}
    </span>
  );
}

/* ---------------------------------------------------------------- Popover */

/** A menu anchored to a button, rendered in a fixed layer so cards and rows never clip it. */
export function Popover({ anchor, onClose, children, align = "end" }: { anchor: HTMLElement; onClose: () => void; children: ReactNode; align?: "start" | "end" }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const el = ref.current;
      const w = el?.offsetWidth ?? 220;
      const h = el?.offsetHeight ?? 300;
      let left = align === "end" ? r.right - w : r.left;
      left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
      let top = r.bottom + 6;
      if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
      setPos({ top, left });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor, align]);
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const onScroll = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [anchor, onClose]);
  return createPortal(
    <div ref={ref} className="wl-pop" role="menu" style={pos ? { top: pos.top, left: pos.left } : { visibility: "hidden", top: 0, left: 0 }}>
      {children}
    </div>,
    document.body,
  );
}

/* --------------------------------------------------------- Quick add menu */

/** Watchlist / Watching / Watched and custom lists for one title, without opening it. */
export function QuickAddMenu({ media, entry, anchor, onClose }: { media: MediaSummary; entry?: LibraryEntry; anchor: HTMLElement; onClose: () => void }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const lists = useLibrary().data?.lists ?? [];
  const setStatus = useLibMutation((s: TrackStatus) => (s === "completed" ? markWatched(media) : libApi.setStatus(media.mediaType, media.id, s)));
  const remove = useLibMutation(() => libApi.remove(media.mediaType, media.id));
  const toggleList = useLibMutation(async (a: { listId: string; on: boolean }) =>
    a.on
      ? libApi.addToList(a.listId, { mediaType: media.mediaType, tmdbId: media.id, title: media.title, posterPath: media.posterPath, releaseDate: media.releaseDate })
      : libApi.removeFromList(a.listId, media.mediaType, media.id),
  );
  const newList = useLibMutation(async (name: string) => {
    const { id } = await libApi.createList(name);
    await libApi.addToList(id, { mediaType: media.mediaType, tmdbId: media.id, title: media.title, posterPath: media.posterPath, releaseDate: media.releaseDate });
  });
  const busy = setStatus.isPending || remove.isPending;
  const queue = useQueueToggle(media, entry);

  const item = (s: TrackStatus, icon: "bell" | "clock" | "check" | "x") => (
    <button type="button" role="menuitemradio" aria-checked={entry?.status === s} className={`wl-pop__item${entry?.status === s ? " is-on" : ""}`} disabled={busy} onClick={() => setStatus.mutate(s, { onSuccess: onClose })}>
      <Icon name={icon} size={14} />
      <span>{STATUS_LABELS[s]}</span>
      {entry?.status === s && <Icon name="check" size={14} className="wl-pop__check" />}
    </button>
  );

  return (
    <Popover anchor={anchor} onClose={onClose}>
      <div className="wl-pop__title">
        <strong>{media.title}</strong>
        <span>
          {media.mediaType === "movie" ? "Movie" : "TV"}
          {year(media.releaseDate) && ` · ${year(media.releaseDate)}`}
        </span>
      </div>
      {item("watchlist", "bell")}
      {item("watching", "clock")}
      {item("completed", "check")}
      {(entry || media.mediaType === "tv") && item("dropped", "x")}
      <div className="wl-pop__sep" />
      <button type="button" role="menuitemcheckbox" aria-checked={queue.queued} className="wl-pop__item" disabled={queue.busy} onClick={() => (queue.toggle(), onClose())}>
        <Icon name={queue.queued ? "x" : "list"} size={14} />
        <span>{queue.queued ? "Remove from Up next" : "Add to Up next"}</span>
      </button>
      <div className="wl-pop__sep" />
      <div className="cx-label wl-pop__label">Lists</div>
      {lists.map((l) => {
        const on = l.items.some((i) => i.mediaType === media.mediaType && i.tmdbId === media.id);
        return (
          <button key={l.id} type="button" role="menuitemcheckbox" aria-checked={on} className="wl-pop__item" onClick={() => toggleList.mutate({ listId: l.id, on: !on })}>
            <span className={`wl-check${on ? " is-on" : ""}`} aria-hidden>
              {on && <Icon name="check" size={10} strokeWidth={2.5} />}
            </span>
            <span>{l.name}</span>
          </button>
        );
      })}
      <button
        type="button"
        className="wl-pop__item wl-pop__item--muted"
        onClick={async () => {
          const name = await dialog.prompt("New list");
          if (name?.trim()) newList.mutate(name.trim());
        }}
      >
        <Icon name="plus" size={14} />
        <span>New list…</span>
      </button>
      <div className="wl-pop__sep" />
      <button type="button" className="wl-pop__item wl-pop__item--muted" onClick={() => navigate(titlePath(media))}>
        <Icon name="arrow-up-right" size={14} />
        <span>Details</span>
      </button>
      {entry && (
        <button
          type="button"
          className="wl-pop__item wl-pop__item--danger"
          onClick={async () => {
            const msg = entry.watchedCount ? `Remove "${media.title}" and its watch history from your library?` : `Remove "${media.title}" from your library?`;
            if (await dialog.confirm(msg, { confirmLabel: "Remove", danger: true })) remove.mutate(undefined, { onSuccess: onClose });
          }}
        >
          <Icon name="x" size={14} />
          <span>Remove from library</span>
        </button>
      )}
    </Popover>
  );
}

/* -------------------------------------------------------------- MediaCard */

const QUICK: { status: TrackStatus; icon: "bell" | "clock" | "check" }[] = [
  { status: "watchlist", icon: "bell" },
  { status: "watching", icon: "clock" },
  { status: "completed", icon: "check" },
];

/**
 * Poster card. Clicking opens the title's page; the eye (top left) opens a
 * quick peek instead. Hovering shows one button per status (one click to
 * file it) plus a menu for custom lists; the current status is lit and
 * clicking it again takes the title out of the library.
 */
export function MediaCard({ media, subtitle, corner }: { media: MediaSummary; subtitle?: ReactNode; corner?: ReactNode }) {
  const dialog = useDialog();
  const { navigate } = useRouter();
  const entry = useEntryMap().get(`${media.mediaType}:${media.id}`);
  const more = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [peek, setPeek] = useState(false);
  const setStatus = useLibMutation((s: TrackStatus) => (s === "completed" ? markWatched(media) : libApi.setStatus(media.mediaType, media.id, s)));
  const remove = useLibMutation(() => libApi.remove(media.mediaType, media.id));
  const busy = setStatus.isPending || remove.isPending;
  const progress = entry && media.mediaType === "tv" && entry.airedEpisodes ? Math.min(1, entry.watchedCount / entry.airedEpisodes) : null;

  const quick = async (s: TrackStatus) => {
    if (entry?.status !== s) return setStatus.mutate(s);
    const msg = entry.watchedCount ? `Remove "${media.title}" and its watch history from your library?` : null;
    if (!msg || (await dialog.confirm(msg, { confirmLabel: "Remove", danger: true }))) remove.mutate(undefined);
  };

  return (
    <div className={`wl-card${entry ? ` is-${entry.status}` : ""}${open ? " is-open" : ""}`}>
      <button type="button" className="wl-card__hit" onClick={() => navigate(titlePath(media))} aria-label={`${media.title}${year(media.releaseDate) ? ` (${year(media.releaseDate)})` : ""}`}>
        <Poster path={media.posterPath} title={media.title} />
        {entry && (
          <span className={`wl-card__status${progress ? " has-progress" : ""}`}>
            <Badge tone={entry.status === "completed" ? "positive" : entry.status === "watching" && !isCaughtUp(entry) ? "accent" : "neutral"}>{isCaughtUp(entry) ? "Caught up" : STATUS_LABELS[entry.status]}</Badge>
          </span>
        )}
        {progress !== null && progress > 0 && (
          <EpisodeProgress watched={entry!.watchedCount} aired={entry!.airedEpisodes!} />
        )}
        {corner && <span className={`wl-card__corner${progress ? " has-progress" : ""}`}>{corner}</span>}
      </button>
      <button type="button" className="wl-card__btn wl-card__peek" title="Peek" aria-label={`Peek at ${media.title}`} onClick={() => setPeek(true)}>
        <Icon name="eye" size={14} strokeWidth={2} />
      </button>
      <div className="wl-card__actions" role="group" aria-label={`Add ${media.title}`}>
        {QUICK.map((q) => {
          const on = entry?.status === q.status;
          return (
            <button
              key={q.status}
              type="button"
              className={`wl-card__btn${on ? " is-on" : ""}`}
              aria-pressed={on}
              disabled={busy}
              title={on ? `${STATUS_LABELS[q.status]} · click to remove` : STATUS_LABELS[q.status]}
              aria-label={STATUS_LABELS[q.status]}
              onClick={() => quick(q.status)}
            >
              <Icon name={q.icon} size={14} strokeWidth={2} />
            </button>
          );
        })}
        <button ref={more} type="button" className="wl-card__btn" title="Lists and more" aria-label={`More for ${media.title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          <Icon name="more" size={14} strokeWidth={2.5} />
        </button>
      </div>
      <div className="wl-card__meta">
        <span className="wl-card__title">{media.title}</span>
        <span className="wl-card__sub">
          {subtitle ?? (
            <>
              {year(media.releaseDate) || "TBA"}
              {media.rating > 0 && <span className="wl-rating">★ {media.rating.toFixed(1)}</span>}
            </>
          )}
        </span>
      </div>
      {open && more.current && <QuickAddMenu media={media} entry={entry} anchor={more.current} onClose={() => setOpen(false)} />}
      {peek && <PeekModal media={media} onClose={() => setPeek(false)} />}
    </div>
  );
}

/* -------------------------------------------------------------- PeekModal */

/** Modal chrome shared by the peek and the player: a blurred scrim, Escape to close (unless a child layer is open). */
export function useEscape(onClose: () => void, blocked = false) {
  useEffect(() => {
    if (blocked) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, blocked]);
}

/** A quick look at a title: the basics, where it streams and the one-click actions, with the full page a button away. */
export function PeekModal({ media, onClose }: { media: MediaSummary; onClose: () => void }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const img = useImg();
  const details = useDetails(media.mediaType, media.id);
  const releases = useReleases(media.mediaType, media.id);
  const entry = useEntryMap().get(`${media.mediaType}:${media.id}`);
  const genres = useGenreNames();
  const [lists, setLists] = useState<HTMLElement | null>(null);
  const [trailer, setTrailer] = useState(false);
  const [heroLoaded, setHeroLoaded] = useState(false);
  const setStatus = useLibMutation((s: TrackStatus) => (s === "completed" ? markWatched(media) : libApi.setStatus(media.mediaType, media.id, s)));
  const remove = useLibMutation(() => libApi.remove(media.mediaType, media.id));
  const d = details.data;
  const r = releases.data;
  useEscape(onClose, !!lists || trailer);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => close.current?.focus(), []);

  const backdropPath = d?.backdropPath ?? media.backdropPath;
  const releaseDate = d?.releaseDate ?? media.releaseDate;
  const facts = [
    media.mediaType === "movie" ? "Movie" : "TV",
    d && d.runtime ? (media.mediaType === "movie" ? fmtRuntime(d.runtime) : `${d.runtime} min episodes`) : null,
    d && media.mediaType === "tv" ? ((n) => `${n} season${n === 1 ? "" : "s"}`)(d.seasons.filter((x) => x.seasonNumber > 0).length) : null,
    d?.status && media.mediaType === "tv" ? d.status : null,
    r?.certification ?? null,
  ].filter(Boolean);
  const genreList = d ? d.genres : media.genreIds.map((id) => ({ id, name: genres.get(id) ?? "" })).filter((g) => g.name);
  const statuses: TrackStatus[] = media.mediaType === "tv" ? ["watchlist", "watching", "completed", "dropped"] : ["watchlist", "completed"];
  const progress = entry && media.mediaType === "tv" && entry.airedEpisodes ? `${entry.watchedCount} of ${entry.airedEpisodes} episodes watched` : null;
  const regional = media.mediaType === "movie" && r ? regionalDates(r.theatrical, r.digital, releaseDate) : null;

  const choose = async (s: TrackStatus) => {
    if (entry?.status !== s) return setStatus.mutate(s);
    if (entry.watchedCount && !(await dialog.confirm(`Remove "${media.title}" and its watch history from your library?`, { confirmLabel: "Remove", danger: true }))) return;
    remove.mutate(undefined);
  };

  return createPortal(
    <div className="wl-modal-scrim" onMouseDown={onClose}>
      <div className="wl-peek" role="dialog" aria-modal="true" aria-label={media.title} onMouseDown={(e) => e.stopPropagation()}>
        <div className={`wl-peek__hero${heroLoaded ? " is-loaded" : ""}${!backdropPath && media.posterPath ? " is-fallback" : ""}`}>
          {!backdropPath && media.posterPath && <img src={img(media.posterPath, "w342")!} alt="" onLoad={() => setHeroLoaded(true)} />}
          {backdropPath && (
            <img
              src={img(backdropPath, "w780")!}
              srcSet={`${img(backdropPath, "w780")} 780w, ${img(backdropPath, "w1280")} 1280w`}
              sizes="(max-width: 800px) 100vw, 780px"
              alt=""
              onLoad={() => setHeroLoaded(true)}
            />
          )}
          <span className="wl-peek__shade" />
          <button ref={close} type="button" className="wl-peek__close" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="wl-peek__body">
          <Poster path={media.posterPath} title={media.title} size="w342" className="wl-peek__poster" eager />
          <div className="wl-peek__info">
            <span className="cx-label">{facts.join(" · ")}</span>
            <h2 className="wl-peek__title">{media.title}</h2>
            <span className="wl-peek__release">
              <span>{releaseLabel(media.mediaType, releaseDate)}</span>
              {regional && <span className="wl-muted">{regional}</span>}
            </span>
            <span className="wl-peek__genres">
              {(d?.rating ?? media.rating) > 0 && <span className="wl-score">★ {(d?.rating ?? media.rating).toFixed(1)}</span>}
              {genreList.slice(0, 4).map((g) => (
                <button key={g.id} type="button" className="wl-taglink" onClick={() => navigate(genrePath(media.mediaType, g.id))}>
                  {g.name}
                </button>
              ))}
            </span>
            <StreamBadge mediaType={media.mediaType} id={media.id} releaseDate={releaseDate} size="sm" />
          </div>
        </div>
        <div className="wl-peek__more">
          {d?.tagline && <p className="wl-tagline">{d.tagline}</p>}
          <p className="wl-peek__overview">{(d?.overview ?? media.overview) || (details.isPending ? "" : "No overview yet.")}</p>
          {details.isPending && !media.overview && <span className="wl-line-skeleton" aria-hidden />}
          {progress && <span className="wl-muted wl-small">{progress}</span>}
          {d?.collection && (
            <button type="button" className="wl-peek__collection" onClick={() => navigate(collectionPath(d.collection!.id))}>
              <Icon name="folder" size={14} />
              <span>
                Part of <strong>{d.collection.name}</strong>
              </span>
              <Icon name="chevron-right" size={14} />
            </button>
          )}
          <div className="wl-peek__actions" role="group" aria-label="Status">
            {statuses.map((s) => (
              <Button key={s} size="sm" variant={entry?.status === s ? "primary" : "secondary"} aria-pressed={entry?.status === s} onClick={() => choose(s)} disabled={setStatus.isPending || remove.isPending}>
                {STATUS_LABELS[s]}
              </Button>
            ))}
            <Button size="sm" variant="ghost" icon="list" aria-haspopup="menu" onClick={(e) => setLists(e.currentTarget)}>
              Lists
            </Button>
          </div>
          <div className="wl-peek__foot">
            <Button variant="primary" iconRight="arrow-up-right" onClick={() => navigate(titlePath(media))}>
              {media.mediaType === "tv" ? "Episodes and details" : "Full details"}
            </Button>
            {d && d.videos.length > 0 && (
              <Button variant="secondary" icon="play" onClick={() => setTrailer(true)}>
                Trailer
              </Button>
            )}
            <SeerrRequest type={media.mediaType} id={media.id} />
          </div>
        </div>
        {lists && <QuickAddMenu media={media} entry={entry} anchor={lists} onClose={() => setLists(null)} />}
        {trailer && d && <TrailerModal title={media.title} videos={d.videos} initial={d.trailerKey ?? undefined} onClose={() => setTrailer(false)} />}
      </div>
    </div>,
    document.body,
  );
}

/** "In cinemas 3 Mar · Digital 18 Apr" from regional release dates (only the ones that add something). */
export function regionalDates(theatrical: string | null, digital: string | null, skip?: string): string | null {
  const bits: string[] = [];
  const day = todayIso();
  if (theatrical && theatrical !== skip) bits.push(`${theatrical > day ? "Cinemas" : "In cinemas"} ${fmtDateShort(theatrical)}`);
  if (digital) bits.push(`${digital > day ? "Digital" : "On digital"} ${fmtDateShort(digital)}`);
  return bits.length ? bits.join(" · ") : null;
}

/** A library entry as a card-able summary. */
export const entryToMedia = (e: { mediaType: MediaType; tmdbId: number; title: string; posterPath: string | null; releaseDate: string; genreIds?: number[]; originalLanguage?: string }): MediaSummary => ({
  id: e.tmdbId,
  mediaType: e.mediaType,
  title: e.title,
  posterPath: e.posterPath,
  backdropPath: null,
  overview: "",
  releaseDate: e.releaseDate,
  rating: 0,
  voteCount: 0,
  genreIds: e.genreIds ?? [],
  originalLanguage: e.originalLanguage ?? "",
});

/* ---------------------------------------------------------- rows + grids */

/** Columns a `.wl-grid` of this width holds (mirrors its minmax() in CSS). */
export function useGridColumns(ref: React.RefObject<HTMLElement>, mounted: boolean) {
  const [cols, setCols] = useState(6);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const track = cs.gridTemplateColumns.split(" ").filter(Boolean).length;
      if (track > 0) setCols(track);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [ref, mounted]);
  return cols;
}

/**
 * A titled section showing one line of posters. "See all" opens the full
 * page when there is one (`to`), otherwise expands the section in place.
 */
export function MediaRow({ title, items: all, loading, to, empty, lines = 1, keepWatched, meta }: { title: string; items: MediaSummary[] | undefined; loading?: boolean; to?: string; empty?: string; lines?: number; keepWatched?: boolean; meta?: ReactNode }) {
  const { navigate } = useRouter();
  const hideWatched = useWatchedFilter();
  const items = all && !keepWatched ? hideWatched(all) : all;
  const grid = useRef<HTMLDivElement>(null);
  const hidden = !loading && !!items && !items.length && !empty;
  const cols = useGridColumns(grid, !hidden);
  const [expanded, setExpanded] = useState(false);
  const limit = expanded ? Infinity : cols * lines;
  const overflow = (items?.length ?? 0) > cols * lines;
  if (hidden) return null;
  return (
    <section className="wl-row">
      <header className="wl-row__head">
        <h2 className="cx-label">
          {title}
          {meta && <span className="wl-row__meta">{meta}</span>}
        </h2>
        {to ? (
          <Button size="sm" variant="ghost" iconRight="arrow-up-right" onClick={() => navigate(to)}>
            See all
          </Button>
        ) : (
          overflow && (
            <Button size="sm" variant="ghost" iconRight={expanded ? "arrow-up" : "chevron-down"} onClick={() => setExpanded((e) => !e)}>
              {expanded ? "Show less" : `See all ${items!.length}`}
            </Button>
          )
        )}
      </header>
      <div ref={grid} className="wl-grid">
        {loading && !items && Array.from({ length: cols * lines }, (_, i) => <CardSkeleton key={i} />)}
        {items?.slice(0, limit).map((m) => <MediaCard key={`${m.mediaType}:${m.id}`} media={m} />)}
      </div>
      {items && !items.length && empty && <p className="wl-empty">{empty}</p>}
    </section>
  );
}

export function CardSkeleton() {
  return (
    <div className="wl-card wl-card--skeleton" aria-hidden>
      <span className="wl-skel wl-skel--poster" />
      <span className="wl-skel wl-skel--line" />
      <span className="wl-skel wl-skel--line wl-skel--short" />
    </div>
  );
}

/** A responsive poster grid that loads the next page when its end scrolls into view. */
export function MediaGrid({
  items: all,
  hasMore,
  loadMore,
  loading,
  empty,
  subtitle,
  corner,
  keepWatched,
}: {
  items: MediaSummary[];
  hasMore?: boolean;
  loadMore?: () => void;
  loading?: boolean;
  empty?: ReactNode;
  subtitle?: (m: MediaSummary) => ReactNode;
  /** A mark for each poster's bottom-right corner (streaming status). */
  corner?: (m: MediaSummary) => ReactNode;
  keepWatched?: boolean;
}) {
  const sentinel = useRef<HTMLDivElement>(null);
  const hideWatched = useWatchedFilter();
  const items = keepWatched ? all : hideWatched(all);
  useEffect(() => {
    if (!hasMore || !loadMore || !sentinel.current) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && loadMore(), { rootMargin: "600px" });
    io.observe(sentinel.current);
    return () => io.disconnect();
  }, [hasMore, loadMore, items.length]);
  if (!loading && !items.length) return typeof empty === "string" || !empty ? <p className="wl-empty">{empty ?? "Nothing here."}</p> : <>{empty}</>;
  // De-duplicate: TMDB pages occasionally repeat a title across page boundaries.
  const seen = new Set<string>();
  const unique = items.filter((m) => {
    const k = `${m.mediaType}:${m.id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return (
    <>
      <div className="wl-grid">
        {unique.map((m) => (
          <MediaCard key={`${m.mediaType}:${m.id}`} media={m} subtitle={subtitle?.(m)} corner={corner?.(m)} />
        ))}
        {loading && Array.from({ length: unique.length ? 6 : 12 }, (_, i) => <CardSkeleton key={`s${i}`} />)}
      </div>
      {hasMore && <div ref={sentinel} className="wl-sentinel" aria-hidden />}
    </>
  );
}

/* -------------------------------------------------------- where to watch */

/** Provider logos, each titled with its name. */
export function ProviderLogos({ providers, size = 32 }: { providers: { id: number; name: string; logoPath: string | null }[]; size?: number }) {
  const img = useImg();
  return (
    <span className="wl-providers">
      {providers.map((p) => {
        const src = img(p.logoPath, "w92");
        return (
          <span key={p.id} className="wl-provider" title={p.name} style={{ width: size, height: size }}>
            {src ? <img src={src} alt={p.name} loading="lazy" /> : <span>{p.name.slice(0, 2)}</span>}
          </span>
        );
      })}
    </span>
  );
}

/** Watched vs aired episodes on a poster: one solid bar (the title page shows each episode). */
export function EpisodeProgress({ watched, aired }: { watched: number; aired: number }) {
  return (
    <span className="wl-card__progress" role="img" aria-label={`${watched} of ${aired} episodes`}>
      <span style={{ width: `${Math.min(1, watched / aired) * 100}%` }} />
    </span>
  );
}

/* ------------------------------------------------------------ grid size */

const SIZE_ICON: Record<string, ReactNode> = {
  s: (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
      {[1, 5.5, 10].flatMap((x) => [1, 5.5, 10].map((y) => <rect key={`${x}-${y}`} x={x} y={y} width="3" height="3" rx="0.5" fill="currentColor" />))}
    </svg>
  ),
  m: (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
      {[1, 7.5].flatMap((x) => [1, 7.5].map((y) => <rect key={`${x}-${y}`} x={x} y={y} width="5.5" height="5.5" rx="0.75" fill="currentColor" />))}
    </svg>
  ),
  l: (
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
      <rect x="1" y="1" width="12" height="12" rx="1" fill="currentColor" />
    </svg>
  ),
};
const SIZE_NAME = { s: "Small posters", m: "Medium posters", l: "Large posters" } as const;

/** Small / medium / large posters (saved in the person's Watchlist prefs). */
export function GridSizeControl({ value, onChange, disabled }: { value: "s" | "m" | "l"; onChange: (v: "s" | "m" | "l") => void; disabled?: boolean }) {
  return (
    <div className="wl-sizes" role="radiogroup" aria-label="Poster size">
      {(["s", "m", "l"] as const).map((k) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} title={SIZE_NAME[k]} aria-label={SIZE_NAME[k]} disabled={disabled} onClick={() => onChange(k)}>
          {SIZE_ICON[k]}
        </button>
      ))}
    </div>
  );
}
