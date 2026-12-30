import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useOnRestored, useRouter, type PlaceListInput } from "@cortex/core";
import { dateLocale } from "hexium";
import { STAGES, type Category, type Project, type ProjectData, type ProjectsState, type Stage } from "../shared/types";

/*
 * Every project and category load in one request; views sort and filter in
 * the browser. Writes update the cached state straight away and replace it
 * with the server's copy when it answers.
 */

export const KEY = ["projects", "all"] as const;
export const BASE = "/projects";
const P = "/projects";

export function useProjectsQuery() {
  const qc = useQueryClient();
  useOnRestored("projects", () => void qc.invalidateQueries({ queryKey: KEY }));
  return useQuery({ queryKey: KEY, queryFn: () => api<ProjectsState>(`${P}/all`), staleTime: 60_000 });
}

const EMPTY: ProjectsState = { projects: [], categories: [] };

/** Projects and categories plus lookups and every tag with its count. */
export function useProjects() {
  const q = useProjectsQuery();
  const s = q.data ?? EMPTY;
  const derived = useMemo(() => {
    const byId = new Map(s.projects.map((p) => [p.id, p]));
    const catById = new Map(s.categories.map((c) => [c.id, c]));
    const counts = new Map<string, number>();
    for (const p of s.projects) for (const t of p.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    const tags = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { byId, catById, tags };
  }, [s]);
  return { ...s, ...derived, loaded: q.isSuccess, error: q.error as Error | null };
}

export type ProjectPatch = Partial<ProjectData & Pick<Project, "name" | "stage" | "categoryId" | "deadline" | "position">>;

export function useProjectActions() {
  const qc = useQueryClient();
  const patchCache = (fn: (s: ProjectsState) => ProjectsState) => qc.setQueryData<ProjectsState>(KEY, (s) => (s ? fn(s) : s));
  const swap = <T extends { id: string }>(list: T[], next: T) => (list.some((x) => x.id === next.id) ? list.map((x) => (x.id === next.id ? next : x)) : [...list, next]);
  const refetch = () => qc.invalidateQueries({ queryKey: KEY });

  const update = async (id: string, patch: ProjectPatch) => {
    patchCache((s) => ({ ...s, projects: s.projects.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
    try {
      const p = await api<Project>(`${P}/projects/${id}`, { method: "PATCH", json: patch });
      patchCache((s) => ({ ...s, projects: swap(s.projects, p) }));
      return p;
    } catch (e) {
      void refetch();
      throw e;
    }
  };

  const placeList = async (input: PlaceListInput) => {
    // Straight away, so a dragged row stays where it was dropped.
    patchCache((s) => ({
      ...s,
      projects: s.projects.map((p) => {
        if (p.id !== input.projectId && !p.listIds.includes(input.listId)) return p;
        const listIds = p.listIds.filter((x) => x !== input.listId);
        if (p.id === input.projectId) listIds.splice(input.index ?? listIds.length, 0, input.listId);
        return { ...p, listIds };
      }),
    }));
    try {
      const r = await api<{ projects: Project[] }>(`${P}/place-list`, { method: "POST", json: input });
      patchCache((s) => ({ ...s, projects: r.projects.reduce(swap, s.projects) }));
    } catch (e) {
      void refetch();
      throw e;
    }
  };

  return {
    placeList,
    create: async (input: { name: string; stage?: Stage; categoryId?: string | null; deadline?: string | null; data?: Partial<ProjectData> }) => {
      const p = await api<Project>(`${P}/projects`, { method: "POST", json: input });
      patchCache((s) => ({ ...s, projects: swap(s.projects, p) }));
      return p;
    },
    update,
    remove: async (id: string) => {
      await api(`${P}/projects/${id}`, { method: "DELETE" });
      patchCache((s) => ({ ...s, projects: s.projects.filter((p) => p.id !== id) }));
    },
    createCategory: async (input: { name: string; colour?: string }) => {
      const c = await api<Category>(`${P}/categories`, { method: "POST", json: input });
      patchCache((s) => ({ ...s, categories: swap(s.categories, c) }));
      return c;
    },
    updateCategory: async (id: string, patch: Partial<Pick<Category, "name" | "colour" | "position">>) => {
      patchCache((s) => ({ ...s, categories: s.categories.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
      const c = await api<Category>(`${P}/categories/${id}`, { method: "PATCH", json: patch }).catch((e) => {
        void refetch();
        throw e;
      });
      patchCache((s) => ({ ...s, categories: swap(s.categories, c) }));
    },
    removeCategory: async (id: string) => {
      await api(`${P}/categories/${id}`, { method: "DELETE" });
      patchCache((s) => ({ categories: s.categories.filter((c) => c.id !== id), projects: s.projects.map((p) => (p.categoryId === id ? { ...p, categoryId: null } : p)) }));
    },
  };
}

/* ---------------------------------------------------------------- filters */

export const VIEWS = [
  { value: "cards", label: "Cards" },
  { value: "list", label: "List" },
  { value: "categories", label: "Categories" },
  { value: "board", label: "Board" },
] as const;
export type View = (typeof VIEWS)[number]["value"];

export const SORTS = [
  { value: "updated", label: "Last updated" },
  { value: "deadline", label: "Deadline" },
  { value: "created", label: "Newest" },
  { value: "name", label: "Name" },
] as const;
export type Sort = (typeof SORTS)[number]["value"];

export interface Filters {
  view: View;
  sort: Sort;
  stage: Stage | null;
  cat: string | null;
  tag: string | null;
  q: string;
  overdue: boolean;
}

const oneOf = <T extends string>(v: string | null, values: readonly T[], fallback: T): T => (v && values.includes(v as T) ? (v as T) : fallback);

/** Filters live in the address, so going back and switching apps keep them. */
export function useFilters(): [Filters, (patch: Partial<Filters>) => void] {
  const { search, navigate, path } = useRouter();
  const f = useMemo<Filters>(() => {
    const p = new URLSearchParams(search);
    return {
      view: oneOf<View>(p.get("view"), VIEWS.map((x) => x.value), "cards"),
      sort: oneOf<Sort>(p.get("sort"), SORTS.map((x) => x.value), "updated"),
      stage: oneOf<Stage | "">(p.get("stage"), [...STAGES.map((s) => s.id), ""], "") || null,
      cat: p.get("cat") || null,
      tag: p.get("tag") || null,
      q: p.get("q") ?? "",
      overdue: p.get("overdue") === "1",
    };
  }, [search]);
  const set = (patch: Partial<Filters>) => {
    const next = { ...f, ...patch };
    const p = new URLSearchParams();
    if (next.view !== "cards") p.set("view", next.view);
    if (next.sort !== "updated") p.set("sort", next.sort);
    if (next.stage) p.set("stage", next.stage);
    if (next.cat) p.set("cat", next.cat);
    if (next.tag) p.set("tag", next.tag);
    if (next.q) p.set("q", next.q);
    if (next.overdue) p.set("overdue", "1");
    const qs = p.toString();
    navigate(`${path.split("?")[0]}${qs ? `?${qs}` : ""}`, { replace: true });
  };
  return [f, set];
}

/** Today as local `YYYY-MM-DD`. */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const dayNumber = (ymd: string) => Math.round(Date.parse(`${ymd}T00:00:00Z`) / 86_400_000);

export const isOverdue = (p: Project, now = today()) => !!p.deadline && p.stage !== "deployed" && p.deadline < now;

/** "Due today", "Due in 3 days", "3 days overdue"; null without a deadline. */
export function dueText(p: Project, now = today()): { text: string; tone: "late" | "soon" | "normal" | "done" } | null {
  if (!p.deadline) return null;
  if (p.stage === "deployed") return { text: `Due ${shortDate(p.deadline)}`, tone: "done" };
  const n = dayNumber(p.deadline) - dayNumber(now);
  if (n === 0) return { text: "Due today", tone: "soon" };
  if (n === 1) return { text: "Due tomorrow", tone: "soon" };
  if (n < 0) return { text: `${-n} day${n === -1 ? "" : "s"} overdue`, tone: "late" };
  if (n <= 14) return { text: `Due in ${n} days`, tone: n <= 7 ? "soon" : "normal" };
  return { text: `Due ${shortDate(p.deadline)}`, tone: "normal" };
}

export function shortDate(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00`);
  return d.toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: d.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}

export function longDate(iso: string): string {
  return new Date(iso).toLocaleDateString(dateLocale(), { day: "numeric", month: "long", year: "numeric" });
}

/** The projects a set of filters shows, sorted. */
export function applyFilters(projects: Project[], f: Filters): Project[] {
  const q = f.q.trim().toLowerCase();
  const now = today();
  const shown = projects.filter(
    (p) =>
      (!f.stage || p.stage === f.stage) &&
      (!f.cat || (f.cat === "none" ? !p.categoryId : p.categoryId === f.cat)) &&
      (!f.tag || p.tags.includes(f.tag)) &&
      (!f.overdue || isOverdue(p, now)) &&
      (!q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q) || p.tags.some((t) => t.includes(q))),
  );
  const by: Record<Sort, (a: Project, b: Project) => number> = {
    updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
    created: (a, b) => b.createdAt.localeCompare(a.createdAt),
    name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
    // No deadline last; finished projects after open ones on the same day.
    deadline: (a, b) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") || Number(a.stage === "deployed") - Number(b.stage === "deployed") || a.name.localeCompare(b.name),
  };
  return shown.sort(by[f.sort]);
}

/** Where a card dropped between `before` and `after` in a column goes. */
export function positionBetween(before: Project | undefined, after: Project | undefined): number {
  if (before && after) return (before.position + after.position) / 2;
  if (before) return before.position + 1;
  if (after) return after.position - 1;
  return 0;
}

export const byPosition = (a: Project, b: Project) => a.position - b.position || b.updatedAt.localeCompare(a.updatedAt);
