import { useQuery } from "@tanstack/react-query";
import { api } from "@cortex/core";
import type { Capture } from "../shared/types";

export const KEY = ["capture", "items"] as const;
export const BASE = "/capture";

export function useCaptures(enabled = true) {
  return useQuery({
    queryKey: KEY,
    queryFn: () => api<{ items: Capture[] }>(`${BASE}/items`).then((r) => r.items),
    enabled,
    // Captures arrive from the iPhone Shortcut too: look again on focus.
    refetchOnWindowFocus: true,
    staleTime: 15_000,
  });
}

export const captureApi = {
  add: (d: { id: string; text: string; createdAt: string }) => api<{ item: Capture }>(`${BASE}/items`, { method: "POST", json: d }),
  patch: (id: string, text: string) => api<{ item: Capture }>(`${BASE}/items/${id}`, { method: "PATCH", json: { text } }),
  remove: (id: string) => api(`${BASE}/items/${id}`, { method: "DELETE" }),
  filed: (id: string) => api(`${BASE}/items/${id}/filed`, { method: "POST" }),
  bulk: (ids: string[], action: "delete" | "filed") => api<{ count: number }>(`${BASE}/items/bulk`, { method: "POST", json: { ids, action } }),
};
