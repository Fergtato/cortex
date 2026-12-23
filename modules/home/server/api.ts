import { z } from "zod";
import { ApiError, defineOp, type ApiCall, type ApiOperation } from "@cortex/core/server";

/*
 * Home for API tokens: read only. Dashboards come back as names, folders
 * and widgets (type, title and place on the grid). Widget settings are left
 * out: some hold addresses or keys (API panels, feeds, images).
 */

type Entity = { kind?: string; id: string; name?: string; folderId?: string | null; order?: number; widgets?: any[]; columns?: number; rows?: number; updatedAt?: number };

async function all(call: ApiCall) {
  const r = await call.module<{ dashboards: Record<string, Entity> }>("GET", "/");
  const items = Object.values(r.dashboards ?? {});
  const folders = new Map(items.filter((d) => d.kind === "folder").map((f) => [f.id, String(f.name ?? "Folder")]));
  const dashboards = items.filter((d) => d.kind !== "folder").sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return { folders, dashboards };
}

const summary = (d: Entity, folders: Map<string, string>) => ({
  id: d.id,
  name: String(d.name ?? "Dashboard"),
  folder: (d.folderId && folders.get(d.folderId)) || null,
  widgets: Array.isArray(d.widgets) ? d.widgets.length : 0,
  updatedAt: typeof d.updatedAt === "number" ? new Date(d.updatedAt).toISOString() : null,
});

export const homeApi: ApiOperation[] = [
  defineOp({
    id: "home.list_dashboards",
    app: "home",
    access: "read",
    method: "GET",
    path: "/home/dashboards",
    title: "List dashboards",
    description: "Your Home dashboards in sidebar order, with their folder and how many widgets each has.",
    input: z.object({}),
    async run(_i, call) {
      const { folders, dashboards } = await all(call);
      return { items: dashboards.map((d) => summary(d, folders)) };
    },
  }),
  defineOp({
    id: "home.get_dashboard",
    app: "home",
    access: "read",
    method: "GET",
    path: "/home/dashboards/{id}",
    title: "Read a dashboard",
    description: "A dashboard's widgets: type, title and position on its grid (x, y, w, h in cells). Widget settings aren't included.",
    input: z.object({ id: z.string().min(1).max(64).regex(/^[\w-]+$/, "That id isn't valid") }),
    async run(i, call) {
      const { folders, dashboards } = await all(call);
      const d = dashboards.find((x) => x.id === i.id);
      if (!d) throw new ApiError("not_found", "That dashboard doesn't exist");
      return {
        ...summary(d, folders),
        columns: d.columns ?? null,
        rows: d.rows ?? null,
        widgets: (Array.isArray(d.widgets) ? d.widgets : []).map((w) => ({
          id: String(w?.id ?? ""),
          type: String(w?.type ?? ""),
          title: typeof w?.frame?.title === "string" && w.frame.title ? w.frame.title : null,
          x: Number(w?.x) || 0,
          y: Number(w?.y) || 0,
          w: Number(w?.w) || 1,
          h: Number(w?.h) || 1,
        })),
      };
    },
  }),
];
