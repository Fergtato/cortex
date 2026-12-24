import { lazy, Suspense, useMemo, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, type CortexModule, type ModuleBackup, type ModuleViewProps, type ProjectGroup, type ActionDef, type ShareDef, type WidgetDef, type WidgetProps } from "@cortex/core";
import { KEY, useProjectsQuery } from "./data";
import { useStartListAction } from "./startList";

/*
 * Projects: things you're making, each with a stage, a deadline, references,
 * and its own to-do list, shopping list, pages and board (kept in Lists,
 * Notes and Canvas, which show them under Projects through the
 * `projects.groups` share). Views and widgets are lazy so Home stays light.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.ProjectsSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.ProjectsPageRouter })));
const LazyActive = lazy(() => import("./widgets").then((m) => ({ default: m.ActiveProjectsWidget as ComponentType<WidgetProps> })));

function withSuspense<P extends object>(C: ComponentType<P>, fallback: ReactNode = null) {
  return (props: P) => (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}

const widgets: WidgetDef[] = [
  {
    type: "projects.active",
    label: "Projects",
    description: "Projects you're planning or building, nearest deadline first.",
    keywords: ["projects", "deadline", "stage", "kanban", "progress"],
    icon: "package",
    defaultSize: { w: 4, h: 3 },
    minSize: { w: 2, h: 2 },
    preview: "list",
    defaultConfig: {},
    Component: LazyActive,
  },
];

/** Which lists, pages and boards belong to which project, for those apps' sidebars. */
function useGroups(): ProjectGroup[] | undefined {
  const data = useProjectsQuery().data;
  return useMemo(() => {
    if (!data) return undefined;
    const colour = new Map(data.categories.map((c) => [c.id, c.colour as string]));
    return [...data.projects]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => ({
        id: p.id,
        name: p.name,
        colour: (p.categoryId && colour.get(p.categoryId)) || "",
        listIds: [p.todoListId, p.shoppingListId].filter(Boolean),
        pageIds: p.pageIds,
        boardIds: p.boardId ? [p.boardId] : [],
        todoListId: p.todoListId,
        shoppingListId: p.shoppingListId,
      }));
  }, [data]);
}

const shares: ShareDef[] = [{ id: "projects.groups", useValue: useGroups }];
const actions: ActionDef[] = [{ id: "projects.startList", useRun: useStartListAction }];

interface ProjectsBackup {
  projects?: unknown[];
  categories?: unknown[];
}

const backup: ModuleBackup = {
  useBackup: () => {
    const q = useProjectsQuery();
    const qc = useQueryClient();
    return {
      ready: q.isSuccess,
      summary: q.data ? `${q.data.projects.length} projects · ${q.data.categories.length} categories` : "",
      exportData: () => api<ProjectsBackup>("/projects/backup"),
      importData: async (data, mode) => {
        await api("/projects/backup", { method: "POST", json: { mode, data } });
        await qc.invalidateQueries({ queryKey: KEY });
      },
    };
  },
  describe: (data) => {
    const d = data as ProjectsBackup;
    return `${d?.projects?.length ?? 0} projects · ${d?.categories?.length ?? 0} categories`;
  },
};

export const projectsModule: CortexModule = {
  id: "projects",
  name: "Projects",
  icon: "package",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Projects"]} />),
  widgets,
  backup,
  shares,
  actions,
};
