import type { OutboundResponse, ServerContext } from "@cortex/core/server";

/*
 * One guarded request to a media server someone named (Plex, Seerr,
 * Jellyfin), through ctx.outbound so the private-network policy applies.
 * Every call has two limits: the socket going quiet (`idleMs`) and the whole
 * request taking too long (`totalMs`, which catches a slow trickle through a
 * relay). Failures become an IntegrationError with a message fit to show.
 */

export class IntegrationError extends Error {
  constructor(
    message: string,
    public status = 502,
    /** Machine-readable reason, for callers that react to it (paging, fallbacks). */
    public code?: "auth" | "too_large" | "timeout" | "private" | "unreachable" | "bad_reply" | "http",
  ) {
    super(message);
  }
}

export interface CallOptions {
  method?: "GET" | "POST";
  body?: string;
  idleMs?: number;
  totalMs?: number;
}

/** "http://host:port" (or with a sub-path) for messages: never the query string, which can carry a token. */
export const displayBase = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}`;
  } catch {
    return "that address";
  }
};

export async function call(ctx: ServerContext, service: string, url: string, headers: Record<string, string>, opts: CallOptions = {}): Promise<OutboundResponse> {
  const where = displayBase(url);
  const signal = AbortSignal.timeout(opts.totalMs ?? 60_000);
  try {
    return await ctx.outbound(url, headers, { method: opts.method ?? "GET", body: opts.body, timeoutMs: opts.idleMs ?? 15_000, signal });
  } catch (e) {
    const err = e as NodeJS.ErrnoException;
    const msg = String(err?.message ?? "");
    if (signal.aborted) throw new IntegrationError(`${service} at ${where} didn't finish answering in time.`, 504, "timeout");
    if (err?.code === "EPRIVATE") {
      throw new IntegrationError(`This Cortex isn't allowed to reach private network addresses for your account, so it can't reach ${service} at ${where}. An admin can allow it with PROXY_PRIVATE_NETWORKS=allow.`, 400, "private");
    }
    if (err?.code === "EDEMOLIMIT") throw new IntegrationError(msg, 429, "http");
    if (err?.code === "ABORT" || err?.name === "TimeoutError" || err?.name === "AbortError" || /timed out/.test(msg)) {
      throw new IntegrationError(`${service} at ${where} didn't answer in time.`, 504, "timeout");
    }
    // Over the 5 MB cap the socket is destroyed and the read ends as "upstream closed"; a relay dropping a long reply looks the same.
    if (/response too large|upstream closed/.test(msg)) throw new IntegrationError(`${service} at ${where} stopped part way through a reply (too large, or the connection dropped).`, 502, "too_large");
    if (err?.code === "ECONNREFUSED") throw new IntegrationError(`Nothing is answering at ${where}. Check the address and port.`, 502, "unreachable");
    if (err?.code === "ENOTFOUND" || err?.code === "EAI_AGAIN") throw new IntegrationError(`Couldn't find ${where}. Check the address.`, 502, "unreachable");
    if (err?.code === "EHOSTUNREACH" || err?.code === "ENETUNREACH") throw new IntegrationError(`Couldn't reach ${where} from this Cortex's network.`, 502, "unreachable");
    if (/certificate|self.signed|SSL|TLS/i.test(msg) || err?.code === "DEPTH_ZERO_SELF_SIGNED_CERT") {
      throw new IntegrationError(`${service} at ${where} has an HTTPS certificate Cortex can't verify. Use its http:// address on your network, or a valid certificate.`, 502, "unreachable");
    }
    throw new IntegrationError(`Couldn't reach ${service} at ${where}${msg ? `: ${msg}` : "."}`, 502, "unreachable");
  }
}

/** Parses a JSON reply, or explains that the address isn't the service. */
export function jsonOf<T>(res: OutboundResponse, service: string): T {
  try {
    return res.json<T>();
  } catch {
    throw new IntegrationError(`That address answered, but not like ${service}. Check the address.`, 502, "bad_reply");
  }
}

/** A readable message from a JSON error body, if there is one. */
export function errorText(res: OutboundResponse): string | null {
  try {
    const j = res.json<any>();
    const m = j?.message ?? j?.error ?? j?.title;
    return typeof m === "string" && m.length < 300 ? m : null;
  } catch {
    return null;
  }
}

/** Runs `fn` over items with at most `n` at a time, in order of results. */
export async function pool<T, R>(items: T[], n: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/** Adds http:// when missing, drops trailing slashes. Keeps a sub-path (reverse proxies). */
export function normaliseUrl(raw: string, stripSuffix?: RegExp): string {
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`;
  const u = new URL(s);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new IntegrationError("Use an http:// or https:// address.", 400);
  let path = u.pathname.replace(/\/+$/, "");
  if (stripSuffix) path = path.replace(stripSuffix, "");
  return `${u.protocol}//${u.host}${path}`;
}
