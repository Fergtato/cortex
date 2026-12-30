import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, type CortexModule, type ModuleBackup, type ModuleViewProps, type WidgetDef, type WidgetProps } from "@cortex/core";
import { KEY, useWardrobe } from "./data";

/*
 * Outfits: the clothes you own, outfits made from them, what you wore and
 * when, plans for the days ahead and packing lists for trips. Views and
 * widgets are lazy so Home stays light.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.OutfitsSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.OutfitsPage })));
const LazySettings = lazy(() => import("./admin").then((m) => ({ default: m.OutfitsSettings })));
const LazyToday = lazy(() => import("./widgets").then((m) => ({ default: m.TodayWidget as ComponentType<WidgetProps> })));

function withSuspense<P extends object>(C: ComponentType<P>, fallback: ReactNode = null) {
  return (props: P) => (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}

const widgets: WidgetDef[] = [
  {
    type: "outfits.today",
    label: "Today's outfit",
    description: "The outfit you planned for today, with a button to log it as worn.",
    keywords: ["outfits", "clothes", "wardrobe", "plan", "wear"],
    icon: "shirt",
    defaultSize: { w: 3, h: 4 },
    minSize: { w: 2, h: 3 },
    preview: "live",
    defaultConfig: {},
    Component: LazyToday,
  },
];

interface OutfitsBackup {
  items?: unknown[];
  outfits?: unknown[];
  wears?: unknown[];
  plans?: unknown[];
  trips?: unknown[];
}

const backup: ModuleBackup = {
  useBackup: () => {
    const q = useWardrobe();
    const qc = useQueryClient();
    return {
      ready: q.isSuccess,
      summary: q.data ? `${q.data.items.length} pieces · ${q.data.outfits.length} outfits` : "",
      exportData: () => api<OutfitsBackup>("/outfits/backup"),
      importData: async (data, mode) => {
        await api("/outfits/backup", { method: "POST", json: { mode, data } });
        await qc.invalidateQueries({ queryKey: KEY });
      },
    };
  },
  describe: (data) => {
    const d = data as OutfitsBackup;
    return `${d?.items?.length ?? 0} pieces · ${d?.outfits?.length ?? 0} outfits · ${d?.wears?.length ?? 0} wears`;
  },
};

export const outfitsModule: CortexModule = {
  id: "outfits",
  places: [
    { to: "/outfits/outfits", label: "Outfits" },
    { to: "/outfits/favourites", label: "Favourites" },
    { to: "/outfits/plan", label: "Plan" },
    { to: "/outfits/trips", label: "Trips" },
    { to: "/outfits/laundry", label: "In the wash" },
    { to: "/outfits/wishlist", label: "Wishlist" },
    { to: "/outfits/stats", label: "Stats" },
  ],
  name: "Outfits",
  icon: "shirt",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Outfits"]} />),
  widgets,
  backup,
  settings: [{ id: "general", label: "Outfits", icon: "shirt", Component: withSuspense(LazySettings, <PageFrame crumbs={["Settings", "Outfits"]} />) }],
};
