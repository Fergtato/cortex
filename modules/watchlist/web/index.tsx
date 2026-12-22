import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, type CortexModule, type ModuleBackup, type ModuleViewProps, type WidgetDef, type WidgetProps } from "@cortex/core";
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
const LazyMediaServers = lazy(() => import("./connections").then((m) => ({ default: m.MediaServersSettings })));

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

export const watchlistModule: CortexModule = {
  id: "watchlist",
  name: "Watchlist",
  icon: "film",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Watchlist"]} />),
  widgets,
  backup,
  settings: [
    { id: "tmdb", label: "Watchlist", icon: "film", Component: withSuspense(LazySettings, <PageFrame crumbs={["Settings", "Watchlist"]} />) },
    { id: "media-servers", label: "Media servers", icon: "tv", Component: withSuspense(LazyMediaServers, <PageFrame crumbs={["Settings", "Media servers"]} />) },
  ],
};
