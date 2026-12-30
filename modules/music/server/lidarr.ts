import type { OutboundResponse, ServerContext } from "@cortex/core/server";
import { albumState, type Downloaded, type LidarrAlbum, type LidarrOptions, type QueueItem } from "../shared/types";

/*
 * Lidarr's v1 API, with the person's address and API key (`X-Api-Key`).
 * Every call goes through ctx.outbound, so the private-network policy
 * applies (only admins reach LAN addresses, unless the instance allows it).
 * Failures become a LidarrError with a message fit to show.
 */

export class LidarrError extends Error {
  constructor(
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

export interface Creds {
  url: string;
  apiKey: string;
}

/** Adds http:// when missing; drops trailing slashes and a pasted /api/v1. Keeps a sub-path (reverse proxies). */
export function lidarrBase(raw: string): string {
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new LidarrError("That isn't a web address.", 400);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new LidarrError("Use an http:// or https:// address.", 400);
  const path = u.pathname.replace(/\/+$/, "").replace(/\/api(\/v1)?$/i, "");
  return `${u.protocol}//${u.host}${path}`;
}

const where = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "that address";
  }
};

type Method = "GET" | "POST" | "PUT" | "DELETE";

async function request(ctx: ServerContext, c: Creds, method: Method, path: string, body?: unknown, totalMs = 20_000): Promise<OutboundResponse> {
  const signal = AbortSignal.timeout(totalMs);
  const headers: Record<string, string> = { accept: "application/json", "x-api-key": c.apiKey };
  if (body !== undefined) headers["content-type"] = "application/json";
  try {
    return await ctx.outbound(`${c.url}/api/v1${path}`, headers, { method, body: body === undefined ? undefined : JSON.stringify(body), timeoutMs: 15_000, signal });
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    const msg = String(err?.message ?? "");
    if (signal.aborted || /timed out/.test(msg)) throw new LidarrError(`Lidarr at ${where(c.url)} didn't answer in time.`, 504);
    if (err?.code === "EPRIVATE") throw new LidarrError(`This Cortex isn't allowed to reach private network addresses for your account, so it can't reach Lidarr at ${where(c.url)}. An admin can allow it with PROXY_PRIVATE_NETWORKS=allow.`, 400);
    if (err?.code === "EDEMOLIMIT") throw new LidarrError(msg, 429);
    if (/response too large|upstream closed/.test(msg)) throw new LidarrError(`Lidarr at ${where(c.url)} stopped part way through a reply (too large, or the connection dropped).`);
    if (err?.code === "ECONNREFUSED") throw new LidarrError(`Nothing is answering at ${where(c.url)}. Check the address and port.`);
    if (err?.code === "ENOTFOUND" || err?.code === "EAI_AGAIN") throw new LidarrError(`Couldn't find ${where(c.url)}. Check the address.`);
    if (/certificate|self.signed|SSL|TLS/i.test(msg)) throw new LidarrError(`Lidarr at ${where(c.url)} has an HTTPS certificate Cortex can't verify. Use its http:// address on your network.`);
    throw new LidarrError(`Couldn't reach Lidarr at ${where(c.url)}.`);
  }
}

function errorText(res: OutboundResponse): string | null {
  try {
    const j = res.json<any>();
    const first = Array.isArray(j) ? j[0] : j;
    const m = first?.errorMessage ?? first?.message ?? first?.error;
    return typeof m === "string" && m.length < 300 ? m : null;
  } catch {
    return null;
  }
}

async function call<T>(ctx: ServerContext, c: Creds, method: Method, path: string, body?: unknown, totalMs?: number): Promise<T> {
  const res = await request(ctx, c, method, path, body, totalMs);
  if (res.status === 401 || res.status === 403) throw new LidarrError("Lidarr rejected the API key.", 400);
  if (res.status === 404) throw new LidarrError("Lidarr doesn't have that.", 404);
  if (res.status >= 400) throw new LidarrError(errorText(res) ?? `Lidarr answered HTTP ${res.status}.`, res.status < 500 ? 400 : 502);
  if (method === "DELETE" || res.status === 204) return undefined as T;
  try {
    return res.json<T>();
  } catch {
    throw new LidarrError("That address answered, but not like Lidarr. Check the address.");
  }
}

/* ---------------------------------------------------------------- reads */

export async function status(ctx: ServerContext, c: Creds): Promise<{ version: string | null }> {
  const s = await call<any>(ctx, c, "GET", "/system/status");
  if (!s || typeof s !== "object" || (!s.version && !s.appName)) throw new LidarrError("That address answered, but not like Lidarr. Check the address.");
  if (s.appName && !/lidarr/i.test(String(s.appName))) throw new LidarrError(`That's ${String(s.appName).slice(0, 40)}, not Lidarr.`, 400);
  return { version: s.version ? String(s.version).slice(0, 40) : null };
}

export async function options(ctx: ServerContext, c: Creds): Promise<LidarrOptions> {
  const [q, m, r] = await Promise.all([call<any[]>(ctx, c, "GET", "/qualityprofile"), call<any[]>(ctx, c, "GET", "/metadataprofile"), call<any[]>(ctx, c, "GET", "/rootfolder")]);
  const named = (xs: any[]) => (Array.isArray(xs) ? xs : []).filter((x) => Number.isInteger(x?.id)).map((x) => ({ id: Number(x.id), name: String(x.name ?? `#${x.id}`).slice(0, 100) }));
  return {
    qualityProfiles: named(q),
    metadataProfiles: named(m),
    rootFolders: (Array.isArray(r) ? r : []).filter((x) => typeof x?.path === "string").map((x) => ({ path: String(x.path).slice(0, 500), freeSpace: Number.isFinite(Number(x.freeSpace)) ? Number(x.freeSpace) : null })),
  };
}

/** Whether a metadata profile lists singles; Lidarr's standard one doesn't, and then it never shows or fetches them. */
export async function allowsSingles(ctx: ServerContext, c: Creds, profileId: number): Promise<boolean> {
  const p = await call<any>(ctx, c, "GET", `/metadataprofile/${profileId}`);
  const single = (Array.isArray(p?.primaryAlbumTypes) ? p.primaryAlbumTypes : []).find((t: any) => String(t?.albumType?.name).toLowerCase() === "single");
  return single ? !!single.allowed : true;
}

const https = (u: unknown): string | null => (typeof u === "string" && /^https:\/\/\S+$/.test(u) && u.length < 1000 ? u : null);
const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const image = (imgs: any, ...types: string[]) => {
  for (const t of types) {
    const hit = (Array.isArray(imgs) ? imgs : []).find((i: any) => String(i?.coverType ?? "").toLowerCase() === t && https(i?.remoteUrl));
    if (hit) return https(hit.remoteUrl);
  }
  return null;
};
const counts = (s: any): Downloaded => ({ files: n(s?.trackFileCount), wanted: n(s?.trackCount), total: n(s?.totalTrackCount), size: n(s?.sizeOnDisk) });

export interface LidarrArtist {
  id: number;
  mbid: string;
  name: string;
  monitored: boolean;
  status: string | null;
  picture: string | null;
  banner: string | null;
  albums: number;
  downloaded: Downloaded;
}

export function mapArtist(a: any): LidarrArtist | null {
  if (!Number.isInteger(a?.id) || typeof a?.foreignArtistId !== "string") return null;
  return {
    id: a.id,
    mbid: a.foreignArtistId,
    name: String(a.artistName ?? "Unknown artist").slice(0, 300),
    monitored: !!a.monitored,
    status: typeof a.status === "string" ? a.status.slice(0, 30) : null,
    picture: image(a.images, "poster", "cover", "fanart"),
    banner: image(a.images, "fanart", "banner"),
    albums: n(a.statistics?.albumCount),
    downloaded: counts(a.statistics),
  };
}

export async function artists(ctx: ServerContext, c: Creds): Promise<LidarrArtist[]> {
  const all = await call<any[]>(ctx, c, "GET", "/artist", undefined, 60_000);
  return (Array.isArray(all) ? all : []).map(mapArtist).filter((a): a is LidarrArtist => !!a);
}

export async function artist(ctx: ServerContext, c: Creds, id: number): Promise<LidarrArtist | null> {
  return mapArtist(await call<any>(ctx, c, "GET", `/artist/${id}`));
}

export function mapAlbum(a: any): LidarrAlbum | null {
  if (!Number.isInteger(a?.id) || typeof a?.foreignAlbumId !== "string") return null;
  const d = counts(a.statistics);
  const monitored = !!a.monitored;
  return {
    id: a.id,
    mbid: a.foreignAlbumId,
    title: String(a.title ?? "Untitled").slice(0, 300),
    type: String(a.albumType ?? "Album").slice(0, 30),
    secondaryTypes: (Array.isArray(a.secondaryTypes) ? a.secondaryTypes : []).map((t: any) => String(typeof t === "string" ? t : (t?.name ?? "")).slice(0, 30)).filter(Boolean),
    releaseDate: typeof a.releaseDate === "string" ? a.releaseDate.slice(0, 10) : "",
    cover: image(a.images, "cover", "disc"),
    monitored,
    downloaded: d,
    state: albumState(monitored, d),
  };
}

export async function albums(ctx: ServerContext, c: Creds, artistId: number): Promise<LidarrAlbum[]> {
  const all = await call<any[]>(ctx, c, "GET", `/album?artistId=${artistId}&includeAllArtistAlbums=true`, undefined, 30_000);
  return (Array.isArray(all) ? all : [])
    .map(mapAlbum)
    .filter((a): a is LidarrAlbum => !!a)
    .sort((x, y) => y.releaseDate.localeCompare(x.releaseDate));
}

export async function queue(ctx: ServerContext, c: Creds): Promise<QueueItem[]> {
  const j = await call<any>(ctx, c, "GET", "/queue?page=1&pageSize=50&includeArtist=true&includeAlbum=true");
  return (Array.isArray(j?.records) ? j.records : []).map((r: any) => {
    const size = n(r.size);
    const left = n(r.sizeleft);
    const msgs = (Array.isArray(r.statusMessages) ? r.statusMessages : []).flatMap((m: any) => (Array.isArray(m?.messages) ? m.messages : [])).map(String);
    return {
      id: n(r.id),
      artistName: String(r.artist?.artistName ?? "").slice(0, 200),
      albumTitle: String(r.album?.title ?? r.title ?? "").slice(0, 300),
      status: String(r.trackedDownloadState ?? r.status ?? "queued").slice(0, 40),
      progress: size > 0 ? Math.max(0, Math.min(1, (size - left) / size)) : 0,
      size,
      timeLeft: typeof r.timeleft === "string" ? r.timeleft.slice(0, 20) : null,
      error: r.errorMessage ? String(r.errorMessage).slice(0, 300) : msgs[0]?.slice(0, 300) || null,
    };
  });
}

/* --------------------------------------------------------------- writes */

/** Lidarr's own record for an artist, from its metadata server: the base of an add request. */
export async function lookup(ctx: ServerContext, c: Creds, mbid: string): Promise<any | null> {
  const found = await call<any[]>(ctx, c, "GET", `/artist/lookup?term=${encodeURIComponent(`lidarr:${mbid}`)}`, undefined, 30_000);
  return (Array.isArray(found) ? found : []).find((a) => a?.foreignArtistId === mbid) ?? null;
}

export interface AddOptions {
  qualityProfileId: number;
  metadataProfileId: number;
  rootFolder: string;
  /** Lidarr's monitor option; "none" with `albums` monitors only those. */
  monitor: "all" | "future" | "latest" | "first" | "missing" | "none";
  /** MusicBrainz release-group ids to monitor. */
  albums: string[];
  search: boolean;
}

export async function addArtist(ctx: ServerContext, c: Creds, mbid: string, o: AddOptions): Promise<LidarrArtist> {
  const base = await lookup(ctx, c, mbid);
  if (!base) throw new LidarrError("Lidarr's metadata server doesn't know this artist yet.", 404);
  const created = await call<any>(
    ctx,
    c,
    "POST",
    "/artist",
    {
      ...base,
      id: undefined,
      qualityProfileId: o.qualityProfileId,
      metadataProfileId: o.metadataProfileId,
      rootFolderPath: o.rootFolder,
      monitored: true,
      monitorNewItems: o.monitor === "all" ? "all" : o.monitor === "future" ? "new" : "none",
      addOptions: { monitor: o.monitor, albumsToMonitor: o.albums, monitored: true, searchForMissingAlbums: o.search },
    },
    30_000,
  );
  const a = mapArtist(created);
  if (!a) throw new LidarrError("Lidarr didn't confirm the new artist.");
  return a;
}

export async function setAlbumsMonitored(ctx: ServerContext, c: Creds, albumIds: number[], monitored: boolean) {
  if (albumIds.length) await call(ctx, c, "PUT", "/album/monitor", { albumIds, monitored });
}

export async function setArtistMonitored(ctx: ServerContext, c: Creds, id: number, monitored: boolean) {
  const a = await call<any>(ctx, c, "GET", `/artist/${id}`);
  await call(ctx, c, "PUT", `/artist/${id}`, { ...a, monitored });
}

export async function command(ctx: ServerContext, c: Creds, body: { name: "AlbumSearch"; albumIds: number[] } | { name: "ArtistSearch"; artistId: number } | { name: "RefreshArtist"; artistId: number }) {
  await call(ctx, c, "POST", "/command", body);
}

export async function deleteArtist(ctx: ServerContext, c: Creds, id: number) {
  // the files stay on disk; Cortex never deletes music
  await call(ctx, c, "DELETE", `/artist/${id}?deleteFiles=false&addImportListExclusion=false`);
}
