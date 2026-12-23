import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useSettings } from "@cortex/core";
import type { ActionInfo, AutomationOption, TriggerInfo } from "@cortex/core/server";
import type { Phrases } from "../shared/describe";
import type { Flow, FlowGraph, FlowKind, Notification, Run, StepLog } from "../shared/types";
import { dateLocale } from "@cortex/ui";

/* Flows data: TanStack queries under ["flows", …]. */

export const KEY = ["flows"] as const;
export type { ActionInfo, TriggerInfo, AutomationOption };

export interface Catalog {
  triggers: TriggerInfo[];
  actions: ActionInfo[];
}

export interface FlowDraft {
  name: string;
  kind: FlowKind;
  enabled: boolean;
  graph: FlowGraph;
  tz: string;
}

/** The browser's IANA zone (flows run their schedules in it). */
export const localZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

export function useFlows() {
  return useQuery({ queryKey: [...KEY, "list"], queryFn: () => api<{ flows: Flow[] }>("/flows").then((r) => r.flows) });
}

export function useFlow(id: string | null) {
  return useQuery({ queryKey: [...KEY, "flow", id], queryFn: () => api<Flow>(`/flows/${id}`), enabled: !!id, retry: (n, e) => (e as { status?: number }).status !== 404 && n < 2 });
}

export function useCatalog() {
  return useQuery({ queryKey: [...KEY, "catalog"], queryFn: () => api<Catalog>("/flows/catalog"), staleTime: 10 * 60_000 });
}

/** The catalogue without apps the person switched off (Settings → Apps). */
export function useLiveCatalog(): { data: Catalog | undefined; isPending: boolean; isError: boolean; off: Set<string> } {
  const q = useCatalog();
  const { settings } = useSettings();
  const off = useMemo(() => new Set(settings.disabledModules ?? []), [settings.disabledModules]);
  const data = useMemo(() => (q.data ? { triggers: q.data.triggers.filter((t) => !off.has(t.module)), actions: q.data.actions.filter((a) => !off.has(a.module)) } : undefined), [q.data, off]);
  return { data, isPending: q.isPending, isError: q.isError, off };
}

/** Phrases for sentences, from the full catalogue (a switched-off app's steps still read well). */
export function usePhrases(): Phrases {
  const q = useCatalog();
  return useMemo(() => {
    const t = new Map((q.data?.triggers ?? []).map((x) => [x.type, (x.phrase ?? x.label).trim()]));
    const a = new Map((q.data?.actions ?? []).map((x) => [x.id, (x.phrase ?? x.label.toLowerCase()).trim()]));
    return { trigger: (type) => t.get(type), action: (id) => a.get(id) };
  }, [q.data]);
}

export function useChoices(kind: "trigger" | "action", id: string, key: string, enabled = true) {
  return useQuery({
    queryKey: [...KEY, "choices", kind, id, key],
    queryFn: () => api<{ options: AutomationOption[] }>(`/flows/catalog/choices?kind=${kind}&id=${encodeURIComponent(id)}&key=${encodeURIComponent(key)}`).then((r) => r.options),
    enabled,
    staleTime: 30_000,
  });
}

export function useRuns(filter: { flow?: string; status?: string; limit?: number } = {}) {
  const p = new URLSearchParams();
  if (filter.flow) p.set("flow", filter.flow);
  if (filter.status) p.set("status", filter.status);
  p.set("limit", String(filter.limit ?? 100));
  return useQuery({ queryKey: [...KEY, "runs", filter], queryFn: () => api<{ runs: Run[] }>(`/flows/runs/list?${p}`).then((r) => r.runs), refetchInterval: 15_000 });
}

export function useRun(id: string) {
  return useQuery({ queryKey: [...KEY, "run", id], queryFn: () => api<Run>(`/flows/runs/${id}`), refetchInterval: (q) => (q.state.data && ["running", "waiting"].includes(q.state.data.status) ? 5000 : false) });
}

export function useNotifications() {
  return useQuery({ queryKey: [...KEY, "notifications"], queryFn: () => api<{ items: Notification[]; unread: number }>("/flows/notifications/list"), refetchInterval: 30_000 });
}

export function useFlowActions() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const setFlow = (f: Flow) => {
    qc.setQueryData([...KEY, "flow", f.id], f);
    qc.setQueryData<Flow[]>([...KEY, "list"], (list) => (list ? (list.some((x) => x.id === f.id) ? list.map((x) => (x.id === f.id ? f : x)) : [f, ...list]) : list));
    return f;
  };
  const m = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn() });
  return {
    busy: m.isPending,
    create: (d: FlowDraft) => api<Flow>("/flows", { method: "POST", json: d }).then(setFlow),
    save: (id: string, d: FlowDraft) => api<Flow>(`/flows/${id}`, { method: "PUT", json: d }).then(setFlow),
    setEnabled: (id: string, enabled: boolean) => api<Flow>(`/flows/${id}`, { method: "PATCH", json: { enabled } }).then(setFlow),
    rename: (id: string, name: string) => api<Flow>(`/flows/${id}`, { method: "PATCH", json: { name } }).then(setFlow),
    remove: async (id: string) => {
      await api(`/flows/${id}`, { method: "DELETE" });
      qc.setQueryData<Flow[]>([...KEY, "list"], (list) => list?.filter((x) => x.id !== id));
      void refresh();
    },
    duplicate: (id: string) => api<Flow>(`/flows/${id}/duplicate`, { method: "POST" }).then(setFlow),
    regenerateHook: async (id: string) => {
      const r = await api<{ hookPath: string }>(`/flows/${id}/hook`, { method: "POST" });
      void refresh();
      return r.hookPath;
    },
    run: async (id: string) => {
      const r = await api<Run>(`/flows/${id}/run`, { method: "POST", json: {} });
      void refresh();
      return r;
    },
    test: (graph: FlowGraph, tz: string, flowId?: string) => api<{ triggerData: Record<string, unknown>; steps: StepLog[]; error: string | null }>("/flows/test", { method: "POST", json: { graph, tz, flowId } }),
    markRead: async (ids?: string[]) => {
      await api("/flows/notifications/read", { method: "POST", json: ids ? { ids } : {} });
      void qc.invalidateQueries({ queryKey: [...KEY, "notifications"] });
    },
  };
}

/* ------------------------------------------------------------- display */

/** App names and icons for grouping steps by the module that offers them. */
const APPS: Record<string, { name: string; icon: string }> = {
  flows: { name: "Flows", icon: "flow" },
  lists: { name: "Lists", icon: "checklist" },
  calendar: { name: "Calendar", icon: "calendar" },
  watchlist: { name: "Watchlist", icon: "film" },
  recipes: { name: "Recipes", icon: "pot" },
  notes: { name: "Notes", icon: "note" },
  books: { name: "Books", icon: "book" },
  finance: { name: "Finance", icon: "wallet" },
  canvas: { name: "Canvas", icon: "canvas" },
  home: { name: "Home", icon: "home" },
  health: { name: "Health", icon: "pulse" },
  bookmarks: { name: "Bookmarks", icon: "bookmark" },
  outfits: { name: "Outfits", icon: "shirt" },
  music: { name: "Music", icon: "music" },
};

export function appOf(moduleId: string): { name: string; icon: string } {
  return APPS[moduleId] ?? { name: moduleId.charAt(0).toUpperCase() + moduleId.slice(1), icon: "bolt" };
}

/** The module id of a namespaced type (`lists.add_item` → `lists`). */
export const moduleOf = (type: string) => type.split(".")[0];

export function ago(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return "never";
  const s = Math.round((nowMs - Date.parse(iso)) / 1000);
  if (s < 0) return until(iso, nowMs);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d ago`;
  return new Date(iso).toLocaleDateString(dateLocale());
}

export function until(iso: string, nowMs = Date.now()): string {
  const m = Math.round((Date.parse(iso) - nowMs) / 60_000);
  if (m < 1) return "in a moment";
  if (m < 60) return `in ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `in ${h} h`;
  return `in ${Math.round(h / 24)} d`;
}

export function duration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.round(ms / 60_000)} min`;
}
