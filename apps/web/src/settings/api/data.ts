import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@cortex/core";

/* Settings → API: types and queries for the person's own tokens (`/api/tokens`). */

export type Access = "read" | "write";
export type Scopes = Record<string, Access>;

export interface TokenInfo {
  id: string;
  name: string;
  hint: string;
  scopes: Scopes;
  allowDelete: boolean;
  ratePerMin: number;
  expiresAt: string | null;
  expired: boolean;
  disabled: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  requestCount: number;
  clientName: string | null;
  lastIp: string | null;
  today: number;
}

export interface TokensState {
  tokens: TokenInfo[];
  apps: { id: string; name: string; note?: string }[];
  zone: string;
  zoneSet: boolean;
  publicUrl: string | null;
}

export interface ActivityRow {
  id: string;
  at: string;
  via: "rest" | "mcp";
  op: string;
  summary: string;
  status: number;
  code: string;
  ip: string;
  ms: number;
}

export const RATES = [10, 30, 60, 120, 300] as const;
export const EXPIRIES: { value: string; label: string; days: number | null }[] = [
  { value: "30", label: "30 days", days: 30 },
  { value: "90", label: "90 days", days: 90 },
  { value: "365", label: "A year", days: 365 },
  { value: "never", label: "Never", days: null },
];

export const KEY = ["api-tokens"] as const;

export function useTokens() {
  // Counts change while the page is open (agents keep calling), so it stays fresh.
  return useQuery({ queryKey: KEY, queryFn: () => api<TokensState>("/tokens"), refetchOnMount: "always", refetchInterval: 30_000 });
}

export function useRefreshTokens() {
  const qc = useQueryClient();
  // The time zone lives in the settings row too, so the shared settings query must see it.
  return () => Promise.all([qc.invalidateQueries({ queryKey: KEY }), qc.invalidateQueries({ queryKey: ["settings"] })]);
}

export function useUsage(id: string) {
  return useQuery({ queryKey: [...KEY, id, "usage"], queryFn: () => api<{ days: { day: string; count: number }[] }>(`/tokens/${id}/usage`), refetchOnMount: "always", refetchInterval: 30_000 });
}

export const patchToken = (id: string, json: Record<string, unknown>) => api<TokenInfo>(`/tokens/${id}`, { method: "PATCH", json });

export const browserZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

export const allZones = (): string[] => {
  const f = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
  return typeof f === "function" ? f("timeZone") : [browserZone()];
};

/** "Lists, Calendar +3 · read and write · deletes" */
export function scopeSummary(t: Pick<TokenInfo, "scopes" | "allowDelete">, names: Map<string, string>): string {
  const ids = Object.keys(t.scopes);
  if (!ids.length) return "No apps";
  const shown = ids.slice(0, 2).map((id) => names.get(id) ?? id);
  const apps = shown.join(", ") + (ids.length > 2 ? ` +${ids.length - 2}` : "");
  const levels = new Set(Object.values(t.scopes));
  const level = levels.size > 1 ? "mixed" : levels.has("write") ? "read and write" : "read only";
  return [apps, level, ...(t.allowDelete ? ["deletes"] : [])].join(" · ");
}

export const ago = (iso: string | null) => {
  if (!iso) return "Never";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "Just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
};

export function statusOf(t: TokenInfo): { label: string; tone: "positive" | "neutral" | "negative" } {
  if (t.disabled) return { label: "Off", tone: "neutral" };
  if (t.expired) return { label: "Expired", tone: "negative" };
  return { label: "On", tone: "positive" };
}
