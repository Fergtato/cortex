import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@cortex/core";
import { isoDay, type Label, type ListCounts, type ListItem, type Repeat, type Section, type SmartView } from "../../shared/types";

/*
 * Simple-list data: server rows read with TanStack Query. Every item query
 * lives under ["lists", "items", …], so a change patches all of them at once
 * (optimistically) and then refetches; counts refetch with them.
 */

export type ItemSource = { list: string } | { view: SmartView; today: string } | { label: string };

export const keys = {
  items: (s: ItemSource) => ["lists", "items", s] as const,
  allItems: ["lists", "items"] as const,
  sections: (listId: string) => ["lists", "sections", listId] as const,
  allSections: ["lists", "sections"] as const,
  labels: ["lists", "labels"] as const,
  counts: (today: string) => ["lists", "counts", today] as const,
};

/** Today's local date, refreshed when the day changes. */
export function useToday(): string {
  const [today, setToday] = useState(() => isoDay(new Date()));
  useEffect(() => {
    const t = window.setInterval(() => setToday(isoDay(new Date())), 60_000);
    return () => window.clearInterval(t);
  }, []);
  return today;
}

function qs(s: ItemSource): string {
  if ("list" in s) return `list=${encodeURIComponent(s.list)}`;
  if ("label" in s) return `label=${encodeURIComponent(s.label)}`;
  return `view=${s.view}&today=${s.today}`;
}

export function useItems(source: ItemSource | null) {
  return useQuery({
    queryKey: source ? keys.items(source) : ["lists", "items", "none"],
    queryFn: () => api<{ items: ListItem[] }>(`/lists/items?${qs(source!)}`).then((r) => r.items),
    enabled: !!source,
  });
}

export function useSections(listId: string | null) {
  return useQuery({
    queryKey: keys.sections(listId ?? "none"),
    queryFn: () => api<{ sections: Section[] }>(`/lists/sections?list=${encodeURIComponent(listId!)}`).then((r) => r.sections),
    enabled: !!listId,
  });
}

export function useLabels() {
  return useQuery({ queryKey: keys.labels, queryFn: () => api<{ labels: Label[] }>("/lists/labels").then((r) => r.labels), staleTime: 60_000 });
}

export function useCounts(today: string, enabled = true) {
  return useQuery({ queryKey: keys.counts(today), queryFn: () => api<ListCounts>(`/lists/counts?today=${today}`), enabled });
}

/* ------------------------------ mutations ----------------------------- */

export type NewItem = Partial<Omit<ListItem, "createdAt" | "updatedAt" | "doneAt">> & { listId: string };
export type ItemPatch = Partial<Pick<ListItem, "listId" | "sectionId" | "parentId" | "title" | "description" | "done" | "dueDate" | "dueTime" | "priority" | "location" | "labels" | "position">> & {
  repeat?: Repeat | null;
};

function patchCached(qc: QueryClient, fn: (items: ListItem[]) => ListItem[]) {
  qc.setQueriesData<ListItem[]>({ queryKey: keys.allItems }, (old) => (old ? fn(old) : old));
}

export function refresh(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: keys.allItems });
  void qc.invalidateQueries({ queryKey: ["lists", "counts"] });
}

/** Item writes. Each patches every cached item list first, then refetches. */
export function useItemActions() {
  const qc = useQueryClient();
  const onError = (e: unknown) => {
    console.error("[cortex] list change failed:", e);
    refresh(qc);
  };

  const create = useMutation({
    mutationFn: (item: NewItem) => api<{ item: ListItem }>("/lists/items", { method: "POST", json: item }).then((r) => r.item),
    onMutate: (item) => {
      if (!item.id) return;
      const now = new Date().toISOString();
      const draft: ListItem = {
        sectionId: null,
        parentId: null,
        title: "",
        description: "",
        done: false,
        doneAt: null,
        dueDate: null,
        dueTime: null,
        repeat: null,
        priority: 0,
        location: "",
        labels: [],
        position: Number.MAX_SAFE_INTEGER,
        createdAt: now,
        updatedAt: now,
        ...item,
        id: item.id,
      };
      qc.setQueryData<ListItem[]>(keys.items({ list: item.listId }), (old) => (old ? [...old, draft] : old));
    },
    onError,
    onSettled: () => refresh(qc),
  });

  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: ItemPatch }) => api<{ item: ListItem }>(`/lists/items/${id}`, { method: "PATCH", json: patch }).then((r) => r.item),
    onMutate: ({ id, patch }) => patchCached(qc, (items) => items.map((i) => (i.id === id ? { ...i, ...patch } : i))),
    onError,
    onSettled: () => refresh(qc),
  });

  const complete = useMutation({
    mutationFn: ({ id, done, today }: { id: string; done: boolean; today: string }) =>
      api<{ item: ListItem; repeated: boolean }>(`/lists/items/${id}/complete`, { method: "POST", json: { done, today } }),
    onMutate: ({ id, done }) =>
      patchCached(qc, (items) => {
        const it = items.find((i) => i.id === id);
        // A repeating item stays open (it moves to its next date on the server).
        if (it?.repeat && done) return items;
        return items.map((i) => (i.id === id || (done && i.parentId === id) ? { ...i, done, doneAt: done ? new Date().toISOString() : null } : i));
      }),
    onError,
    onSettled: () => refresh(qc),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api<void>(`/lists/items/${id}`, { method: "DELETE" }),
    onMutate: (id) => patchCached(qc, (items) => items.filter((i) => i.id !== id && i.parentId !== id)),
    onError,
    onSettled: () => refresh(qc),
  });

  const move = useMutation({
    mutationFn: (moves: { id: string; position: number; listId?: string; sectionId?: string | null; parentId?: string | null }[]) =>
      api<void>("/lists/items/move", { method: "POST", json: { moves } }),
    onMutate: (moves) => {
      const by = new Map(moves.map((m) => [m.id, m]));
      patchCached(qc, (items) =>
        items.map((i) => {
          const m = by.get(i.id);
          if (!m) return i;
          return {
            ...i,
            position: m.position,
            ...(m.listId !== undefined ? { listId: m.listId } : {}),
            ...(m.sectionId !== undefined ? { sectionId: m.sectionId } : {}),
            ...(m.parentId !== undefined ? { parentId: m.parentId } : {}),
          };
        }),
      );
    },
    onError,
    onSettled: () => refresh(qc),
  });

  return {
    create: (item: NewItem) => create.mutateAsync(item),
    update: (id: string, patch: ItemPatch) => update.mutate({ id, patch }),
    updateAsync: (id: string, patch: ItemPatch) => update.mutateAsync({ id, patch }),
    complete: (id: string, done: boolean, today: string) => complete.mutate({ id, done, today }),
    remove: (id: string) => remove.mutate(id),
    move: (moves: Parameters<typeof move.mutate>[0]) => move.mutate(moves),
  };
}

export function useSectionActions(listId: string) {
  const qc = useQueryClient();
  const key = keys.sections(listId);
  const settle = () => {
    void qc.invalidateQueries({ queryKey: key });
    refresh(qc);
  };
  const set = (fn: (s: Section[]) => Section[]) => qc.setQueryData<Section[]>(key, (old) => (old ? fn(old) : old));

  return {
    create: async (s: Partial<Section> & { name: string }) => {
      const r = await api<{ section: Section }>("/lists/sections", { method: "POST", json: { ...s, listId } });
      set((all) => [...all, r.section]);
      settle();
      return r.section;
    },
    update: async (id: string, patch: Partial<Pick<Section, "name" | "icon" | "iconColor" | "position" | "collapsed">>) => {
      set((all) => all.map((s) => (s.id === id ? { ...s, ...patch } : s)));
      try {
        await api(`/lists/sections/${id}`, { method: "PATCH", json: patch });
      } finally {
        settle();
      }
    },
    remove: async (id: string, keepItems: boolean) => {
      set((all) => all.filter((s) => s.id !== id));
      try {
        await api(`/lists/sections/${id}?items=${keepItems ? "keep" : "delete"}`, { method: "DELETE" });
      } finally {
        settle();
      }
    },
  };
}

export function useLabelActions() {
  const qc = useQueryClient();
  const settle = () => {
    void qc.invalidateQueries({ queryKey: keys.labels });
    refresh(qc);
  };
  return {
    create: async (name: string, color = "gray") => {
      const r = await api<{ label: Label }>("/lists/labels", { method: "POST", json: { name, color } });
      qc.setQueryData<Label[]>(keys.labels, (old) => (old && !old.some((l) => l.id === r.label.id) ? [...old, r.label] : old));
      settle();
      return r.label;
    },
    update: async (id: string, patch: Partial<Pick<Label, "name" | "color" | "position">>) => {
      qc.setQueryData<Label[]>(keys.labels, (old) => old?.map((l) => (l.id === id ? { ...l, ...patch } : l)));
      try {
        await api(`/lists/labels/${id}`, { method: "PATCH", json: patch });
      } finally {
        settle();
      }
    },
    remove: async (id: string) => {
      qc.setQueryData<Label[]>(keys.labels, (old) => old?.filter((l) => l.id !== id));
      try {
        await api(`/lists/labels/${id}`, { method: "DELETE" });
      } finally {
        settle();
      }
    },
  };
}

export function useListActions() {
  const qc = useQueryClient();
  return {
    clearCompleted: async (listId: string) => {
      await api(`/lists/clear/${listId}`, { method: "POST" });
      refresh(qc);
    },
    reset: async (listId: string) => {
      await api(`/lists/reset/${listId}`, { method: "POST" });
      refresh(qc);
    },
    invalidate: () => {
      refresh(qc);
      void qc.invalidateQueries({ queryKey: keys.allSections });
      void qc.invalidateQueries({ queryKey: keys.labels });
    },
  };
}

/** Position between two neighbours (fractional, so a move rewrites one row). */
export function between(before: number | undefined, after: number | undefined): number {
  if (before === undefined && after === undefined) return 0;
  if (before === undefined) return after! - 1;
  if (after === undefined) return before + 1;
  return (before + after) / 2;
}
