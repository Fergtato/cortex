import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, type CortexModule, type ModuleBackup, type ModuleViewProps, type WidgetDef, type WidgetProps } from "@cortex/core";
import { useLibrary } from "./data";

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

export const bookmarksModule: CortexModule = {
  id: "bookmarks",
  name: "Bookmarks",
  icon: "bookmark",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Bookmarks"]} />),
  widgets,
  backup,
  settings: [{ id: "general", label: "Bookmarks", icon: "bookmark", Component: withSuspense(LazySettings, <PageFrame crumbs={["Settings", "Bookmarks"]} />) }],
};
