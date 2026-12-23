import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, type CortexModule, type EmbedProps, type ModuleBackup, type ModuleViewProps, type WidgetDef, type WidgetProps } from "@cortex/core";
import { useBoards } from "./data";
import { CANVAS_ACTIONS, CANVAS_SHARES } from "./actions";

/*
 * Canvas: infinite whiteboards for ideas and diagrams: notes, text, shapes,
 * images, videos, link cards, Mermaid diagrams, frames and pen strokes,
 * joined by lines and arrows. Views (and Mermaid) are lazy so Home stays light.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.CanvasSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.CanvasPage })));
const LazyThumb = lazy(() => import("./link").then((m) => ({ default: m.BoardThumbEmbed })));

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
  { type: "canvas.recent", label: "Boards", description: "Recent or favourite whiteboards as thumbnails or a list.", keywords: ["canvas", "whiteboard", "recent", "favourites"], icon: "canvas", defaultSize: { w: 4, h: 3 }, minSize: { w: 2, h: 2 }, preview: "grid", defaultConfig: {}, Component: L("RecentBoardsWidget"), ConfigForm: L("RecentBoardsConfig") },
];

interface CanvasBackup {
  boards?: unknown[];
}

const backup: ModuleBackup = {
  useBackup: () => {
    const q = useBoards();
    const qc = useQueryClient();
    return {
      ready: q.isSuccess,
      summary: q.data ? `${q.data.length} boards` : "",
      exportData: () => api<CanvasBackup>("/canvas/backup"),
      importData: async (data, mode) => {
        await api("/canvas/backup", { method: "POST", json: { mode, data } });
        await qc.invalidateQueries({ queryKey: ["canvas"] });
      },
    };
  },
  describe: (data) => `${(data as CanvasBackup)?.boards?.length ?? 0} boards`,
};

export const canvasModule: CortexModule = {
  id: "canvas",
  name: "Canvas",
  icon: "canvas",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Canvas"]} />),
  widgets,
  backup,
  actions: CANVAS_ACTIONS,
  shares: CANVAS_SHARES,
  embeds: [{ type: "canvas.thumb", label: "Board", Component: withSuspense<EmbedProps>(LazyThumb, <div className="cv-embed-loading" />) }],
};
