import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@cortex/core";
import type { IntegrationsState, SeerrSeasons, SeerrState } from "../shared/integrations";
import type { MediaType } from "../shared/types";
import { useEntryMap } from "./data";
import { dateLocale } from "hexium";

/*
 * Watchlist's media-server connections on the client: the overview
 * (Seerr, Jellyfin, last Plex import) and a title's Seerr status.
 */

const KEY = ["watchlist", "integrations"] as const;

export function useIntegrations(opts: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: KEY,
    queryFn: () => api<IntegrationsState>("/watchlist/integrations"),
    staleTime: 60_000,
    // While Jellyfin syncs, keep the progress line moving.
    refetchInterval: (q) => (opts.poll && q.state.data?.jellyfin?.syncing ? 1000 : false),
  });
}

export function useRefreshIntegrations() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: KEY });
}

export interface SeerrStatus {
  configured: boolean;
  state?: SeerrState;
  seasons?: SeerrSeasons;
  link?: string;
}

/**
 * A title's state on Seerr, only asked for when Seerr is connected. Asked
 * again when the title's status changes: filing it on the watchlist may
 * have just requested it (that runs right after the save, so wait a beat).
 */
export function useSeerrStatus(type: MediaType, id: number) {
  const seerr = useIntegrations().data?.seerr;
  const status = useEntryMap().get(`${type}:${id}`)?.status ?? "none";
  return useQuery({
    queryKey: ["watchlist", "seerr", type, id, status],
    queryFn: async () => {
      const auto = status === "watchlist" && seerr?.autoRequest;
      if (auto) await new Promise((r) => setTimeout(r, 1200));
      return api<SeerrStatus>(`/watchlist/integrations/seerr/status/${type}/${id}${auto ? "?fresh=1" : ""}`);
    },
    enabled: !!seerr,
    staleTime: 60_000,
    retry: false,
  });
}

/** An error's message, never empty: a proxy's HTML error page has no JSON message (and HTTP/2 has no status text). */
export function errorMessage(e: unknown): string {
  const m = (e as Error)?.message?.trim();
  if (m) return m;
  if (e instanceof ApiError) return e.status === 524 || e.status === 504 ? "Cortex took too long to answer. Try again." : `Cortex answered HTTP ${e.status}.`;
  return "Something went wrong. Try again.";
}

/** "3 min ago", "2 h ago", "Mon 21 Dec". */
export function ago(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)} d ago`;
  return new Date(iso).toLocaleDateString(dateLocale(), { weekday: "short", day: "numeric", month: "short" });
}
