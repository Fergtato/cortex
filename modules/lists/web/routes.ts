import type { SmartView } from "../shared/types";
import { isFolder, isList, type DatabaseMap } from "./types";

/*
 * URLs inside Lists (relative to /lists). Name-based like Notes:
 *   /today, /upcoming, /priority, /completed   smart views
 *   /label/<slug>                              items with a label
 *   /l/<folder>/<slug>, /l/<slug>              a list
 * Sibling names that collide are numbered in creation order. Renaming a list
 * changes its path; the page rewrites the address bar in place.
 */

export const BASE = "/lists";

export type Selection =
  | { kind: "view"; view: SmartView }
  | { kind: "label"; id: string }
  | { kind: "list"; id: string }
  | null;

export function slugify(name: string | undefined): string {
  const s = (name ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return s || "untitled";
}

interface Node {
  id: string;
  name?: string;
  createdAt?: number | string;
}

const stamp = (n: Node) => (typeof n.createdAt === "number" ? n.createdAt : Date.parse(n.createdAt ?? "") || 0);

/** First-created keeps the bare slug; later duplicates get -2, -3… */
export function siblingSlugs(items: Node[]): Map<string, string> {
  const out = new Map<string, string>();
  const sorted = [...items].sort((a, b) => stamp(a) - stamp(b) || a.id.localeCompare(b.id));
  const taken = new Set<string>();
  for (const n of sorted) {
    const s = slugify(n.name);
    if (!taken.has(s)) {
      taken.add(s);
      out.set(n.id, s);
    }
  }
  for (const n of sorted) {
    if (out.has(n.id)) continue;
    const s = slugify(n.name);
    let i = 2;
    while (taken.has(`${s}-${i}`)) i++;
    taken.add(`${s}-${i}`);
    out.set(n.id, `${s}-${i}`);
  }
  return out;
}

export interface RouteTable {
  pathOf: Map<string, string>;
  byPath: Map<string, string>;
}

export function buildRouteTable(map: DatabaseMap): RouteTable {
  const pathOf = new Map<string, string>();
  const byPath = new Map<string, string>();
  const all = Object.values(map);
  const folderSeg = siblingSlugs(all.filter(isFolder));
  const groups = new Map<string, Node[]>();
  for (const it of all) {
    if (!isList(it)) continue;
    const k = it.folderId ?? "";
    groups.set(k, [...(groups.get(k) ?? []), it]);
  }
  for (const [folder, items] of groups) {
    const f = folder ? folderSeg.get(folder) : undefined;
    for (const [id, s] of siblingSlugs(items)) {
      const path = `/l/${f ? `${f}/` : ""}${s}`;
      pathOf.set(id, path);
      byPath.set(path, id);
    }
  }
  return { pathOf, byPath };
}

const VIEWS: SmartView[] = ["today", "upcoming", "priority", "completed"];

export function parsePath(subpath: string, map: DatabaseMap, table: RouteTable, labelId: (slug: string) => string | undefined): Selection {
  let path: string;
  try {
    path = "/" + subpath.split("/").filter(Boolean).map(decodeURIComponent).join("/").toLowerCase();
  } catch {
    return null;
  }
  if (path === "/") return { kind: "view", view: "today" };
  const segs = path.split("/").filter(Boolean);
  if (segs.length === 1 && VIEWS.includes(segs[0] as SmartView)) return { kind: "view", view: segs[0] as SmartView };
  if (segs[0] === "label" && segs[1]) {
    const id = labelId(segs[1]);
    return id ? { kind: "label", id } : null;
  }
  const exact = table.byPath.get(path);
  if (exact) return { kind: "list", id: exact };
  // Links made before a rename, or Notes' old `…/<slug>-<id>` links: match the trailing id.
  const last = segs[segs.length - 1];
  const id = Object.keys(map).find((k) => (last === k.toLowerCase() || last.endsWith(`-${k.toLowerCase()}`)) && isList(map[k]));
  return id ? { kind: "list", id } : null;
}
