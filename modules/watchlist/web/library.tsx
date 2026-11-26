import { useDialog, useRouter } from "@cortex/core";
import { BarChart, Button, Grid, Panel, RankedBars, Segmented, Stat } from "@cortex/ui";
import { isAnime, isCaughtUp, STATUS_LABELS, type LibraryEntry, type MediaType, type TrackStatus, type TypeStats } from "../shared/types";
import { BASE, entryToMedia, MediaGrid, Poster, titlePath } from "./components";
import { libApi, useGenreNames, useLibMutation, useLibrary, useStats, useUpcoming } from "./data";
import { Frame, UpcomingCard } from "./views";

const hours = (min: number) => (min >= 600 ? `${Math.round(min / 60)}` : (Math.round(min / 6) / 10).toString());
const monthShort = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString(undefined, { month: "short" });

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
                  <span className="wl-muted wl-small">{new Date(e.watchedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span>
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
const SORTS = {
  updated: { label: "Recently changed", cmp: (a: LibraryEntry, b: LibraryEntry) => time(b.updatedAt) - time(a.updatedAt) },
  added: { label: "Date added", cmp: (a: LibraryEntry, b: LibraryEntry) => time(b.addedAt) - time(a.addedAt) },
  watched: { label: "Last watched", cmp: (a: LibraryEntry, b: LibraryEntry) => time(b.lastWatchedAt) - time(a.lastWatchedAt) },
  title: { label: "Title A–Z", cmp: (a: LibraryEntry, b: LibraryEntry) => a.title.localeCompare(b.title) },
  release: { label: "Release date", cmp: (a: LibraryEntry, b: LibraryEntry) => (b.releaseDate || "").localeCompare(a.releaseDate || "") },
  rating: { label: "Your rating", cmp: (a: LibraryEntry, b: LibraryEntry) => (b.rating ?? -1) - (a.rating ?? -1) },
  runtime: { label: "Shortest first", cmp: (a: LibraryEntry, b: LibraryEntry) => a.runtime * (a.airedEpisodes ?? 1) - b.runtime * (b.airedEpisodes ?? 1) },
} satisfies Record<string, { label: string; cmp: (a: LibraryEntry, b: LibraryEntry) => number }>;
type SortKey = keyof typeof SORTS;

export function LibraryPage() {
  const { search, navigate } = useRouter();
  const dialog = useDialog();
  const lib = useLibrary();
  const upcoming = useUpcoming();
  const params = new URLSearchParams(search);
  const status = (params.get("status") as TrackStatus | null) ?? "watching";
  const shelf = (params.get("type") as Shelf | null) ?? "movie";
  const sort = (params.get("sort") as SortKey | null) ?? "updated";
  const go = (next: { status?: string; type?: string; sort?: string }) => {
    const p = new URLSearchParams({ status: next.status ?? status });
    const t = next.type ?? shelf;
    if (t !== "movie") p.set("type", t);
    const so = next.sort ?? sort;
    if (so !== "updated") p.set("sort", so);
    navigate(`${BASE}/library?${p}`, { replace: true });
  };
  const createList = useLibMutation((name: string) => libApi.createList(name));
  const entries = lib.data?.entries ?? [];
  const onShelf = entries.filter((e) => (shelf === "anime" ? isAnime(e) : e.mediaType === shelf && !isAnime(e)));
  const byKey = new Map(entries.map((e) => [`${e.mediaType}:${e.tmdbId}`, e]));
  const shelfEntries = onShelf.filter((e) => e.status === status).sort(SORTS[sort]?.cmp ?? SORTS.updated.cmp);
  // Watching: shows with every aired episode watched wait in their own section.
  const caughtUp = status === "watching" ? shelfEntries.filter(isCaughtUp).map(entryToMedia) : [];
  const shelfItems = (status === "watching" ? shelfEntries.filter((e) => !isCaughtUp(e)) : shelfEntries).map(entryToMedia);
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

  return (
    <Frame
      crumbs={["Watchlist", "Library"]}
      actions={
        <Button size="sm" variant="ghost" icon="arrow-down" onClick={() => navigate(`${BASE}/import`)}>
          Import from Plex
        </Button>
      }
    >
      <section className="wl-section">
        <header className="wl-row__head">
          <Segmented
            size="sm"
            aria-label="Status"
            options={(["watching", "watchlist", "completed", "dropped"] as TrackStatus[]).filter((s) => s !== "dropped" || counts(s) > 0 || status === "dropped").map((s) => ({ value: s, label: `${STATUS_LABELS[s]} ${counts(s)}` }))}
            value={status}
            onChange={(v) => go({ status: v })}
          />
          <Segmented
            size="sm"
            aria-label="Shelf type"
            options={[
              { value: "movie", label: "Movies" },
              { value: "tv", label: "TV" },
              { value: "anime", label: "Anime" },
            ]}
            value={shelf}
            onChange={(v) => go({ type: v })}
          />
          <label className="wl-sort">
            <span className="cx-label">Sort</span>
            <select className="wl-select" value={sort} onChange={(e) => go({ sort: e.target.value })} aria-label="Sort">
              {(Object.keys(SORTS) as SortKey[]).map((k) => (
                <option key={k} value={k}>
                  {SORTS[k].label}
                </option>
              ))}
            </select>
          </label>
        </header>
        <MediaGrid
          items={shelfItems}
          subtitle={subtitle}
          keepWatched
          empty={caughtUp.length ? "You're up to date with everything you're watching." : `Nothing on your ${STATUS_LABELS[status].toLowerCase()} shelf yet.`}
        />
      </section>

      {caughtUp.length > 0 && (
        <section className="wl-section">
          <header className="wl-row__head">
            <h2 className="cx-label">Caught up · {caughtUp.length}</h2>
            <span className="wl-muted wl-small wl-caught__hint">Every aired episode watched. Waiting for new ones.</span>
          </header>
          <MediaGrid items={caughtUp} subtitle={subtitle} keepWatched />
        </section>
      )}

      <section className="wl-section">
        <header className="wl-row__head">
          <h2 className="cx-label">Your lists</h2>
          <Button
            size="sm"
            variant="ghost"
            icon="plus"
            onClick={async () => {
              const name = await dialog.prompt("New list");
              if (name?.trim()) createList.mutate(name.trim());
            }}
          >
            New list
          </Button>
        </header>
        {lib.data?.lists.length ? (
          <div className="wl-lists">
            {lib.data.lists.map((l) => (
              <button key={l.id} type="button" className="wl-listcard" onClick={() => navigate(`${BASE}/lists/${l.id}`)}>
                <span className="wl-listcard__posters">
                  {l.items.slice(0, 4).map((i) => (
                    <Poster key={`${i.mediaType}:${i.tmdbId}`} path={i.posterPath} title={i.title} size="w185" />
                  ))}
                </span>
                <span className="wl-listcard__name">{l.name}</span>
                <span className="wl-muted wl-small">{l.items.length} titles</span>
              </button>
            ))}
          </div>
        ) : (
          <p className="wl-empty">No lists yet. Use the ⋯ button on any poster to start one.</p>
        )}
      </section>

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

export function ListPage({ id }: { id: string }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const lib = useLibrary();
  const list = lib.data?.lists.find((l) => l.id === id);
  const rename = useLibMutation((name: string) => libApi.renameList(id, name));
  const del = useLibMutation(() => libApi.deleteList(id));
  if (!lib.data) return <Frame crumbs={["Watchlist", "Lists"]}>{null}</Frame>;
  if (!list) return <Frame crumbs={["Watchlist", "Lists"]} title="List not found">{null}</Frame>;
  return (
    <Frame
      crumbs={["Watchlist", { label: "Lists", to: "/watchlist/library" }, list.name]}
      title={list.name}
      subtitle={`${list.items.length} titles`}
      actions={
        <>
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              const name = await dialog.prompt("Rename list", list.name);
              if (name?.trim()) rename.mutate(name.trim());
            }}
          >
            Rename
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={async () => {
              if (await dialog.confirm(`Delete the list "${list.name}"? The titles stay in your library.`, { confirmLabel: "Delete", danger: true })) {
                del.mutate(undefined, { onSuccess: () => navigate(`${BASE}/library`) });
              }
            }}
          >
            Delete list
          </Button>
        </>
      }
    >
      <MediaGrid items={list.items.map(entryToMedia)} keepWatched empty="This list is empty. Use the ⋯ button on any poster to add to it." />
    </Frame>
  );
}
