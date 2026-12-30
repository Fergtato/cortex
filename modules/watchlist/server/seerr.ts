import type { ServerContext } from "@cortex/core/server";
import type { MediaType } from "../shared/types";
import type { SeerrSeasons, SeerrState } from "../shared/integrations";
import { call, errorText, IntegrationError, jsonOf, normaliseUrl } from "./net";

/*
 * Seerr client (Jellyseerr and Overseerr share the API): test a connection,
 * read a title's request/availability state, and request it. Everything
 * goes through ctx.outbound with the person's API key (`X-Api-Key`); the
 * key is stored encrypted and never sent to the browser.
 */

const SERVICE = "Seerr";

export interface SeerrCreds {
  url: string;
  apiKey: string;
}

/** The address people paste, minus a trailing /api/v1. */
export const seerrBase = (raw: string) => normaliseUrl(raw, /\/api\/v1$/i);

const headers = (key: string, json = false) => ({ accept: "application/json", "x-api-key": key, ...(json ? { "content-type": "application/json" } : {}) });

async function get(ctx: ServerContext, c: SeerrCreds, path: string, totalMs = 15_000): Promise<any> {
  const res = await call(ctx, SERVICE, `${c.url}/api/v1${path}`, headers(c.apiKey), { idleMs: 10_000, totalMs });
  if (res.status === 401 || res.status === 403) throw new IntegrationError("Seerr rejected the API key.", 400, "auth");
  if (res.status === 404) throw new IntegrationError("Seerr doesn't know that title.", 404, "http");
  if (res.status >= 400) throw new IntegrationError(errorText(res) ?? `Seerr answered HTTP ${res.status}.`, 502, "http");
  return jsonOf<any>(res, "Seerr");
}

/** Checks the address and key: the server's version and whose key it is. */
export async function seerrTest(ctx: ServerContext, c: SeerrCreds): Promise<{ version: string | null; user: string | null }> {
  const me = await get(ctx, c, "/auth/me");
  if (!me || typeof me !== "object" || (me.id === undefined && !me.email)) throw new IntegrationError("That address answered, but not like Seerr. Check the address.", 502, "bad_reply");
  const status = await get(ctx, c, "/status").catch(() => null);
  return { version: status?.version ? String(status.version) : null, user: String(me.displayName ?? me.username ?? me.plexUsername ?? me.jellyfinUsername ?? me.email ?? "") || null };
}

/*
 * Seerr's numbers: media status 1 unknown, 2 pending, 3 processing,
 * 4 partially available, 5 available, 6 blocklisted, 7 deleted (Jellyseerr);
 * request status 1 pending approval, 2 approved, 3 declined, 4 failed,
 * 5 completed.
 */
export function seerrState(raw: any): SeerrState {
  const info = raw?.mediaInfo;
  const requests = ((info?.requests ?? []) as any[]).filter((r) => !r?.is4k);
  const mediaStatus = Number(info?.status ?? 1);
  const latest = requests.sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")))[0];
  const reqStatus = Number(latest?.status ?? 0);
  if (mediaStatus === 5) return "available";
  if (mediaStatus === 4) return "partial";
  if (mediaStatus === 6) return "blocked";
  if (reqStatus === 3 && mediaStatus <= 2) return "declined";
  if (reqStatus === 4) return "failed";
  if (mediaStatus === 3 || reqStatus === 2) return "processing";
  if (mediaStatus === 2 || reqStatus === 1) return "pending";
  return "none";
}

/** Each season's state: what Seerr has for it, else the newest request that names it. */
export function seerrSeasons(raw: any): SeerrSeasons {
  const out: SeerrSeasons = {};
  const requests = ((raw?.mediaInfo?.requests ?? []) as any[]).filter((r) => !r?.is4k).sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")));
  for (const r of requests)
    for (const s of (r.seasons ?? []) as any[]) {
      const st = Number(r.status) === 3 ? 3 : Number(s.status ?? r.status);
      out[Number(s.seasonNumber)] = st === 3 ? "declined" : st === 4 ? "failed" : st === 5 ? "available" : st === 1 ? "pending" : "processing";
    }
  for (const s of (raw?.mediaInfo?.seasons ?? []) as any[]) {
    const st = Number(s.status);
    if (st === 5) out[Number(s.seasonNumber)] = "available";
    else if (st === 4) out[Number(s.seasonNumber)] = "partial";
    else if (st === 3 && !out[Number(s.seasonNumber)]) out[Number(s.seasonNumber)] = "processing";
  }
  return out;
}

export async function seerrStatus(ctx: ServerContext, c: SeerrCreds, type: MediaType, id: number): Promise<{ state: SeerrState; seasons: SeerrSeasons }> {
  try {
    const raw = await get(ctx, c, `/${type}/${id}`);
    return { state: seerrState(raw), seasons: seerrSeasons(raw) };
  } catch (e) {
    // Seerr answers 404 for titles TMDB has but it hasn't cached yet: nothing requested.
    if (e instanceof IntegrationError && e.status === 404) return { state: "none", seasons: {} };
    throw e;
  }
}

/** Requests a title. TV asks for every season, the first one, or one by number. Already requested counts as done. */
export async function seerrRequest(ctx: ServerContext, c: SeerrCreds, type: MediaType, id: number, tvSeasons: "all" | "first" | number): Promise<void> {
  const body: Record<string, unknown> = { mediaType: type, mediaId: id, is4k: false };
  if (type === "tv" && typeof tvSeasons === "number") body.seasons = [tvSeasons];
  else if (type === "tv") {
    // Explicit season numbers work on every Seerr version ("all" only on newer ones).
    const tv = await get(ctx, c, `/tv/${id}`);
    const seasons = ((tv?.seasons ?? []) as any[]).map((s) => Number(s.seasonNumber)).filter((n) => n > 0).sort((a, b) => a - b);
    if (!seasons.length) throw new IntegrationError("Seerr doesn't list any seasons for that show yet.", 409, "http");
    body.seasons = tvSeasons === "first" ? [seasons[0]] : seasons;
  }
  const res = await call(ctx, SERVICE, `${c.url}/api/v1/request`, headers(c.apiKey, true), { method: "POST", body: JSON.stringify(body), idleMs: 15_000, totalMs: 30_000 });
  if (res.status === 401) throw new IntegrationError("Seerr rejected the API key.", 400, "auth");
  if (res.status === 409) return; // already requested
  if (res.status === 403) throw new IntegrationError(errorText(res) ?? "Seerr refused the request (permissions or quota).", 400, "http");
  if (res.status >= 400) {
    const msg = errorText(res);
    if (msg && /already|exists|no seasons/i.test(msg)) return;
    throw new IntegrationError(msg ?? `Seerr answered HTTP ${res.status}.`, 502, "http");
  }
}
