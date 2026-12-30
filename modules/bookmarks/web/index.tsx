import { lazy, Suspense, useMemo, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, type ConnectionDef, type ConnectionStatus, type CortexModule, type EmbedProps, type ModuleBackup, type ModuleViewProps, type ShareDef, type WidgetDef, type WidgetProps } from "@cortex/core";
import { useLibrary, usePinterest } from "./data";
import { BOOKMARKS_ACTIONS } from "./actions";

/*
 * Bookmarks: save and organise everything from other apps and websites.
 * Links are read on the server (preview picture, site, kind), filed in
 * collections (many per item) and tags, and can be kept as local copies
 * (picture, readable page text, or the video via yt-dlp). Views, settings
 * and widgets are lazy chunks so Home stays light.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.BookmarksSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.BookmarksPage })));
const LazySettings = lazy(() => import("./settings").then((m) => ({ default: m.BookmarksSettings })));
const LazyPinterest = lazy(() => import("./pinterest").then((m) => ({ default: m.PinterestConnection })));
const LazyCard = lazy(() => import("./link").then((m) => ({ default: m.BookmarkCardEmbed })));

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
  { type: "bookmarks.recent", label: "Recent bookmarks", icon: "bookmark", defaultSize: { w: 4, h: 3 }, defaultConfig: {}, Component: L("RecentWidget") },
  { type: "bookmarks.category", label: "Bookmarks collection", icon: "folder", defaultSize: { w: 4, h: 3 }, defaultConfig: { categoryId: "" }, Component: L("CategoryWidget"), ConfigForm: L("CategoryConfig") },
];

interface BookmarksBackup {
  items?: unknown[];
  categories?: unknown[];
}

const backup: ModuleBackup = {
  useBackup: () => {
    const q = useLibrary();
    const qc = useQueryClient();
    return {
      ready: q.isSuccess,
      summary: q.data ? `${q.data.items.length} bookmarks · ${q.data.categories.length} collections` : "",
      exportData: () => api<BookmarksBackup>("/bookmarks/backup"),
      importData: async (data, mode) => {
        await api("/bookmarks/backup", { method: "POST", json: { mode, data } });
        await qc.invalidateQueries({ queryKey: ["bookmarks"] });
      },
    };
  },
  describe: (data) => {
    const d = data as BookmarksBackup;
    return `${d?.items?.length ?? 0} bookmarks · ${d?.categories?.length ?? 0} collections`;
  },
};

function usePinterestStatus(): ConnectionStatus | undefined {
  const s = usePinterest().data;
  if (!s) return undefined;
  if (!s.connected) return { connected: false, detail: s.configured ? "App saved, not signed in" : undefined };
  const sync = s.sync;
  if (sync.status === "failed") return { connected: true, detail: sync.error ?? "The last import failed", problem: true };
  const detail = sync.status === "running" ? `Importing · ${sync.added.toLocaleString()} new` : sync.status === "waiting" ? "Import waiting for Pinterest's rate limit" : s.username ? `@${s.username}` : "Connected";
  return { connected: true, detail };
}

const connections: ConnectionDef[] = [
  {
    id: "bookmarks.pinterest",
    name: "Pinterest",
    category: "social",
    icon: "pin",
    description: "Import your boards and pins into Bookmarks, a collection per board.",
    keywords: ["pins", "boards", "import", "bookmarks"],
    useStatus: usePinterestStatus,
    Component: withSuspense(LazyPinterest, null),
  },
];

/** What other apps (Projects) see of the library: enough to pick a bookmark. */
export interface BookmarkSummary {
  id: string;
  title: string;
  url: string;
  site: string;
  image: string | null;
  kind: string;
  savedAt: string;
}

function useSummaries(): BookmarkSummary[] | undefined {
  const items = useLibrary().data?.items;
  return useMemo(() => items?.map((b) => ({ id: b.id, title: b.title || b.host || "Untitled", url: b.url, site: b.site || b.host, image: b.image, kind: b.kind, savedAt: b.createdAt })), [items]);
}

const shares: ShareDef[] = [{ id: "bookmarks.items", useValue: useSummaries }];

export const bookmarksModule: CortexModule = {
  id: "bookmarks",
  places: [
    { to: "/bookmarks/inbox", label: "Inbox" },
    { to: "/bookmarks/later", label: "Read later" },
    { to: "/bookmarks/favourites", label: "Favourites" },
    { to: "/bookmarks/archive", label: "Archive" },
  ],
  name: "Bookmarks",
  icon: "bookmark",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Bookmarks"]} />),
  widgets,
  backup,
  connections,
  shares,
  actions: BOOKMARKS_ACTIONS,
  embeds: [{ type: "bookmarks.card", label: "Bookmark", Component: withSuspense<EmbedProps>(LazyCard, <div className="bm-embed-loading" />) }],
  settings: [{ id: "general", label: "Bookmarks", icon: "bookmark", Component: withSuspense(LazySettings, <PageFrame crumbs={["Settings", "Bookmarks"]} />) }],
};
