import { useMemo } from "react";
import {
  boolConf,
  numConf,
  oneOf,
  SettingSegmented,
  SettingSelect,
  SettingToggle,
  useFitRows,
  useRouter,
  useWidgetChrome,
  useWidgetSize,
  WidgetEmpty,
  WidgetHeader,
  WidgetSkeleton,
  WidgetSparkline,
  WidgetStat,
  useWidgetTitle,
  type WidgetProps,
} from "@cortex/core";
import { dateLocale, Button } from "@cortex/ui";
import "./watchlist.css";
import "./widgets.css";
import { isContinuing, type LibraryEntry } from "../shared/types";
import { entryToMedia, Poster, titlePath } from "./components";
import { useConfig, useLibrary, useStats, useUpcoming } from "./data";

/*
 * Watchlist widgets for Home dashboards. Poster widgets fill their box with
 * as many whole posters as fit (never a scrollbar); a list layout suits
 * narrow boxes. Library widgets work without a TMDB key (posters fall back
 * to titles); upcoming episodes need it.
 */

const SOURCES = ["continue", "queue", "watchlist"] as const;
type Source = (typeof SOURCES)[number];
const SOURCE_LABEL: Record<Source, string> = { continue: "Continue watching", queue: "Up next", watchlist: "Watchlist" };
const SOURCE_EMPTY: Record<Source, [string, string]> = {
  continue: ["Nothing in progress", "Shows you're part-way through appear here."],
  queue: ["Up next is empty", "Add titles to Up next from any poster's menu."],
  watchlist: ["Your watchlist is empty", "File titles to watch later from Discover or search."],
};
const POSTER_W = { s: 64, m: 92, l: 128 } as const;
const TYPES = ["all", "tv", "movie"] as const;

function entriesFor(entries: LibraryEntry[], source: Source, type: (typeof TYPES)[number]) {
  const list =
    source === "continue"
      ? entries.filter(isContinuing).sort((a, b) => (b.lastWatchedAt ?? b.updatedAt).localeCompare(a.lastWatchedAt ?? a.updatedAt))
      : source === "queue"
        ? entries.filter((e) => e.queuePos !== null).sort((a, b) => a.queuePos! - b.queuePos!)
        : entries.filter((e) => e.status === "watchlist").sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  return type === "all" ? list : list.filter((e) => e.mediaType === type);
}

function NotSetUp() {
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  return (
    <WidgetEmpty
      icon="film"
      title="Watchlist isn't set up"
      hint="It needs a TMDB key, added once in Watchlist."
      action={
        !preview && (
          <Button size="sm" onClick={() => navigate("/watchlist")}>
            Open Watchlist
          </Button>
        )
      }
    />
  );
}

function progress(e: LibraryEntry): string {
  if (e.mediaType === "movie") return e.releaseDate.slice(0, 4);
  if (e.airedEpisodes) return `${e.watchedCount}/${e.airedEpisodes}`;
  return e.watchedCount ? `${e.watchedCount} watched` : "TV";
}

function LibraryWidget({ widget, source: fixed }: WidgetProps & { source: Source }) {
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  const config = useConfig();
  const lib = useLibrary();
  const source = oneOf(widget.config, "source", [fixed, ...SOURCES.filter((s) => s !== fixed)] as const);
  const type = oneOf(widget.config, "type", TYPES);
  const layout = oneOf(widget.config, "layout", ["posters", "list"] as const);
  const size = oneOf(widget.config, "poster", ["m", "s", "l"] as const);
  const titles = boolConf(widget.config, "titles", false);
  const { width, height } = useWidgetSize();
  const showHead = useWidgetTitle("x") !== null;
  const items = useMemo(() => entriesFor(lib.data?.entries ?? [], source, type), [lib.data, source, type]);
  const rowsFit = useFitRows(48, 36, items.length, { fallback: 4 });
  if (!lib.data) return <WidgetSkeleton />;
  if (!items.length && config.data && !config.data.configured && !lib.data.entries.length) return <NotSetUp />;
  const [emptyTitle, emptyHint] = SOURCE_EMPTY[source];
  const open = (e: LibraryEntry) => !preview && navigate(titlePath(entryToMedia(e)));
  const header = <WidgetHeader title={SOURCE_LABEL[source]} to={source === "queue" ? "/watchlist/queue" : `/watchlist/library?status=${source === "continue" ? "watching" : "watchlist"}`} meta={items.length || undefined} />;
  if (!items.length)
    return (
      <>
        {header}
        <WidgetEmpty icon="film" title={emptyTitle} hint={emptyHint} />
      </>
    );

  if (layout === "list" || height < 120) {
    const shown = items.slice(0, rowsFit);
    return (
      <>
        {header}
        <div className="wg-rows">
          {shown.map((e, i) => (
            <button key={`${e.mediaType}:${e.tmdbId}`} type="button" className="wg-row wlw-row" onClick={() => open(e)}>
              {source === "queue" && <span className="wlw-num">{i + 1}</span>}
              <span className="wlw-thumb">
                <Poster path={e.posterPath} title="" size="w185" />
              </span>
              <span className="wg-row__main">{e.title}</span>
              <span className="wg-row__sub">{progress(e)}</span>
            </button>
          ))}
          {items.length > shown.length && <span className="wg-more">+{items.length - shown.length} more</span>}
        </div>
      </>
    );
  }

  // Posters: as many whole columns as fit at the chosen size, then whole rows.
  const pad = 32;
  const gap = 8;
  const availW = Math.max(0, (width || 480) - pad);
  const availH = Math.max(0, (height || 240) - (showHead ? 36 : 12) - 12);
  const cols = Math.max(1, Math.floor((availW + gap) / (POSTER_W[size] + gap)));
  const colW = (availW - gap * (cols - 1)) / cols;
  const cardH = colW * 1.5 + (titles ? 38 : 0);
  let rows = Math.max(1, Math.floor((availH + gap) / (cardH + gap)));
  // Too short for even one row at this width: shrink posters to the height.
  const fitW = cardH > availH ? Math.max(40, ((availH - (titles ? 38 : 0)) / 1.5) | 0) : colW;
  const realCols = cardH > availH ? Math.max(1, Math.floor((availW + gap) / (fitW + gap))) : cols;
  if (cardH > availH) rows = 1;
  const shown = items.slice(0, realCols * rows);
  return (
    <>
      {header}
      <div className="wlw-grid" style={{ gridTemplateColumns: `repeat(${realCols}, ${cardH > availH ? `${fitW}px` : "minmax(0, 1fr)"})` }}>
        {shown.map((e, i) => {
          const pct = e.mediaType === "tv" && e.airedEpisodes ? Math.min(100, (e.watchedCount / e.airedEpisodes) * 100) : null;
          return (
            <button key={`${e.mediaType}:${e.tmdbId}`} type="button" className="wlw-card" title={e.title} onClick={() => open(e)}>
              <span className="wlw-card__poster">
                <Poster path={e.posterPath} title={e.title} size={POSTER_W[size] > 100 ? "w342" : "w185"} />
                {source === "queue" && <span className="wlw-badge">{i + 1}</span>}
                {source === "continue" && pct !== null && (
                  <span className="wlw-progress" aria-label={`${Math.round(pct)}% watched`}>
                    <span style={{ width: `${pct}%` }} />
                  </span>
                )}
              </span>
              {titles && (
                <span className="wlw-card__text">
                  <span className="wlw-card__title">{e.title}</span>
                  <span className="wlw-card__sub">{progress(e)}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );
}

export const ContinueWidget = (p: WidgetProps) => <LibraryWidget {...p} source="continue" />;
export const QueueWidget = (p: WidgetProps) => <LibraryWidget {...p} source="watchlist" />;
export const UpNextWidget = (p: WidgetProps) => <LibraryWidget {...p} source="queue" />;

function libraryConfig(fixed: Source) {
  return function LibraryConfig({ widget, dash }: WidgetProps) {
    const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
    const layout = oneOf(widget.config, "layout", ["posters", "list"] as const);
    return (
      <>
        <SettingSelect label="Show" value={oneOf(widget.config, "source", [fixed, ...SOURCES.filter((s) => s !== fixed)] as const)} onChange={(v) => set({ source: v })} options={SOURCES.map((s) => ({ value: s, label: SOURCE_LABEL[s] }))} />
        <SettingSegmented label="Type" value={oneOf(widget.config, "type", TYPES)} onChange={(v) => set({ type: v })} options={[{ value: "all", label: "All" }, { value: "tv", label: "Shows" }, { value: "movie", label: "Movies" }]} />
        <SettingSegmented label="Layout" value={layout} onChange={(v) => set({ layout: v })} options={[{ value: "posters", label: "Posters" }, { value: "list", label: "List" }]} />
        {layout === "posters" && (
          <>
            <SettingSegmented label="Poster size" value={oneOf(widget.config, "poster", ["m", "s", "l"] as const)} onChange={(v) => set({ poster: v })} options={[{ value: "s", label: "Small" }, { value: "m", label: "Medium" }, { value: "l", label: "Large" }]} />
            <SettingToggle label="Titles under posters" checked={boolConf(widget.config, "titles", false)} onChange={(v) => set({ titles: v })} />
          </>
        )}
      </>
    );
  };
}

export const ContinueConfig = libraryConfig("continue");
export const QueueConfig = libraryConfig("watchlist");
export const UpNextConfig = libraryConfig("queue");

/* ------------------------------------------------------------ Upcoming */

function airLabel(date: string): string {
  const d = new Date(`${date}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((d.getTime() - today.getTime()) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days > 1 && days < 7) return d.toLocaleDateString(dateLocale(), { weekday: "long" });
  return d.toLocaleDateString(dateLocale(), { day: "numeric", month: "short" });
}

export function UpcomingWidget({ widget }: WidgetProps) {
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  const config = useConfig();
  const up = useUpcoming(!!config.data?.configured);
  const days = numConf(widget.config, "days", 0, 0, 365);
  const posters = boolConf(widget.config, "posters", true);
  const fit = useFitRows(posters ? 48 : 32, 36, up.data?.length ?? 0, { fallback: 6 });
  const limit = numConf(widget.config, "limit", 0, 0, 30);
  if (config.data && !config.data.configured) return <NotSetUp />;
  if (!up.data) return <WidgetSkeleton />;
  const until = days ? new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10) : "9999";
  const all = up.data.filter((u) => u.next.airDate <= until);
  const rows = all.slice(0, Math.min(fit, limit || Infinity));
  return (
    <>
      <WidgetHeader title="Upcoming episodes" to="/watchlist" meta={all.length || undefined} />
      {rows.length === 0 ? (
        <WidgetEmpty icon="tv" title="No new episodes" hint="Episodes of the shows you follow appear here before they air." />
      ) : (
        <div className="wg-rows">
          {rows.map((u) => (
            <button key={u.tmdbId} type="button" className={`wg-row wlw-row${posters ? "" : " wlw-row--plain"}`} onClick={() => !preview && navigate(`/watchlist/tv/${u.tmdbId}`)}>
              {posters && (
                <span className="wlw-thumb">
                  <Poster path={u.posterPath} title="" size="w185" />
                </span>
              )}
              <span className="wlw-row__text">
                <span className="wg-row__main">{u.title}</span>
                {posters && <span className="wlw-row__ep">S{u.next.seasonNumber} E{u.next.episodeNumber}{u.next.name ? ` · ${u.next.name}` : ""}</span>}
              </span>
              <span className="wg-row__sub wlw-air">{airLabel(u.next.airDate)}</span>
            </button>
          ))}
          {all.length > rows.length && <span className="wg-more">+{all.length - rows.length} more</span>}
        </div>
      )}
    </>
  );
}

export function UpcomingConfig({ widget, dash }: WidgetProps) {
  const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
  return (
    <>
      <SettingSegmented label="Within" value={String(numConf(widget.config, "days", 0, 0, 365))} onChange={(v) => set({ days: Number(v) })} options={[{ value: "7", label: "Week" }, { value: "30", label: "Month" }, { value: "0", label: "Any time" }]} />
      <SettingToggle label="Posters and episode names" checked={boolConf(widget.config, "posters", true)} onChange={(v) => set({ posters: v })} />
    </>
  );
}

/* --------------------------------------------------------------- Stats */

const PERIODS = ["week", "sixMonths", "year", "lifetime"] as const;
const PERIOD_LABEL = { week: "This week", sixMonths: "6 months", year: "This year", lifetime: "All time" } as const;

export function StatsWidget({ widget }: WidgetProps) {
  const stats = useStats();
  const period = oneOf(widget.config, "period", PERIODS);
  const measure = oneOf(widget.config, "measure", ["hours", "titles"] as const);
  const chart = boolConf(widget.config, "chart", false);
  const label = useWidgetTitle(`Watched · ${PERIOD_LABEL[period]}`);
  const { height } = useWidgetSize();
  if (!stats.data) return <WidgetSkeleton rows={2} />;
  const tv = stats.data.tv[period];
  const mv = stats.data.movie[period];
  const hours = Math.round((tv.minutes + mv.minutes) / 6) / 10;
  const monthly = stats.data.tv.monthly.map((m, i) => (m.minutes + (stats.data.movie.monthly[i]?.minutes ?? 0)) / 60);
  return (
    <WidgetStat
      label={label}
      value={measure === "hours" ? String(hours) : String(tv.count + mv.count)}
      unit={measure === "hours" ? (hours === 1 ? "hour" : "hours") : "watched"}
      foot={`${tv.count} episode${tv.count === 1 ? "" : "s"} · ${mv.count} movie${mv.count === 1 ? "" : "s"}`}
    >
      {chart && height > 140 && <WidgetSparkline values={monthly} baseline={0} />}
    </WidgetStat>
  );
}

export function StatsConfig({ widget, dash }: WidgetProps) {
  const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
  return (
    <>
      <SettingSelect label="Period" value={oneOf(widget.config, "period", PERIODS)} onChange={(v) => set({ period: v })} options={PERIODS.map((p) => ({ value: p, label: PERIOD_LABEL[p] }))} />
      <SettingSegmented label="Figure" value={oneOf(widget.config, "measure", ["hours", "titles"] as const)} onChange={(v) => set({ measure: v })} options={[{ value: "hours", label: "Hours" }, { value: "titles", label: "Watches" }]} />
      <SettingToggle label="Twelve-month line" checked={boolConf(widget.config, "chart", false)} onChange={(v) => set({ chart: v })} />
    </>
  );
}
