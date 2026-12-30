import { lazy, Suspense, useCallback, useMemo, useRef, type ComponentType, type ReactNode } from "react";
import { PageFrame, useRouter, type CortexModule, type EmbedProps, type ModuleViewProps } from "@cortex/core";
import { NavContext, StoreContext, type Nav } from "./context";
import { useStore } from "./store";
import { BASE, buildRouteTable } from "./routes";
import { LISTS_WIDGETS } from "./widgets";
import { SIMPLE_WIDGETS } from "./simple/widgets";
import { listsBackup } from "./backup";
import { LISTS_ACTIONS, LISTS_SHARES } from "./actions";

/*
 * Lists: simple to-do style lists (sections, dates, labels, repeats; rows on
 * the server) and advanced table-style lists (six views, formulas; moved
 * from Notes). The lists collection lives in the module Provider, so Notes
 * embeds and Home widgets can read it; the views are code-split.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.ListsSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.ListsPage })));
const LazyEmbed = lazy(() => import("./embed").then((m) => ({ default: m.ListEmbed })));

function withSuspense<P extends object>(C: ComponentType<P>, fallback: ReactNode = null) {
  return (props: P) => (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}

const ListsSidebar = withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />);
const ListsPage = withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Lists"]} />);
const ListEmbed = withSuspense<EmbedProps>(LazyEmbed, <div className="db-embed-empty">Loading list…</div>);

function ListsProvider({ children }: { children: ReactNode }) {
  const store = useStore();
  const { navigate } = useRouter();
  const data = store.snapshot().lists;
  const table = useMemo(() => buildRouteTable(data), [data]);
  const tableRef = useRef(table);
  tableRef.current = table;
  const pathOf = useCallback((id: string) => BASE + (tableRef.current.pathOf.get(id) ?? ""), []);
  const nav: Nav = useMemo(() => ({ openDatabase: (id) => navigate(pathOf(id)), pathOf }), [navigate, pathOf]);
  return (
    <StoreContext.Provider value={store}>
      <NavContext.Provider value={nav}>{children}</NavContext.Provider>
    </StoreContext.Provider>
  );
}

export const listsModule: CortexModule = {
  id: "lists",
  places: [
    { to: "/lists/today", label: "Due today" },
    { to: "/lists/upcoming", label: "Upcoming" },
    { to: "/lists/priority", label: "Priority" },
  ],
  name: "Lists",
  icon: "checklist",
  Provider: ListsProvider,
  Sidebar: ListsSidebar,
  Page: ListsPage,
  widgets: [...SIMPLE_WIDGETS, ...LISTS_WIDGETS],
  embeds: [{ type: "lists.list", label: "List", Component: ListEmbed }],
  actions: LISTS_ACTIONS,
  shares: LISTS_SHARES,
  backup: listsBackup,
};

export { useStoreContext as useListsStore } from "./context";
