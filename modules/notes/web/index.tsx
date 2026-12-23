import { lazy, Suspense, useMemo, useRef, type ComponentType, type ReactNode } from "react";
import { PageFrame, useRouter, type CortexModule, type ModuleViewProps, type WidgetDef, type WidgetProps } from "@cortex/core";
import { NavContext, StoreContext, type Nav } from "./context";
import { useStore } from "./store";
import { buildPath, buildRouteTable, type Selection } from "./lib/routes";
import { BASE, LastSelection } from "./selection";
import { notesBackup } from "./backup";
import { NOTES_ACTIONS, NOTES_SHARES } from "./actions";

/*
 * Notes: rich-text, nestable pages, ported from Cortex v0. Lists (and their
 * widgets) moved to the Lists app; pages embed them through the "lists.list"
 * embed. The store lives in a module Provider so it stays loaded while you
 * use other apps. The views (editor, icon set) load on first visit.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.NotesSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.NotesPage })));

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
  { type: "notes.recent", label: "Recent notes", description: "Pages you edited or made lately, with their first line if you like.", keywords: ["pages", "notes", "recent", "documents"], icon: "note", defaultSize: { w: 4, h: 3 }, minSize: { w: 2, h: 2 }, preview: "live", defaultConfig: {}, Component: L("RecentNotesWidget"), ConfigForm: L("RecentNotesConfig") },
  { type: "notes.favourites", label: "Favourite notes", description: "Your starred pages, one click away.", keywords: ["pages", "pinned", "starred", "bookmarks"], icon: "star", defaultSize: { w: 3, h: 3 }, minSize: { w: 2, h: 2 }, preview: "list", defaultConfig: {}, Component: L("FavouriteNotesWidget"), ConfigForm: L("FavouriteNotesConfig") },
  { type: "notes.capture", label: "Quick note", description: "Jot something down: it becomes a new page, or goes at the end of one you choose.", keywords: ["capture", "inbox", "write", "journal", "scratchpad"], icon: "pencil", defaultSize: { w: 4, h: 2 }, minSize: { w: 2, h: 1 }, preview: "text", defaultConfig: {}, Component: L("CaptureWidget"), ConfigForm: L("CaptureConfig") },
];

const NotesSidebar = withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />);
const NotesPage = withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Notes"]} />);

function NotesProvider({ children }: { children: ReactNode }) {
  const store = useStore();
  const { navigate } = useRouter();
  // Latest route table without re-creating `nav` (and re-rendering every consumer) on each edit.
  const data = store.snapshot();
  const table = useMemo(() => buildRouteTable(data), [data]);
  const tableRef = useRef(table);
  tableRef.current = table;

  const nav: Nav = useMemo(
    () => ({
      openPage: (id) => navigate(BASE + buildPath({ kind: "page", id }, tableRef.current)),
    }),
    [navigate],
  );

  const lastSelection = useRef<Selection>(null);

  return (
    <StoreContext.Provider value={store}>
      <NavContext.Provider value={nav}>
        <LastSelection.Provider value={lastSelection}>{children}</LastSelection.Provider>
      </NavContext.Provider>
    </StoreContext.Provider>
  );
}

export const notesModule: CortexModule = {
  id: "notes",
  name: "Notes",
  icon: "note",
  Provider: NotesProvider,
  Sidebar: NotesSidebar,
  Page: NotesPage,
  widgets,
  backup: notesBackup,
  actions: NOTES_ACTIONS,
  shares: NOTES_SHARES,
};
