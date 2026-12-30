import { readFileSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { AppEnv, InstanceInfo, ServerContext, SearchHit } from "@cortex/core/server";
import { countUsers, createAuth, migrateAuth } from "./auth";
import { config } from "./config";
import { aiRouter, createAiService } from "./ai";
import { connectionsRouter, decryptToken, encryptToken, openUpstream, proxyRouter, upstreamRequest } from "./connections";
import { createDb } from "./db";
import { filesRouter, saveUserFile } from "./files";
import { imageRoutes } from "./images";
import { backupsRouter, startBackups } from "./backups";
import { privateRouter } from "./private";
import { startJobs } from "./jobs";
import { createAutomationCatalog, createEventBus } from "./automation";
import { migrate } from "./migrate";
import { SERVER_MODULES } from "./modules";
import { settingsRouter } from "./settings";
import { startTrashPurge, trashMiddleware, trashRouter } from "./trash";
import { demoRouter, startDemoReset } from "./demo";
import { publicProxyUrl } from "./egress";
import { onRateLimited, tokenGate } from "./api/gate";
import { coreOps, testOps } from "./api/core-ops";
import { buildRegistry } from "./api/registry";
import { indexHandler, restRouter } from "./api/rest";
import { mcpRouter } from "./api/mcp";
import { manageRouter } from "./api/manage";
import { logRateLimited, pruneActivity } from "./api/activity";
import { checkDemoOutbound, currentPolicy, contentSecurityPolicy, inlineScriptHashes, httpsOnly, isDemoEmail, originCheck, policyFor, policyScope, securityHeaders, withStricterPolicy } from "./security";

const { db, dialect } = createDb();
const headersFor = (headers: Record<string, string>, body?: Buffer) => ({ "user-agent": "Cortex", ...headers, ...(body ? { "content-length": String(body.length) } : {}) });
const checkUrl = (url: string) => {
  const target = new URL(url);
  if (target.protocol !== "http:" && target.protocol !== "https:") throw new Error("Only http and https URLs are allowed.");
  return target;
};
const outbound: ServerContext["outbound"] = async (url, headers = {}, init = {}) => {
  const target = checkUrl(url);
  checkDemoOutbound();
  const body = init.body !== undefined ? Buffer.from(init.body) : undefined;
  const res = await upstreamRequest(target, { method: init.method ?? "GET", headers: headersFor(headers, body), body, timeoutMs: init.timeoutMs, signal: init.signal });
  const text = () => res.body.toString("utf8");
  return { status: res.status, headers: res.headers, text, json: <T,>() => JSON.parse(text()) as T, bytes: () => new Uint8Array(res.body) };
};
const outboundStream: ServerContext["outboundStream"] = async (url, headers = {}, init = {}) => {
  const target = checkUrl(url);
  checkDemoOutbound();
  const body = init.body !== undefined ? Buffer.from(init.body) : undefined;
  const { status, headers: h, res } = await openUpstream(target, { method: init.method ?? "GET", headers: headersFor(headers, body), body, timeoutMs: init.timeoutMs, signal: init.signal });
  return { status, headers: h, chunks: res as AsyncIterable<Uint8Array> };
};
const aiTransport = { request: outbound, stream: outboundStream };
const ctx: ServerContext = {
  db,
  dialect,
  dataDir: config.dataDir,
  secrets: { encrypt: encryptToken, decrypt: decryptToken },
  outbound,
  outboundStream,
  publicProxy: publicProxyUrl,
  ai: createAiService(db, aiTransport),
  files: { save: (uid, data, name, type) => saveUserFile(db, config.dataDir, uid, data, name, type) },
  // A module whose agenda fails is left out rather than breaking Calendar.
  agenda: async (uid, range) =>
    (
      await Promise.all(
        SERVER_MODULES.filter((m) => m.agenda && (!range.sources || range.sources.includes(m.id))).map((m) =>
          m.agenda!(ctx, uid, range).catch((err) => {
            console.error(`[agenda] ${m.id}:`, err);
            return [];
          }),
        ),
      )
    ).flat(),
  asUser: async (uid, fn) => {
    const u = (await db.selectFrom("user").select(["role", "email"]).where("id", "=", uid).executeTakeFirst()) as { role?: string | null; email?: string } | undefined;
    return policyScope.run(withStricterPolicy(policyFor(uid, u?.role ?? "user", u?.email)), fn);
  },
  savedConnection: async (fn) => {
    const uid = currentPolicy()?.uid;
    if (!uid) return fn();
    const u = (await db.selectFrom("user").select(["role", "email"]).where("id", "=", uid).executeTakeFirst()) as { role?: string | null; email?: string } | undefined;
    return policyScope.run(policyFor(uid, u?.role ?? "user", u?.email), fn);
  },
  publicOnly: (fn) => {
    const cur = currentPolicy();
    return policyScope.run({ uid: cur?.uid ?? "", demo: cur?.demo ?? false, denyPrivate: true }, fn);
  },
  privateDenied: () => !!currentPolicy()?.denyPrivate,
  events: createEventBus(db),
  automation: createAutomationCatalog(SERVER_MODULES, () => ctx),
  isDemo: async (uid) => {
    const u = (await db.selectFrom("user").select("email").where("id", "=", uid).executeTakeFirst()) as { email?: string } | undefined;
    return isDemoEmail(u?.email);
  },
};
const auth = createAuth(db, dialect);

await migrateAuth(auth);
await migrate(db, SERVER_MODULES);

const app = new Hono<AppEnv>();
const indexHtml = config.webDist ? readFileSync(join(config.webDist, "index.html"), "utf8") : "";

// ---- every response: security headers (CSP on HTML), no stack traces ----
app.use("*", securityHeaders(contentSecurityPolicy(inlineScriptHashes(indexHtml))));
app.use("*", httpsOnly());
app.onError((err, c) => {
  console.error(`[error] ${c.req.method} ${c.req.path}:`, err);
  return c.json({ error: "Something went wrong" }, 500);
});
const tooLarge = (c: any) => c.json({ error: "Request too large" }, 413);
// Signed-out requests get a small body; uploads and backups get room.
app.use("/api/auth/*", bodyLimit({ maxSize: 64 * 1024, onError: tooLarge }));
app.use("/api/files", bodyLimit({ maxSize: config.maxUploadBytes + 1024 * 1024, onError: tooLarge }));
app.use("/api/*", async (c, next) => (c.req.path.startsWith("/api/auth/") || c.req.path === "/api/files" || c.req.path.startsWith("/api/v1") || c.req.path === "/api/mcp" ? next() : bodyLimit({ maxSize: 50 * 1024 * 1024, onError: tooLarge })(c, next)));

// Nothing here is for search engines or AI crawlers: everything is behind sign-in.
app.get("/robots.txt", (c) => c.text("User-agent: *\nDisallow: /\n"));

// ---- public ----
app.on(["GET", "POST"], "/api/auth/*", (c) => auth.handler(c.req.raw));

app.get("/api/instance", async (c) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
  const info: InstanceInfo = {
    needsSetup: (await countUsers(db)) === 0,
    allowSignup: config.allowSignup,
    version: config.version,
    demo: isDemoEmail(session?.user.email),
  };
  return c.json(info);
});

app.get("/api/health", (c) => c.json({ ok: true }));

// ---- public webhooks (`CortexServerModule.hooks`): before the Origin and
// session checks, so the module authenticates each request itself (a long
// secret in the path). Small bodies, and a per-address rate limit.
const hookHits = new Map<string, number[]>();
const HOOK_LIMIT = { max: 60, windowMs: 60_000 };
for (const mod of SERVER_MODULES) {
  if (!mod.hooks) continue;
  const base = `/api/${mod.id}/hook`;
  app.use(`${base}/*`, bodyLimit({ maxSize: 64 * 1024, onError: tooLarge }));
  app.use(`${base}/*`, async (c, next) => {
    const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming;
    const ip = (config.trustedIpHeader && c.req.header(config.trustedIpHeader)) || incoming?.socket?.remoteAddress || "unknown";
    const now = Date.now();
    const hits = (hookHits.get(ip) ?? []).filter((t) => now - t < HOOK_LIMIT.windowMs);
    if (hits.length >= HOOK_LIMIT.max) return c.json({ error: "Too many requests" }, 429);
    hits.push(now);
    hookHits.set(ip, hits);
    if (hookHits.size > 10_000) hookHits.delete(hookHits.keys().next().value!);
    return next();
  });
  app.route(base, mod.hooks(ctx));
}

// ---- API tokens (/api/v1, /api/mcp): a bearer token, never a session cookie ----
for (const path of ["/api/v1", "/api/v1/*", "/api/mcp"]) {
  app.use(path, bodyLimit({ maxSize: 1024 * 1024, onError: tooLarge }));
  app.use(path, tokenGate(ctx) as any);
  app.use(path, trashMiddleware(db));
}
const registry = buildRegistry(SERVER_MODULES, [...coreOps(ctx, SERVER_MODULES), ...(process.env.NODE_ENV === "test" ? testOps() : [])]);
onRateLimited((c, row, ip) => logRateLimited(db, { userId: row.userId, tokenId: row.id, via: c.req.path === "/api/mcp" ? "mcp" : "rest", op: "-", ip }));
const apiUrl = (c?: { req: { url: string } }) => config.publicUrl ?? (c ? new URL(c.req.url).origin : `http://localhost:${config.port}`);
app.route("/api/mcp", mcpRouter(ctx, registry, SERVER_MODULES) as any);
app.get("/api/v1/", indexHandler(registry) as any);
app.route("/api/v1", restRouter(ctx, registry, SERVER_MODULES, () => apiUrl()) as any);

// ---- everything else under /api needs a session ----
app.use("/api/*", originCheck());
app.use("/api/*", async (c, next) => {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return c.json({ error: "Not signed in" }, 401);
  const role = (session.user as { role?: string }).role ?? "user";
  const policy = policyFor(session.user.id, role, session.user.email);
  c.set("userId", session.user.id);
  c.set("userRole", role);
  c.set("isDemo", policy.demo);
  await policyScope.run(policy, next);
});
app.use("/api/*", trashMiddleware(db));

app.route("/api/settings", settingsRouter(ctx));
app.route("/api/tokens", manageRouter(ctx, registry, () => config.publicUrl ?? null));
app.route("/api/trash", trashRouter(db));
app.route("/api/files", filesRouter(ctx));
app.route("/api/images", imageRoutes(ctx));
app.route("/api/connections", connectionsRouter(ctx));
app.route("/api/proxy", proxyRouter(ctx));
app.route("/api/ai", aiRouter(ctx, aiTransport));
app.route("/api/demo", demoRouter(ctx));
app.route("/api/private", privateRouter(ctx, SERVER_MODULES));
app.route("/api/backups", backupsRouter(ctx));

// Global search (Ctrl+K): every module's `search` hook at once. A module that
// fails or is slow is left out rather than holding up the rest.
async function askAll(ms: number, asks: { id: string; run: () => Promise<SearchHit[]> }[], per: number) {
  const lists = await Promise.all(
    asks.map(({ id, run }) =>
      Promise.race([
        run().catch((err) => {
          console.error(`[search] ${id}:`, (err as Error)?.message ?? err);
          return [];
        }),
        new Promise<SearchHit[]>((r) => setTimeout(() => r([]), ms)),
      ]).then((hits) => hits.slice(0, per)),
    ),
  );
  return lists.flat();
}
app.get("/api/search", async (c) => {
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return c.json({ hits: [] });
  const uid = c.get("userId");
  return c.json({ hits: await askAll(2500, SERVER_MODULES.filter((m) => m.search).map((m) => ({ id: m.id, run: () => m.search!(ctx, uid, q, 8) })), 8) });
});
// Titles nobody has saved yet, from the apps' public catalogues. Apart from the
// search above so its answers never wait for another site. `apps` lists the
// apps that are on.
app.get("/api/search/catalogue", async (c) => {
  const q = (c.req.query("q") ?? "").trim().slice(0, 100);
  if (q.length < 3) return c.json({ hits: [] });
  const uid = c.get("userId");
  const apps = new Set((c.req.query("apps") ?? "").split(","));
  return c.json({ hits: await askAll(8000, SERVER_MODULES.filter((m) => m.searchCatalogue && apps.has(m.id)).map((m) => ({ id: m.id, run: () => m.searchCatalogue!(ctx, uid, q, 6) })), 6) });
});
for (const mod of SERVER_MODULES) {
  if (mod.routes) app.route(`/api/${mod.id}`, mod.routes(ctx));
}
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

// ---- the SPA (production; in dev Vite serves it and proxies /api here) ----
if (config.webDist) {
  const root = config.webDist;
  app.use(
    "/assets/*",
    serveStatic({
      root,
      onFound: (_p, c) => c.header("cache-control", "public, max-age=31536000, immutable"),
    }),
  );
  app.use("*", serveStatic({ root }));
  // Deep links (/notes/…, /finance/…) all load the app shell.
  app.get("*", (c) => {
    c.header("cache-control", "no-cache");
    return c.html(indexHtml);
  });
}

const stopJobs = startJobs(ctx, SERVER_MODULES);
const pruneTimer = setInterval(() => pruneActivity(db).catch((e) => console.error("[api] prune failed:", e)), 24 * 60 * 60_000);
pruneTimer.unref();
pruneActivity(db).catch(() => {});
const stopModules = SERVER_MODULES.map((m) => m.start?.(ctx)).filter((f): f is () => void => typeof f === "function");
startTrashPurge(db);
startDemoReset(ctx);
startBackups(ctx);
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`[cortex] listening on :${info.port} (${dialect}, data in ${config.dataDir})`);
});

const shutdown = () => {
  stopJobs();
  stopModules.forEach((f) => f());
  server.close();
  void db.destroy().finally(() => process.exit(0));
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
