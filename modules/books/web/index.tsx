import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, type CortexModule, type ModuleBackup, type ModuleViewProps, type WidgetDef, type WidgetProps } from "@cortex/core";
import { useLibrary } from "./data";

/*
 * Books: like Watchlist, for reading. Search Open Library, file books as
 * want to read / reading / read / stopped, track pages and dates, and see
 * what you've read standing on shelves. Views and widgets are lazy.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.BooksSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.BooksPage })));

function withSuspense<P extends object>(C: ComponentType<P>, fallback: ReactNode = null) {
  return (props: P) => (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}

const LazySettings = lazy(() => import("./settings").then((m) => ({ default: m.BooksSettings })));

type W = typeof import("./widgets");
const L = (name: keyof W) => lazy(() => import("./widgets").then((m) => ({ default: m[name] as ComponentType<WidgetProps> })));

const widgets: WidgetDef[] = [
  { type: "books.reading", label: "Currently reading", description: "Books on the go with progress and a page box; or what's next, or recently read.", keywords: ["books", "progress", "covers", "want to read"], icon: "book", defaultSize: { w: 4, h: 3 }, minSize: { w: 2, h: 2 }, preview: "live", defaultConfig: {}, Component: L("ReadingWidget"), ConfigForm: L("ReadingConfig") },
  { type: "books.goal", label: "Reading goal", description: "Books finished this year against your goal.", keywords: ["books", "challenge", "year", "target"], icon: "flag", defaultSize: { w: 3, h: 2 }, minSize: { w: 2, h: 2 }, preview: "live", defaultConfig: { goal: 12 }, Component: L("GoalWidget"), ConfigForm: L("GoalConfig") },
];

interface BooksBackup {
  library?: unknown[];
  collections?: unknown[];
}

const backup: ModuleBackup = {
  useBackup: () => {
    const q = useLibrary();
    const qc = useQueryClient();
    return {
      ready: q.isSuccess,
      summary: q.data ? `${q.data.length} books` : "",
      exportData: () => api<BooksBackup>("/books/backup"),
      importData: async (data, mode) => {
        await api("/books/backup", { method: "POST", json: { mode, data } });
        await qc.invalidateQueries({ queryKey: ["books"] });
      },
    };
  },
  describe: (data) => {
    const d = data as BooksBackup;
    const sets = d?.collections?.length ?? 0;
    return `${d?.library?.length ?? 0} books${sets ? `, ${sets} ${sets === 1 ? "collection" : "collections"}` : ""}`;
  },
};

export const booksModule: CortexModule = {
  id: "books",
  places: [
    { to: "/books/shelves", label: "My library" },
    { to: "/books/collections", label: "Collections" },
  ],
  name: "Books",
  icon: "book",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Books"]} />),
  widgets,
  backup,
  settings: [{ id: "library", label: "Books", icon: "book", Component: withSuspense(LazySettings, <PageFrame crumbs={["Settings", "Books"]} />) }],
};
