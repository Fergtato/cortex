/*
 * Watchlist ↔ media servers: what the browser sees of the Seerr and
 * Jellyfin connections (never the keys) and of a Plex import task.
 */

/** A title on Seerr, from its media and request status. */
export type SeerrState = "none" | "pending" | "processing" | "partial" | "available" | "declined" | "failed" | "blocked";

/** A season's state by season number; seasons nobody asked for are missing. */
export type SeerrSeasons = Record<number, SeerrState>;

export const SEERR_LABELS: Record<SeerrState, string> = {
  none: "Not requested",
  pending: "Requested · awaiting approval",
  processing: "Requested · on its way",
  partial: "Partly available",
  available: "Available",
  declined: "Request declined",
  failed: "Request failed",
  blocked: "Blocked on Seerr",
};

export interface SeerrInfo {
  url: string;
  autoRequest: boolean;
  tvSeasons: "all" | "first";
  lastError: string | null;
}

export interface JellyfinInfo {
  url: string;
  userId: string;
  userName: string;
  serverName: string;
  intervalMinutes: number;
  enabled: boolean;
  lastSyncAt: string | null;
  lastError: string | null;
  lastResult: { movies: number; episodes: number; shows: number; unmatched: number } | null;
  /** A sync is running now. */
  syncing: boolean;
  progress: TaskProgress | null;
}

export interface PlexInfo {
  serverId: string;
  serverName: string;
  lastImportAt: string;
  movies: number;
  episodes: number;
}

export interface IntegrationsState {
  /** Demo accounts can't connect anything. */
  allowed: boolean;
  seerr: SeerrInfo | null;
  jellyfin: JellyfinInfo | null;
  plex: PlexInfo | null;
}

export const JELLYFIN_INTERVALS = [15, 60, 360, 1440] as const;

export interface TaskProgress {
  step: string;
  done: number;
  total: number;
}

export interface ImportResult {
  movies: { watched: number; added: number };
  shows: { watched: number; added: number };
  episodes: { watched: number; added: number };
  unmatched: string[];
}

/** A Plex import running on the server: scanning, ready to import, importing, done or failed. */
export interface PlexTask {
  id: string;
  phase: "scanning" | "ready" | "importing" | "done" | "error";
  progress: TaskProgress | null;
  result: ImportResult | null;
  error: string | null;
}
