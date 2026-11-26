import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@cortex/core";
import type { Board, BoardData, BoardSummary, LinkPreview } from "../shared/types";

/* Canvas data on the client. The board list carries thumbnails; one board loads in full for the editor. */

const C = "/canvas";
export const KEY = ["canvas"] as const;

export function useBoards() {
  return useQuery({ queryKey: [...KEY, "boards"], queryFn: () => api<BoardSummary[]>(`${C}/boards`) });
}

export function useBoard(id: string) {
  // The editor owns the live copy once loaded; never refetch it underneath.
  return useQuery({ queryKey: [...KEY, "board", id], queryFn: () => api<Board>(`${C}/boards/${id}`), staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, retry: 1 });
}

export const canvasApi = {
  create: (title: string, data?: BoardData) => api<{ id: string; updatedAt: string }>(`${C}/boards`, { method: "POST", json: { title, data } }),
  save: (id: string, data: BoardData, baseUpdatedAt: string, force = false) => api<{ updatedAt: string }>(`${C}/boards/${id}`, { method: "PUT", json: { data, baseUpdatedAt, force } }),
  patch: (id: string, patch: { title?: string; favourite?: boolean }) => api(`${C}/boards/${id}`, { method: "PATCH", json: patch }),
  remove: (id: string) => api(`${C}/boards/${id}`, { method: "DELETE" }),
  duplicate: (id: string) => api<{ id: string }>(`${C}/boards/${id}/duplicate`, { method: "POST" }),
  preview: (url: string) => api<LinkPreview>(`${C}/preview?url=${encodeURIComponent(url)}`),
  aiMermaid: (prompt: string, code: string, signal?: AbortSignal) => api<{ code: string }>(`${C}/ai/mermaid`, { method: "POST", json: { prompt, code }, signal }),
};

/** A board-list write that refreshes the sidebar, home grid and widgets. */
export function useBoardsMutation<A, R = unknown>(fn: (a: A) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: [...KEY, "boards"] }) });
}

export const BASE = "/canvas";
export const boardPath = (id: string) => `${BASE}/b/${id}`;
