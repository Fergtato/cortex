import { useQuery } from "@tanstack/react-query";
import { api, useRouter, type InstanceInfo } from "@cortex/core";
import { dateLocale, BarChart, Button, Grid, Icon, Panel, RankedBars, Segmented, Stat } from "hexium";
import { isAnime, isCaughtUp, LIBRARY_SORTS, STATUS_LABELS, type LibraryEntry, type MediaType, type TrackStatus, type TypeStats } from "../shared/types";
import { BASE, entryToMedia, MediaGrid, titlePath } from "./components";
import { useGenreNames, useLibrary, usePrefs, useStats, useUpcoming } from "./data";
import { GridSizePref, SortSelect, StreamFilterSelect, useStreaming, type StreamFilter } from "./shelf";
import { Frame, UpcomingCard } from "./views";

const hours = (min: number) => (min >= 600 ? `${Math.round(min / 60)}` : (Math.round(min / 6) / 10).toString());
const monthShort = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString(dateLocale(), { month: "short" });

type Period = { count: number; minutes: number };

/** Four period tiles, the monthly chart and top genres for one slice of the stats. */
function StatsBlock({ periods, monthly, genres, unit, chartLabel }: { periods: [string, Period, string][]; monthly: { month: string; minutes: number }[]; genres: { label: string; value: number }[]; unit?: string; chartLabel: string }) {
  const current = monthly[monthly.length - 1]?.month;
  return (
    <>
      {periods.map(([label, p, footer]) => (
        <Panel key={label} span={3} label={label}>
          <Stat value={hours(p.minutes)} unit="hours" footer={<span>{footer || `${p.count.toLocaleString()} ${unit}`}</span>} />
        </Panel>
      ))}
      <Panel span={8} label="Hours watched" meta="Last 12 months">
        <BarChart
          label={chartLabel}
          bars={monthly.map((m) => ({ key: m.month, label: monthShort(m.month), value: m.minutes / 60, highlight: m.month === current }))}
          format={(v) => `${hours(v * 60)} h`}
          formatTick={(v) => `${Math.round(v)}h`}
          height={180}
        />
      </Panel>
      <Panel span={4} label="Top genres">
        <RankedBars rows={genres.slice(0, 6).map((g) => ({ id: g.label, label: g.label, value: g.value }))} format={(v) => `${v}`} emptyText="Watch something to see your genres." />
      </Panel>
    </>
  );
}

const PERIODS = [
  ["This week", "week"],
  ["6 months", "sixMonths"],
  ["This year", "year"],
  ["All time", "lifetime"],
] as const;

function TypeBlock({ s, kind }: { s: TypeStats; kind: MediaType }) {
  const names = useGenreNames();
  const unit = kind === "movie" ? "movies" : "episodes";
  return (
    <StatsBlock
      periods={PERIODS.map(([label, k]) => [label, s[k], ""] as [string, Period, string])}
      unit={unit}
      monthly={s.monthly}
      genres={s.topGenres.map((g) => ({ label: names.get(g.id) ?? `Genre ${g.id}`, value: g.count }))}
      chartLabel={`Hours of ${kind === "movie" ? "movies" : "TV"} watched per month`}
    />
  );
}

/** One page: everything together first, then TV and movies on their own. */
export function StatsPage() {
  const { navigate } = useRouter();
  const stats = useStats();
  const names = useGenreNames();
  const s = stats.data;
  const both = s
    ? {
        periods: PERIODS.map(([label, k]) => [label, { count: s.tv[k].count + s.movie[k].count, minutes: s.tv[k].minutes + s.movie[k].minutes }, `${s.tv[k].count.toLocaleString()} episodes · ${s.movie[k].count.toLocaleString()} movies`] as [string, Period, string]),
        monthly: s.tv.monthly.map((m, i) => ({ month: m.month, minutes: m.minutes + (s.movie.monthly[i]?.minutes ?? 0) })),
        // Movie and TV genre lists overlap by name ("Drama" is both); merge on the name.
        genres: (() => {
          const m = new Map<string, number>();
          for (const g of [...s.tv.topGenres, ...s.movie.topGenres]) {
            const n = names.get(g.id) ?? `Genre ${g.id}`;
            m.set(n, (m.get(n) ?? 0) + g.count);
          }
          return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value }));
        })(),
      }
    : null;
  const yearHours = s ? (s.tv.year.minutes + s.movie.year.minutes) / 60 : 0;
  return (
    <Frame crumbs={["Watchlist", "Stats"]}>
      {s && both && (
        <>
          <h2 className="cx-label wl-stats__head">Everything</h2>
          <Grid>
            <StatsBlock {...both} chartLabel="Hours of TV and movies watched per month" />
            <Panel span={3} label="Shows watched">
              <Stat value={String(s.tv.titles)} footer={<span>{s.tv.lifetime.count.toLocaleString()} episodes</span>} />
            </Panel>
            <Panel span={3} label="Movies watched">
              <Stat value={String(s.movie.titles)} footer={<span>{s.movie.lifetime.count.toLocaleString()} viewings</span>} />
            </Panel>
            <Panel span={3} label="Weekly average">
              <Stat value={hours((yearHours / 52) * 60)} unit="hours" footer={<span>Over the last year</span>} />
            </Panel>
            <Panel span={3} label="TV share">
              <Stat
                value={String(s.tv.lifetime.minutes + s.movie.lifetime.minutes ? Math.round((s.tv.lifetime.minutes / (s.tv.lifetime.minutes + s.movie.lifetime.minutes)) * 100) : 0)}
                unit="%"
                footer={<span>of all time watched</span>}
              />
            </Panel>
          </Grid>
          <h2 className="cx-label wl-stats__head">TV</h2>
          <Grid>
            <TypeBlock s={s.tv} kind="tv" />
          </Grid>
          <h2 className="cx-label wl-stats__head">Movies</h2>
          <Grid>
            <TypeBlock s={s.movie} kind="movie" />
          </Grid>
        </>
      )}
      <Grid>
        <Panel span={12} label="Recent activity" flush>
          {s?.recent.length ? (
            <ul className="wl-activity">
              {s.recent.slice(0, 20).map((e) => (
                <li key={e.id}>
                  <button type="button" className="wl-activity__title" onClick={() => navigate(titlePath({ mediaType: e.mediaType, id: e.tmdbId }))}>
                    {e.title}
                  </button>
                  <span className="wl-muted">{e.season !== null ? `S${e.season} E${e.episode}` : "Movie"}</span>
                  <span className="wl-muted wl-small">{new Date(e.watchedAt).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" })}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="wl-empty wl-pad">{s ? "Nothing watched yet." : "Loading…"}</p>
          )}
        </Panel>
      </Grid>
    </Frame>
  );
}

type Shelf = "movie" | "tv" | "anime";

const time = (s: string | null) => (s ? Date.parse(s) : 0);
/** Comparators for LIBRARY_SORTS (shared/types.ts lists them for Settings). */
const SORTS: Record<string, (a: LibraryEntry, b: LibraryEntry) => number> = {
  updated: (a, b) => time(b.updatedAt) - time(a.updatedAt),
  added: (a, b) => time(b.addedAt) - time(a.addedAt),
  watched: (a, b) => time(b.lastWatchedAt) - time(a.lastWatchedAt),
  title: (a, b) => a.title.localeCompare(b.title),
  release: (a, b) => (b.releaseDate || "").localeCompare(a.releaseDate || ""),
  rating: (a, b) => (b.rating ?? -1) - (a.rating ?? -1),
  runtime: (a, b) => a.runtime * (a.airedEpisodes ?? 1) - b.runtime * (b.airedEpisodes ?? 1),
};

export function LibraryPage() {
  const { search, navigate } = useRouter();
  const demo = !!useQuery({ queryKey: ["instance"], queryFn: () => api<InstanceInfo>("/instance") }).data?.demo;
  const { prefs } = usePrefs();
  const lib = useLibrary();
  const upcoming = useUpcoming();
  const params = new URLSearchParams(search);
  const defaultSort = prefs.defaultSort && SORTS[prefs.defaultSort] ? prefs.defaultSort : "updated";
  const status = (params.get("status") as TrackStatus | null) ?? "watching";
  const entries = lib.data?.entries ?? [];
  const onType = (t: Shelf) => entries.filter((e) => (t === "anime" ? isAnime(e) : e.mediaType === t && !isAnime(e)));
  // Without an explicit type, open the first shelf that has something with this status.
  const autoShelf = (["movie", "tv", "anime"] as Shelf[]).find((t) => onType(t).some((e) => e.status === status)) ?? "movie";
  const shelf = (params.get("type") as Shelf | null) ?? autoShelf;
  const sort = params.get("sort") && SORTS[params.get("sort")!] ? params.get("sort")! : defaultSort;
  const stream = (params.get("stream") as StreamFilter | null) ?? "all";
  const go = (next: { status?: string; type?: string; sort?: string; stream?: string }) => {
    const p = new URLSearchParams({ status: next.status ?? status });
    const t = next.type ?? shelf;
    if (next.status === undefined || next.type !== undefined) p.set("type", t);
    const so = next.sort ?? sort;
    if (so !== defaultSort) p.set("sort", so);
    const st = next.stream ?? stream;
    if (st !== "all") p.set("stream", st);
    navigate(`${BASE}/library?${p}`, { replace: true });
  };
  const onShelf = onType(shelf);
  const byKey = new Map(entries.map((e) => [`${e.mediaType}:${e.tmdbId}`, e]));
  const shelfEntries = onShelf.filter((e) => e.status === status).sort(SORTS[sort] ?? SORTS.updated);
  const streaming = useStreaming(shelfEntries.map(entryToMedia), stream);
  const visible = new Set(streaming.items.map((m) => `${m.mediaType}:${m.id}`));
  const shown = shelfEntries.filter((e) => visible.has(`${e.mediaType}:${e.tmdbId}`));
  // Watching: shows with every aired episode watched wait in their own section.
  const caughtUp = status === "watching" ? shown.filter(isCaughtUp).map(entryToMedia) : [];
  const shelfItems = (status === "watching" ? shown.filter((e) => !isCaughtUp(e)) : shown).map(entryToMedia);
  const subtitle = (m: { mediaType: string; id: number; releaseDate: string }) => {
    const e = byKey.get(`${m.mediaType}:${m.id}`);
    if (!e) return undefined;
    const bits = [m.releaseDate ? m.releaseDate.slice(0, 4) : "TBA"];
    if (isCaughtUp(e)) bits.push("Caught up");
    else if (e.mediaType === "tv" && e.airedEpisodes && e.status !== "watchlist") bits.push(`${e.watchedCount}/${e.airedEpisodes}`);
    if (e.rating) bits.push(`★ ${e.rating}`);
    return bits.join(" · ");
  };
  const counts = (s: TrackStatus) => onShelf.filter((e) => e.status === s).length;
  const emptyText =
    stream !== "all" && shelfEntries.length
      ? stream === "on"
        ? `Nothing on this shelf is streaming in ${streaming.region}.`
        : `Everything on this shelf is streaming in ${streaming.region}.`
      : caughtUp.length
        ? "You're up to date with everything you're watching."
        : (
            <div className="wl-blank">
              <Icon name={status === "completed" ? "check" : status === "watching" ? "play" : "bookmark"} size={20} />
              <strong>Nothing on your {STATUS_LABELS[status].toLowerCase()} shelf yet</strong>
              <p>{status === "watchlist" ? "Use the status buttons on any poster or title page to save things for later." : "Titles you mark from a poster or title page land here."}</p>
              <Button size="sm" variant="secondary" icon="pulse" onClick={() => navigate(`${BASE}/discover`)}>
                Discover something
              </Button>
            </div>
          );

  return (
    <Frame
      crumbs={["Watchlist", "Library"]}
      actions={
        demo ? undefined : (
          <Button size="sm" variant="ghost" icon="arrow-down" onClick={() => navigate(`${BASE}/import`)}>
            Import from Plex
          </Button>
        )
      }
    >
      <section className="wl-section">
        <div className="wl-shelfbar">
          <Segmented
            size="sm"
            fold="always" aria-label="Status"
            options={(["watching", "watchlist", "completed", "dropped"] as TrackStatus[])
              .filter((s) => s !== "dropped" || counts(s) > 0 || status === "dropped")
              .map((s) => ({ value: s, label: <>{STATUS_LABELS[s]} <span className="wl-seg-count">{counts(s)}</span></> }))}
            value={status}
            onChange={(v) => go({ status: v })}
          />
          <Segmented
            size="sm"
            fold="always" aria-label="Shelf type"
            options={[
              { value: "movie", label: "Movies" },
              { value: "tv", label: "TV" },
              { value: "anime", label: "Anime" },
            ]}
            value={shelf}
            onChange={(v) => go({ type: v })}
          />
          <span className="wl-shelfbar__end">
            <SortSelect value={sort} options={LIBRARY_SORTS} onChange={(v) => go({ sort: v })} />
            <StreamFilterSelect value={stream} onChange={(v) => go({ stream: v })} region={streaming.region} />
            <GridSizePref />
          </span>
        </div>
        <MediaGrid items={shelfItems} subtitle={subtitle} corner={streaming.corner} loading={!lib.data || streaming.loading} keepWatched empty={emptyText} />
      </section>

      {caughtUp.length > 0 && (
        <section className="wl-section">
          <header className="wl-row__head">
            <h2 className="cx-label">
              Caught up<span className="wl-row__meta">{caughtUp.length}</span>
            </h2>
            <span className="wl-muted wl-small wl-caught__hint">Every aired episode watched. Waiting for new ones.</span>
          </header>
          <MediaGrid items={caughtUp} subtitle={subtitle} corner={streaming.corner} keepWatched />
        </section>
      )}

      {upcoming.data && upcoming.data.length > 0 && (
        <section className="wl-section">
          <header className="wl-row__head">
            <h2 className="cx-label">Upcoming episodes</h2>
          </header>
          <div className="wl-upcoming">
            {upcoming.data.map((u) => (
              <UpcomingCard key={u.tmdbId} item={u} />
            ))}
          </div>
        </section>
      )}
    </Frame>
  );
}
