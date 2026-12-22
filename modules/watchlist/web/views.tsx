import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { api, PageFrame, useRouter, type Crumb, type ModuleViewProps } from "@cortex/core";
import { dateLocale, Button, Grid, Icon, Input, Panel, Sidebar } from "@cortex/ui";
import { useQueryClient } from "@tanstack/react-query";
import "./watchlist.css";
import { isContinuing, LANGUAGES, STATUS_LABELS, type MediaSummary } from "../shared/types";
import { BASE, entryToMedia, MediaRow, PeekModal, Popover, QuickAddMenu, titlePath, useImg, year } from "./components";
import { useConfig, useDebounced, useDetails, useEntryMap, useFirstPage, useLibrary, usePrefs, useQueue, useQuickSearch, useRecommended, useUpcoming, useWatchedFilter } from "./data";
import { CollectionPage, KeywordPage } from "./collection";
import { fmtRuntime } from "./format";
import { ListPage, ListsPage } from "./lists";
import { TrailerModal } from "./player";
import { TrailerRow } from "./trailers";
import { AnimePage, BrowsePage, SearchPage } from "./browse";
import { DetailPage } from "./detail";
import { DiscoverPage } from "./discover";
import { ImportPage } from "./import";
import { LibraryPage, StatsPage } from "./library";
import { PersonPage } from "./person";
import { QueuePage } from "./queue";

const NAV = [
  { id: "/", label: "Home", icon: "home" as const },
  { id: "/search", label: "Search", icon: "search" as const },
  { id: "/movies", label: "Movies", icon: "film" as const },
  { id: "/tv", label: "TV shows", icon: "grid" as const },
  { id: "/anime", label: "Anime", icon: "bolt" as const },
  { id: "/discover", label: "Discover", icon: "pulse" as const },
  { id: "/stats", label: "Stats", icon: "clock" as const },
];

export function WatchlistSidebar({ subpath }: ModuleViewProps) {
  const { navigate, search } = useRouter();
  const lib = useLibrary();
  const entries = lib.data?.entries ?? [];
  const count = (s: string) => entries.filter((e) => e.status === s).length;
  const status = new URLSearchParams(search).get("status");
  const active = subpath.startsWith("/lists")
    ? "/lists"
    : subpath === "/library" && status
      ? `/library?status=${status}`
      : subpath === "/queue"
        ? "/queue"
        : (NAV.find((n) => n.id !== "/" && subpath === n.id)?.id ?? (/^\/(library|collection|keyword|(movie|tv|person)\/\d+)/.test(subpath) ? "" : "/"));
  return (
    <Sidebar
      title="Watchlist"
      sections={[
        { items: NAV },
        {
          label: "Library",
          items: [
            { id: "/queue", label: "Up next", count: entries.filter((e) => e.queuePos !== null).length },
            { id: "/library?status=watching", label: "Watching", count: count("watching") },
            { id: "/library?status=watchlist", label: "Watchlist", count: count("watchlist") },
            { id: "/library?status=completed", label: "Watched", count: count("completed") },
            ...(count("dropped") ? [{ id: "/library?status=dropped", label: "Stopped", count: count("dropped") }] : []),
            { id: "/lists", label: "Lists", count: lib.data?.lists.length ?? 0 },
          ],
        },
      ]}
      active={active}
      onSelect={(id) => navigate(id === "/" ? BASE : BASE + id)}
    />
  );
}

/** Topbar search box shared by every Watchlist page: live results while typing, Enter for the full search. */
export function SearchBox() {
  const { navigate } = useRouter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const box = useRef<HTMLFormElement>(null);
  const dq = useDebounced(q.trim(), 250);
  const results = useQuickSearch(dq);
  const items = q.trim().length >= 2 ? (results.data?.results ?? []).slice(0, 6) : [];
  const img = useImg();
  const entries = useEntryMap();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);
  useEffect(() => setActive(-1), [dq]);

  const go = (to: string) => {
    setOpen(false);
    setQ("");
    navigate(to);
  };
  const showAll = () => go(`${BASE}/search?q=${encodeURIComponent(q.trim())}`);

  return (
    <form
      ref={box}
      className="wl-searchbox"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (active >= 0 && items[active]) go(titlePath(items[active]));
        else if (q.trim()) showAll();
      }}
    >
      <Input
        icon="search"
        placeholder="Search movies & TV"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(items.length - 1, i + 1));
          }
          if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(-1, i - 1));
          }
        }}
        aria-label="Search movies and TV"
        role="combobox"
        aria-expanded={open && q.trim().length >= 2}
        aria-controls="wl-search-results"
        aria-activedescendant={active >= 0 ? `wl-sr-${active}` : undefined}
        autoComplete="off"
      />
      {open && q.trim().length >= 2 && (
        <div className="wl-sr" id="wl-search-results" role="listbox" aria-label="Search results">
          {items.map((m, i) => {
            const src = img(m.posterPath, "w92");
            const entry = entries.get(`${m.mediaType}:${m.id}`);
            return (
              <button
                key={`${m.mediaType}:${m.id}`}
                id={`wl-sr-${i}`}
                type="button"
                role="option"
                aria-selected={i === active}
                className={`wl-sr__item${i === active ? " is-active" : ""}`}
                onMouseEnter={() => setActive(i)}
                onClick={() => go(titlePath(m))}
              >
                <span className="wl-sr__thumb">{src ? <img src={src} alt="" /> : <Icon name="film" size={14} />}</span>
                <span className="wl-sr__text">
                  <span className="wl-sr__title">{m.title}</span>
                  <span className="wl-sr__meta">
                    {m.mediaType === "movie" ? "Movie" : "TV"}
                    {year(m.releaseDate) && ` · ${year(m.releaseDate)}`}
                    {entry && ` · ${STATUS_LABELS[entry.status]}`}
                  </span>
                </span>
              </button>
            );
          })}
          {!items.length && <p className="wl-sr__empty">{results.isFetching || dq !== q.trim() ? "Searching…" : `No matches for “${q.trim()}”.`}</p>}
          <button type="button" className="wl-sr__all" onClick={showAll}>
            <Icon name="search" size={14} />
            <span>All results for “{q.trim()}”</span>
          </button>
        </div>
      )}
    </form>
  );
}

/** The feed filter menu: hide watched or watchlist titles, hide titles in other languages. */
export function FeedFilters() {
  const { navigate } = useRouter();
  const { prefs, setPrefs, loaded } = usePrefs();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const active = (prefs.hideWatched ? 1 : 0) + (prefs.hideWatchlist ? 1 : 0) + (prefs.hideForeign ? 1 : 0);
  const langs = prefs.languages.map((c) => LANGUAGES.find((l) => l.code === c)?.name ?? c).join(", ") || "none chosen";
  const row = (on: boolean, label: string, hint: string, flip: () => void) => (
    <button type="button" role="menuitemcheckbox" aria-checked={on} className="wl-pop__item wl-pop__item--tall" onClick={flip}>
      <span className={`wl-check${on ? " is-on" : ""}`} aria-hidden>
        {on && <Icon name="check" size={10} strokeWidth={2.5} />}
      </span>
      <span className="wl-pop__text">
        <span>{label}</span>
        <span className="wl-muted wl-small">{hint}</span>
      </span>
    </button>
  );
  return (
    <>
      <Button size="sm" variant={active ? "secondary" : "ghost"} icon="sliders" disabled={!loaded} aria-haspopup="menu" aria-expanded={!!anchor} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        {active ? `Filters · ${active}` : "Filters"}
      </Button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)}>
          {row(prefs.hideWatched, "Hide watched", "Titles you've watched stay out of feeds", () => setPrefs({ hideWatched: !prefs.hideWatched }))}
          {row(!!prefs.hideWatchlist, "Hide watchlist", "Titles already on your watchlist stay out of feeds", () => setPrefs({ hideWatchlist: !prefs.hideWatchlist }))}
          {row(prefs.hideForeign, "Only my languages", langs, () => setPrefs({ hideForeign: !prefs.hideForeign }))}
          <div className="wl-pop__sep" />
          <button type="button" className="wl-pop__item wl-pop__item--muted" onClick={() => navigate("/settings/watchlist/tmdb")}>
            <Icon name="sliders" size={14} />
            <span>Languages and region…</span>
          </button>
        </Popover>
      )}
    </>
  );
}

export function Frame({ crumbs, children, title, subtitle, actions, feed }: { crumbs: Crumb[]; children: ReactNode; title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; feed?: boolean }) {
  const { prefs } = usePrefs();
  return (
    <PageFrame
      crumbs={crumbs}
      title={title}
      subtitle={subtitle}
      actions={
        <>
          {actions}
          {feed && <FeedFilters />}
          <SearchBox />
        </>
      }
    >
      <div className="wl-root" data-grid={prefs.gridSize ?? "m"}>
        {children}
      </div>
    </PageFrame>
  );
}

export function WatchlistPage({ subpath }: ModuleViewProps) {
  const config = useConfig();
  if (config.isError) return <PageFrame crumbs={["Watchlist"]} title="Couldn't load Watchlist" subtitle={String(config.error)} />;
  if (!config.data) return <PageFrame crumbs={["Watchlist"]} />;
  if (!config.data.configured) return <Setup canConfigure={config.data.canConfigure} />;
  const detail = /^\/(movie|tv)\/(\d+)/.exec(subpath);
  if (detail) return <DetailPage key={subpath} type={detail[1] as "movie" | "tv"} id={Number(detail[2])} />;
  const person = /^\/person\/(\d+)/.exec(subpath);
  if (person) return <PersonPage key={subpath} id={Number(person[1])} />;
  if (subpath.startsWith("/movies")) return <BrowsePage type="movie" />;
  if (subpath.startsWith("/tv")) return <BrowsePage type="tv" />;
  if (subpath.startsWith("/anime")) return <AnimePage />;
  if (subpath.startsWith("/search")) return <SearchPage />;
  if (/^\/lists\/[^/]+/.test(subpath)) return <ListPage key={subpath} id={decodeURIComponent(subpath.split("/")[2])} />;
  if (subpath.startsWith("/lists")) return <ListsPage />;
  const collection = /^\/collection\/(\d+)/.exec(subpath);
  if (collection) return <CollectionPage key={subpath} id={Number(collection[1])} />;
  const keyword = /^\/keyword\/(\d+)/.exec(subpath);
  if (keyword) return <KeywordPage key={subpath} id={Number(keyword[1])} />;
  if (subpath.startsWith("/library")) return <LibraryPage />;
  if (subpath.startsWith("/queue")) return <QueuePage />;
  if (subpath.startsWith("/stats")) return <StatsPage />;
  if (subpath.startsWith("/discover")) return <DiscoverPage />;
  if (subpath.startsWith("/import")) return <ImportPage />;
  return <Home />;
}

/* ------------------------------------------------------------------ setup */

export function TmdbKeyForm({ onSaved }: { onSaved?: () => void }) {
  const qc = useQueryClient();
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="wl-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api("/watchlist/config", { method: "PUT", json: { apiKey: key.trim() } });
          await qc.invalidateQueries({ queryKey: ["watchlist"] });
          setKey("");
          onSaved?.();
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Input label="TMDB API key or read access token" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} invalid={!!error} hint={error ?? "Stored encrypted on this server. It's never sent to browsers."} />
      <div>
        <Button type="submit" variant="primary" disabled={!key.trim() || busy}>
          {busy ? "Checking…" : "Save key"}
        </Button>
      </div>
    </form>
  );
}

function Setup({ canConfigure }: { canConfigure: boolean }) {
  return (
    <PageFrame crumbs={["Watchlist", "Set up"]} title="Set up Watchlist" subtitle="Watchlist uses The Movie Database (TMDB) for titles, posters and episode data.">
      <Grid>
        <Panel span={7} label="TMDB key" bracket>
          {canConfigure ? (
            <div className="wl-setup">
              <ol className="wl-steps">
                <li>
                  Create a free account at <a href="https://www.themoviedb.org/signup" target="_blank" rel="noreferrer">themoviedb.org</a>.
                </li>
                <li>
                  Open <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer">Settings → API</a> and copy the <strong>API Read Access Token</strong> (or the API key).
                </li>
                <li>Paste it below. One key serves everyone on this Cortex.</li>
              </ol>
              <TmdbKeyForm />
            </div>
          ) : (
            <p className="wl-help">Ask the person who runs this Cortex to add a TMDB key in Settings, Watchlist.</p>
          )}
        </Panel>
        <Panel span={5} label="About TMDB">
          <p className="wl-help">This product uses the TMDB API but is not endorsed or certified by TMDB. Posters load from TMDB's image servers.</p>
        </Panel>
      </Grid>
    </PageFrame>
  );
}

/* ------------------------------------------------------------------- home */

const HERO_SLIDES = 6;
const HERO_MS = 9000;

/**
 * The home banner: this week's trending titles, one at a time. The backdrop
 * is the 1280px rendition (not "original"), shown only once decoded so it
 * fades in instead of painting in strips, and the next slide's image is
 * fetched in advance so changing slides is instant.
 */
function Hero({ items, loading }: { items: MediaSummary[]; loading: boolean }) {
  const img = useImg();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const slides = items.filter((m) => m.backdropPath).slice(0, HERO_SLIDES);
  const media = slides[index % Math.max(1, slides.length)];
  const nextSlide = slides[(index + 1) % Math.max(1, slides.length)];

  useEffect(() => {
    if (paused || slides.length < 2 || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const t = setTimeout(() => setIndex((i) => (i + 1) % slides.length), HERO_MS);
    return () => clearTimeout(t);
  }, [index, paused, slides.length]);
  useEffect(() => {
    const src = nextSlide && img(nextSlide.backdropPath, "w1280");
    if (src) new Image().src = src;
  }, [nextSlide, img]);

  if (!media) return loading ? <section className="wl-hero is-skeleton" aria-hidden><div className="wl-hero__body"><span className="wl-skel wl-skel--line wl-skel--short" /><span className="wl-skel wl-hero__skel-title" /><span className="wl-skel wl-skel--line" /><span className="wl-skel wl-skel--line" /></div></section> : null;
  return (
    <section className="wl-hero" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)} aria-roledescription="carousel" aria-label="Trending this week">
      {slides.map((m, i) => (
        <HeroImage key={`${m.mediaType}:${m.id}`} src={img(m.backdropPath, "w1280")!} active={i === index % slides.length} eager={i === 0} />
      ))}
      <div className="wl-hero__shade" />
      <HeroBody key={`${media.mediaType}:${media.id}`} media={media} />
      {slides.length > 1 && (
        <div className="wl-hero__dots" role="tablist" aria-label="Slides">
          {slides.map((m, i) => (
            <button
              key={`${m.mediaType}:${m.id}`}
              type="button"
              role="tab"
              aria-selected={i === index % slides.length}
              aria-label={m.title}
              className="wl-hero__dot"
              style={{ "--wl-dur": `${HERO_MS}ms` } as CSSProperties}
              data-paused={paused || undefined}
              onClick={() => setIndex(i)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/** One backdrop; mounted only once it's the current slide or has been, then kept for instant returns. */
function HeroImage({ src, active, eager }: { src: string; active: boolean; eager: boolean }) {
  const [seen, setSeen] = useState(active);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (active) setSeen(true);
  }, [active]);
  if (!seen) return null;
  return (
    <img
      className={`wl-hero__img${active && loaded ? " is-on" : ""}`}
      src={src}
      alt=""
      decoding="async"
      // @ts-expect-error: fetchpriority is valid HTML; React 18's types don't know it yet.
      fetchpriority={eager ? "high" : "low"}
      ref={(el) => el?.complete && el.naturalWidth > 0 && !loaded && setLoaded(true)}
      onLoad={() => setLoaded(true)}
    />
  );
}

function HeroBody({ media }: { media: MediaSummary }) {
  const { navigate } = useRouter();
  const entry = useEntryMap().get(`${media.mediaType}:${media.id}`);
  const details = useDetails(media.mediaType, media.id).data;
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [peek, setPeek] = useState(false);
  const [trailer, setTrailer] = useState(false);
  const facts = [
    media.mediaType === "movie" ? "Movie" : "TV",
    year(media.releaseDate),
    details?.runtime ? (media.mediaType === "movie" ? fmtRuntime(details.runtime) : `${details.runtime} min episodes`) : null,
    details?.genres.slice(0, 2).map((g) => g.name).join(", ") || null,
  ].filter(Boolean);
  return (
    <div className="wl-hero__body">
      <span className="cx-label wl-hero__kicker">Trending this week</span>
      <h1 className="wl-hero__title">{media.title}</h1>
      <span className="wl-hero__facts">
        {media.rating > 0 && <span className="wl-score">★ {media.rating.toFixed(1)}</span>}
        {facts.join(" · ")}
      </span>
      <p className="wl-hero__overview">{media.overview}</p>
      <div className="wl-hero__actions">
        <Button variant="primary" onClick={() => navigate(titlePath(media))}>
          Details
        </Button>
        {details && details.videos.length > 0 && (
          <Button variant="secondary" icon="play" onClick={() => setTrailer(true)}>
            Trailer
          </Button>
        )}
        <Button variant="secondary" icon={entry ? "check" : "plus"} aria-haspopup="menu" onClick={(e) => setAnchor(e.currentTarget)}>
          {entry ? STATUS_LABELS[entry.status] : "Add"}
        </Button>
        <Button variant="ghost" icon="eye" aria-label={`Peek at ${media.title}`} title="Peek" onClick={() => setPeek(true)} />
      </div>
      {anchor && <QuickAddMenu media={media} entry={entry} anchor={anchor} onClose={() => setAnchor(null)} />}
      {peek && <PeekModal media={media} onClose={() => setPeek(false)} />}
      {trailer && details && <TrailerModal title={media.title} videos={details.videos} initial={details.trailerKey ?? undefined} onClose={() => setTrailer(false)} />}
    </div>
  );
}

function Home() {
  const lib = useLibrary();
  const hasLibrary = (lib.data?.entries.length ?? 0) > 0;
  const trending = useFirstPage(["trending"], "/watchlist/tmdb/trending");
  const popularMovies = useFirstPage(["list", "movie", "popular"], "/watchlist/tmdb/list/movie/popular?page=1");
  const popularTv = useFirstPage(["list", "tv", "popular"], "/watchlist/tmdb/list/tv/popular?page=1");
  const topRated = useFirstPage(["list", "movie", "top_rated"], "/watchlist/tmdb/list/movie/top_rated?page=1");
  const upcomingMovies = useFirstPage(["list", "movie", "upcoming"], "/watchlist/tmdb/list/movie/upcoming?page=1");
  const recommended = useRecommended(hasLibrary);
  const upcoming = useUpcoming(hasLibrary);
  const watching = lib.data?.entries.filter(isContinuing).map(entryToMedia);
  const queue = useQueue().map(entryToMedia);
  const visible = useWatchedFilter()(trending.data?.results ?? []);
  return (
    <Frame crumbs={["Watchlist"]} feed>
      <Hero items={visible} loading={trending.isPending} />
      {queue.length > 0 && <MediaRow title="Up next" items={queue} to={`${BASE}/queue`} keepWatched />}
      {watching && watching.length > 0 && <MediaRow title="Continue watching" items={watching} to={`${BASE}/library?status=watching`} />}
      {upcoming.data && upcoming.data.length > 0 && (
        <section className="wl-row">
          <header className="wl-row__head">
            <h2 className="cx-label">New episodes soon</h2>
          </header>
          <div className="wl-upcoming">
            {upcoming.data.slice(0, 8).map((u) => (
              <UpcomingCard key={u.tmdbId} item={u} />
            ))}
          </div>
        </section>
      )}
      <TrailerRow />
      {hasLibrary && <MediaRow title="Recommended for you" items={recommended.data} loading={recommended.isPending} />}
      <MediaRow title="Trending" items={trending.data?.results} loading={trending.isPending} to={`${BASE}/movies?category=trending`} />
      <MediaRow title="Popular movies" items={popularMovies.data?.results} loading={popularMovies.isPending} to={`${BASE}/movies`} />
      <MediaRow title="Popular TV" items={popularTv.data?.results} loading={popularTv.isPending} to={`${BASE}/tv`} />
      <MediaRow title="Top rated" items={topRated.data?.results} loading={topRated.isPending} to={`${BASE}/movies?category=top_rated`} />
      <MediaRow title="Coming soon" items={upcomingMovies.data?.results} loading={upcomingMovies.isPending} to={`${BASE}/movies?category=upcoming`} />
    </Frame>
  );
}

export function UpcomingCard({ item }: { item: { tmdbId: number; title: string; backdropPath: string | null; posterPath: string | null; next: { seasonNumber: number; episodeNumber: number; name: string; airDate: string } } }) {
  const { navigate } = useRouter();
  const img = useImg();
  const days = Math.round((Date.parse(`${item.next.airDate}T00:00:00`) - new Date(new Date().toDateString()).getTime()) / 86_400_000);
  const when = days <= 0 ? "Today" : days === 1 ? "Tomorrow" : days < 7 ? new Date(`${item.next.airDate}T00:00:00`).toLocaleDateString(dateLocale(), { weekday: "long" }) : new Date(`${item.next.airDate}T00:00:00`).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" });
  const src = img(item.backdropPath, "w780") ?? img(item.posterPath, "w342");
  return (
    <button type="button" className="wl-upcard" onClick={() => navigate(`${BASE}/tv/${item.tmdbId}`)}>
      <span className="wl-upcard__img">{src && <img src={src} alt="" loading="lazy" />}</span>
      <span className="wl-upcard__when">{when}</span>
      <span className="wl-upcard__title">{item.title}</span>
      <span className="wl-muted wl-small">
        S{item.next.seasonNumber} · E{item.next.episodeNumber}
        {item.next.name && !/^Episode \d+$/.test(item.next.name) ? ` · ${item.next.name}` : ""}
      </span>
    </button>
  );
}
