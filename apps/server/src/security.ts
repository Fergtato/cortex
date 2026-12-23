import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { BlockList, isIP } from "node:net";
import type { Context, MiddlewareHandler, Next } from "hono";
import { config } from "./config";

/*
 * Request-wide security: who may reach private networks, demo-account limits,
 * response headers (CSP and friends) and the Origin check on API writes.
 */

// ------------------------------------------------------- per-request policy

export interface RequestPolicy {
  uid: string;
  /** Refuse private, loopback and link-local addresses for outbound requests. */
  denyPrivate: boolean;
  /** A shared demo account (DEMO_EMAILS): no proxy, no shared AI, small quotas. */
  demo: boolean;
}

export const policyScope = new AsyncLocalStorage<RequestPolicy>();

export const currentPolicy = (): RequestPolicy | undefined => policyScope.getStore();

/** A policy for nested work (ctx.asUser inside a request): never looser than the one in force. */
export function withStricterPolicy(next: RequestPolicy): RequestPolicy {
  const cur = currentPolicy();
  return cur?.denyPrivate ? { ...next, denyPrivate: true } : next;
}

export const isDemoEmail = (email: string | null | undefined) => !!email && config.demoEmails.has(email.trim().toLowerCase());

/**
 * Only admins may follow PROXY_PRIVATE_NETWORKS=allow (talking to home
 * devices is theirs to choose). Everyone else, demo or not, is kept off the
 * host's network.
 */
export function policyFor(uid: string, role: string, email: string | null | undefined): RequestPolicy {
  const demo = isDemoEmail(email);
  const denyPrivate = demo || role !== "admin" || config.proxyPrivateNetworks === "deny";
  return { uid, denyPrivate, demo };
}

/** Whether outbound requests made now must avoid private networks. Outside a request (system work) the instance setting applies. */
export const denyPrivateNow = () => currentPolicy()?.denyPrivate ?? config.proxyPrivateNetworks === "deny";

// Demo accounts: cap how often their requests make the server fetch other sites.
const DEMO_OUTBOUND = { max: 300, windowMs: 10 * 60_000 };
const demoOutbound = new Map<string, number[]>();

/** Throws when a demo account has made too many outbound requests lately. */
export function checkDemoOutbound() {
  const p = currentPolicy();
  if (!p?.demo) return;
  const now = Date.now();
  const hits = (demoOutbound.get(p.uid) ?? []).filter((t) => now - t < DEMO_OUTBOUND.windowMs);
  if (hits.length >= DEMO_OUTBOUND.max) throw Object.assign(new Error("The demo account has made too many requests to other sites. Try again later."), { code: "EDEMOLIMIT" });
  hits.push(now);
  demoOutbound.set(p.uid, hits);
}

// --------------------------------------------------- private address check

const v4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], // "this" network
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // CGNAT
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // link-local, cloud metadata
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15], // benchmarking
  ["224.0.0.0", 4], // multicast
  ["240.0.0.0", 4], // reserved, broadcast
] as const) v4.addSubnet(net, bits, "ipv4");

const v6 = new BlockList();
for (const [net, bits] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7], // unique local
  ["fe80::", 10], // link-local
  ["fec0::", 10], // old site-local
  ["ff00::", 8], // multicast
  ["64:ff9b::", 96], // NAT64 (wraps an IPv4 address)
  ["64:ff9b:1::", 48],
  ["2002::", 16], // 6to4 (wraps an IPv4 address)
] as const) v6.addSubnet(net, bits, "ipv6");

/** The IPv4 address inside an IPv4-mapped/compatible IPv6 address, in either the dotted or hex form. */
function embeddedV4(addr: string): string | null {
  const m = addr.toLowerCase().match(/^::(?:ffff:(?:0:)?)?(.+)$/);
  if (!m) return null;
  const rest = m[1];
  if (isIP(rest) === 4) return rest;
  const hex = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hex) return null;
  const hi = parseInt(hex[1], 16);
  const lo = parseInt(hex[2], 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

/** Loopback, private, link-local, CGNAT, multicast, reserved and unique-local ranges, plus IPv6 forms that wrap them. */
export function isPrivateAddress(raw: string): boolean {
  const addr = raw.replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const family = isIP(addr);
  if (family === 4) return v4.check(addr, "ipv4");
  if (family !== 6) return false;
  const inner = embeddedV4(addr);
  if (inner) return v4.check(inner, "ipv4");
  return v6.check(addr, "ipv6");
}

// --------------------------------------------------------------- headers

/** Hosts that Canvas video embeds load from (see modules/canvas/web/editor/items.tsx). */
const FRAME_HOSTS = ["https://www.youtube-nocookie.com", "https://www.youtube.com", "https://player.vimeo.com"];

/** sha256 hashes of the inline scripts in index.html, for the CSP. */
export function inlineScriptHashes(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
    out.push(`'sha256-${createHash("sha256").update(m[1], "utf8").digest("base64")}'`);
  }
  return out;
}

export function contentSecurityPolicy(scriptHashes: string[]): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${scriptHashes.join(" ")}`.trim(),
    // React style props and theme variables are inline styles.
    "style-src 'self' 'unsafe-inline'",
    // Posters (TMDB), covers (Open Library), link previews and pasted images.
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "font-src 'self' data:",
    "connect-src 'self'",
    `frame-src ${FRAME_HOSTS.join(" ")}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** Headers for every response; HTML also gets the CSP. Responses that set their own CSP (files, proxy) keep it. */
export function securityHeaders(csp: string): MiddlewareHandler {
  return async (c: Context, next: Next) => {
    await next();
    const h = c.res.headers;
    h.set("x-content-type-options", "nosniff");
    h.set("referrer-policy", "strict-origin-when-cross-origin");
    h.set("x-frame-options", "DENY");
    h.set("cross-origin-opener-policy", "same-origin");
    h.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()");
    h.set("x-robots-tag", "noindex, nofollow, noarchive");
    if (!h.has("content-security-policy") && (h.get("content-type") ?? "").startsWith("text/html")) h.set("content-security-policy", csp);
  };
}

// ------------------------------------------------------------ https only

/**
 * On the public address (CORTEX_URL is https), plain http is never served:
 * reads are sent to https and writes refused, so a password is never typed
 * into a page that came over http. HSTS keeps the browser on https after
 * that. Cloudflare sets X-Forwarded-Proto to the visitor's scheme. Other
 * hosts (http://<LAN IP>:8080) are left alone.
 */
export function httpsOnly(): MiddlewareHandler {
  const pub = config.publicUrl ? new URL(config.publicUrl) : null;
  if (!pub || pub.protocol !== "https:") return async (_c, next) => next();
  return async (c, next) => {
    if ((c.req.header("host") ?? "").toLowerCase() !== pub.host.toLowerCase()) return next();
    if ((c.req.header("x-forwarded-proto") ?? "").toLowerCase() === "http") {
      const url = new URL(c.req.url);
      // Never redirect a request that carries an API token: it has already gone out in the clear.
      if (url.pathname.startsWith("/api/v1") || url.pathname === "/api/mcp") return c.json({ error: { code: "forbidden", message: "Use https" } }, 403);
      if (c.req.method === "GET" || c.req.method === "HEAD") return c.redirect(`${pub.origin}${url.pathname}${url.search}`, 301);
      return c.json({ error: "Use https" }, 403);
    }
    await next();
    c.res.headers.set("strict-transport-security", "max-age=31536000");
  };
}

// ------------------------------------------------------------ CSRF guard

/**
 * Defence in depth on top of SameSite=Lax cookies: a browser write to the
 * API must come from this site. Requests without an Origin header (curl, the
 * seed script) are left alone; they carry no ambient browser cookies.
 */
export function originCheck(): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method;
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next();
    const origin = c.req.header("origin");
    if (!origin) return next();
    const allowed = new Set([new URL(c.req.url).origin]);
    if (config.publicUrl) allowed.add(new URL(config.publicUrl).origin);
    const host = c.req.header("host");
    if (host) {
      allowed.add(`http://${host}`);
      allowed.add(`https://${host}`);
    }
    if (!allowed.has(origin)) return c.json({ error: "Cross-site request refused" }, 403);
    return next();
  };
}
