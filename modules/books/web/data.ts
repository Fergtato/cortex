import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@cortex/core";
import type { BookDetails, BookStatus, BookSummary, LibraryBook } from "../shared/types";

/* Books data: TanStack queries under ["books", …]. */

export const KEY = ["books"] as const;
const B = "/books";

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function useLibrary() {
  return useQuery({ queryKey: [...KEY, "library"], queryFn: () => api<{ books: LibraryBook[] }>(`${B}/library`).then((r) => r.books) });
}

/** Library books by work key. */
export function useLibraryMap(): Map<string, LibraryBook> {
  const q = useLibrary();
  return useMemo(() => new Map((q.data ?? []).map((b) => [b.key, b])), [q.data]);
}

export function useSearch(q: string) {
  return useQuery({ queryKey: [...KEY, "search", q], queryFn: () => api<{ results: BookSummary[]; total: number }>(`${B}/search?q=${encodeURIComponent(q)}`), enabled: q.trim().length > 1, staleTime: 5 * 60_000 });
}

export function useTrending() {
  return useQuery({ queryKey: [...KEY, "trending"], queryFn: () => api<{ results: BookSummary[] }>(`${B}/trending`).then((r) => r.results), staleTime: 60 * 60_000, retry: 1 });
}

export function useDetails(key: string) {
  return useQuery({ queryKey: [...KEY, "work", key], queryFn: () => api<BookDetails>(`${B}/works/${key}`), staleTime: 60 * 60_000, retry: 1 });
}

export function useBookActions() {
  const qc = useQueryClient();
  const m = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSettled: () => qc.invalidateQueries({ queryKey: [...KEY, "library"] }) });
  const run = (fn: () => Promise<unknown>) => m.mutateAsync(fn);
  return {
    busy: m.isPending,
    setStatus: (key: string, status: BookStatus) => run(() => api(`${B}/library/${key}`, { method: "PUT", json: { status, today: localToday() } })),
    update: (key: string, patch: Partial<Pick<LibraryBook, "rating" | "progress" | "pages" | "startedAt" | "finishedAt">>) => run(() => api(`${B}/library/${key}`, { method: "PATCH", json: patch })),
    remove: (key: string) => run(() => api(`${B}/library/${key}`, { method: "DELETE" })),
  };
}

export { localToday };
