import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, type ConnectionDef, type ConnectionStatus, type CortexModule, type ModuleBackup, type ModuleViewProps, type WidgetDef, type WidgetProps } from "@cortex/core";
import type { IntegrationsState } from "../shared/integrations";
import { useLibrary } from "./data";

/*
 * Watchlist: movies and TV from TMDB (one instance key, kept on the server),
 * quick add from any poster, episode tracking, stats, custom lists. Views and
 * widgets are lazy so Home stays light.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.WatchlistSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.WatchlistPage })));
const LazySettings = lazy(() => import("./settings").then((m) => ({ default: m.WatchlistSettings })));
const conn = () => import("./connections");
const LazyTmdb = lazy(() => conn().then((m) => ({ default: m.TmdbConnection })));
const LazyJellyfin = lazy(() => conn().then((m) => ({ default: m.JellyfinConnection })));
const LazyPlex = lazy(() => conn().then((m) => ({ default: m.PlexConnection })));
const LazySeerr = lazy(() => conn().then((m) => ({ default: m.SeerrConnection })));

function withSuspense<P extends object>(C: ComponentType<P>, fallback: ReactNode = null) {
  return (props: P) => (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}

type W = typeof import("./widgets");
const L = (name: keyof W) => lazy(() => import("./widgets").then((m) => ({ default: m[name] as ComponentType<WidgetProps> })));

const widgets: WidgetDef[] = [
  { type: "watchlist.continue", label: "Continue watching", description: "Shows you're part-way through, with progress.", keywords: ["tv", "posters", "watching"], icon: "film", defaultSize: { w: 6, h: 3 }, minSize: { w: 2, h: 1 }, preview: "posters", defaultConfig: {}, Component: L("ContinueWidget"), ConfigForm: L("ContinueConfig") },
  { type: "watchlist.upnext", label: "Up next", description: "Your queue of what to watch next, in order.", keywords: ["queue", "posters", "tv", "movies"], icon: "list", defaultSize: { w: 6, h: 3 }, minSize: { w: 2, h: 1 }, preview: "posters", defaultConfig: {}, Component: L("UpNextWidget"), ConfigForm: L("UpNextConfig") },
  { type: "watchlist.queue", label: "Watchlist", description: "Titles saved to watch later.", keywords: ["posters", "movies", "tv", "later"], icon: "bookmark", defaultSize: { w: 6, h: 3 }, minSize: { w: 2, h: 1 }, preview: "posters", defaultConfig: {}, Component: L("QueueWidget"), ConfigForm: L("QueueConfig") },
  { type: "watchlist.upcoming", label: "Upcoming episodes", description: "New episodes of the shows you follow, by air date.", keywords: ["tv", "releases", "schedule", "air"], icon: "tv", defaultSize: { w: 4, h: 3 }, minSize: { w: 2, h: 2 }, preview: "list", defaultConfig: {}, Component: L("UpcomingWidget"), ConfigForm: L("UpcomingConfig") },
  { type: "watchlist.stats", label: "Watch time", description: "Hours watched this week, year or all time.", keywords: ["stats", "hours", "episodes"], icon: "clock", defaultSize: { w: 3, h: 2 }, minSize: { w: 2, h: 1 }, preview: "live", defaultConfig: { period: "week" }, Component: L("StatsWidget"), ConfigForm: L("StatsConfig") },
];

interface WatchlistBackup {
  entries?: unknown[];
  events?: unknown[];
  lists?: unknown[];
  items?: unknown[];
}

const backup: ModuleBackup = {
  useBackup: () => {
    const lib = useLibrary();
    const qc = useQueryClient();
    return {
      ready: lib.isSuccess,
      summary: lib.data ? `${lib.data.entries.length} titles · ${lib.data.lists.length} lists` : "",
      exportData: () => api<WatchlistBackup>("/watchlist/backup"),
      importData: async (data, mode) => {
        await api("/watchlist/backup", { method: "POST", json: { mode, data } });
        await qc.invalidateQueries({ queryKey: ["watchlist"] });
      },
    };
  },
  describe: (data) => {
    const d = data as WatchlistBackup;
    return `${d?.entries?.length ?? 0} titles · ${d?.events?.length ?? 0} watches`;
  },
};

/* Status for Settings → Connections: the same queries (and cache) as the pages. */
const useTmdbConfig = () => useQuery({ queryKey: ["watchlist", "config"], queryFn: () => api<{ configured: boolean; fromEnv?: boolean }>("/watchlist/config"), staleTime: 5 * 60_000 });
const useServers = () => useQuery({ queryKey: ["watchlist", "integrations"], queryFn: () => api<IntegrationsState>("/watchlist/integrations"), staleTime: 60_000 });
const SYNC_EVERY: Record<number, string> = { 15: "every 15 min", 60: "hourly", 360: "every 6 h", 1440: "daily" };

const connections: ConnectionDef[] = [
  {
    id: "watchlist.tmdb",
    name: "TMDB",
    category: "media",
    icon: "film",
    description: "Titles, posters and episode data for Watchlist. One key serves everyone.",
    keywords: ["the movie database", "watchlist", "api key"],
    adminOnly: true,
    Component: withSuspense(LazyTmdb),
    useStatus: (): ConnectionStatus | undefined => {
      const c = useTmdbConfig().data;
      return c && { connected: c.configured, detail: c.fromEnv ? "Set by the server" : undefined };
    },
  },
  {
    id: "watchlist.jellyfin",
    name: "Jellyfin",
    category: "media",
    icon: "tv",
    description: "Marks what you watch on Jellyfin as watched in Watchlist.",
    keywords: ["media server", "sync"],
    Component: withSuspense(LazyJellyfin),
    useStatus: (): ConnectionStatus | undefined => {
      const j = useServers().data;
      if (!j) return undefined;
      const f = j.jellyfin;
      if (!f) return { connected: false };
      if (f.lastError) return { connected: true, problem: true, detail: f.lastError };
      return { connected: true, detail: f.enabled ? `Syncing ${SYNC_EVERY[f.intervalMinutes] ?? "regularly"}` : "Sync paused" };
    },
  },
  {
    id: "watchlist.plex",
    name: "Plex",
    category: "media",
    icon: "play",
    description: "Imports what you've watched on Plex, including a friend's server.",
    keywords: ["media server", "import"],
    Component: withSuspense(LazyPlex),
    useStatus: (): ConnectionStatus | undefined => {
      const j = useServers().data;
      return j && { connected: !!j.plex, detail: j.plex ? `Imported from ${j.plex.serverName || "Plex"}` : undefined };
    },
  },
  {
    id: "watchlist.seerr",
    name: "Seerr",
    category: "media",
    icon: "download",
    description: "Requests titles on Jellyseerr or Overseerr when you add them to your watchlist.",
    keywords: ["jellyseerr", "overseerr", "requests"],
    Component: withSuspense(LazySeerr),
    useStatus: (): ConnectionStatus | undefined => {
      const j = useServers().data;
      if (!j) return undefined;
      const r = j.seerr;
      if (!r) return { connected: false };
      if (r.lastError) return { connected: true, problem: true, detail: r.lastError };
      return { connected: true, detail: r.autoRequest ? "Requests automatically" : "Request button only" };
    },
  },
];

export const watchlistModule: CortexModule = {
  id: "watchlist",
  places: [
    { to: "/watchlist/movies", label: "Movies" },
    { to: "/watchlist/tv", label: "TV shows" },
    { to: "/watchlist/anime", label: "Anime" },
    { to: "/watchlist/discover", label: "Discover" },
    { to: "/watchlist/stats", label: "Stats" },
    { to: "/watchlist/queue", label: "Up next" },
    { to: "/watchlist/library", label: "Library" },
    { to: "/watchlist/lists", label: "Lists" },
  ],
  name: "Watchlist",
  icon: "film",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Watchlist"]} />),
  widgets,
  backup,
  settings: [
    { id: "tmdb", label: "Watchlist", icon: "film", Component: withSuspense(LazySettings, <PageFrame crumbs={["Settings", "Watchlist"]} />) },
  ],
  connections,
};
