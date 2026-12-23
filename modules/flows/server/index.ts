import { flowsApi } from "./api";
import { createHash, randomBytes } from "node:crypto";
import { Hono, type Context } from "hono";
import { sql, type Kysely } from "kysely";
import { z } from "zod";
import { forUser, newId, rowsWhere, textMatch, trash, type AppEnv, type CortexServerModule, type SearchHit, type ServerContext } from "@cortex/core/server";
import { nextRun } from "../shared/schedule";
import { MANUAL, SCHEDULE, WEBHOOK, type FlowGraph } from "../shared/types";
import { builtinActions, builtinTriggers } from "./builtins";
import { migrations, now, num, parseJson, T, toFlow, toNotification, toRun, type FlowRow } from "./db";
import { createEngine, nowVars, type Engine } from "./engine";
import { checkGraph, flowInput, flowPatch, graphSchema, ID, scheduleOf } from "./schema";

/*
 * Flows server: flows (CRUD, enable, duplicate, run, test), the catalogue
 * of every module's triggers and actions, runs, notifications, the
 * webhook endpoint and the minute job (schedules, waits, clean-up).
 */

const RUN_DAYS = 30;
const MAX_RUNS_PER_PERSON = 1000;

let engine: Engine | null = null;
const engineFor = (ctx: ServerContext) => (engine ??= createEngine(ctx));

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const newSecret = () => randomBytes(32).toString("base64url");
const SECRET = /^[A-Za-z0-9_-]{40,64}$/;

/** Drops duplicate wires so a run never follows the same wire twice. */
function normalize(g: FlowGraph): FlowGraph {
  const seen = new Set<string>();
  return { nodes: g.nodes, edges: g.edges.filter((e) => (seen.has(`${e.from}:${e.port}:${e.to}`) ? false : (seen.add(`${e.from}:${e.port}:${e.to}`), true))) };
}

/** Re-indexes a flow's trigger nodes (event type, next scheduled start). */
async function indexTriggers(db: Kysely<any>, userId: string, flowId: string, graph: FlowGraph, enabled: boolean, tz: string) {
  const u = forUser(db, userId);
  await u.deleteFrom(T.triggers).where("flow_id", "=", flowId).execute();
  const rows = graph.nodes
    .filter((n) => n.kind === "trigger")
    .map((n) => {
      const spec = n.type === SCHEDULE ? scheduleOf(n.params) : null;
      const next = enabled && spec ? nextRun(spec, tz, Date.now()) : null;
      return { flow_id: flowId, node_id: n.id, type: n.type, next_run_at: next === null ? null : new Date(next).toISOString() };
    });
  if (rows.length) await u.insertInto(T.triggers, rows).execute();
}

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const db = ctx.db;
  const eng = engineFor(ctx);
  const q = (c: Context<AppEnv>) => forUser(db, c.get("userId"));
  const bad = (c: Context, msg: string) => c.json({ error: msg }, 400);
  const body = async <S extends z.ZodTypeAny>(c: Context, s: S): Promise<z.infer<S> | null> => {
    const r = s.safeParse(await c.req.json().catch(() => null));
    return r.success ? r.data : null;
  };
  const hookPath = (r: FlowRow) => {
    if (!r.hook_secret) return null;
    try {
      return `/api/flows/hook/${ctx.secrets.decrypt(r.hook_secret)}`;
    } catch {
      return null;
    }
  };
  async function load(c: Context<AppEnv>, id: string) {
    return (await q(c).selectFrom(T.flows).selectAll().where("id", "=", id).executeTakeFirst()) as FlowRow | undefined;
  }
  async function present(c: Context<AppEnv>, rows: FlowRow[]) {
    const next = new Map<string, string>();
    const trig = (await q(c).selectFrom(T.triggers).select(["flow_id", "next_run_at"]).where("next_run_at", "is not", null).execute()) as { flow_id: string; next_run_at: string }[];
    for (const t of trig) if (!next.has(t.flow_id) || t.next_run_at < next.get(t.flow_id)!) next.set(t.flow_id, t.next_run_at);
    return rows.map((r) => toFlow(r, hookPath(r), next.get(r.id) ?? null));
  }
  /** Saves graph-related columns; makes a webhook secret the first time a webhook trigger appears. */
  async function save(c: Context<AppEnv>, id: string, input: Omit<z.infer<typeof flowInput>, "graph"> & { graph: FlowGraph }, existing?: FlowRow) {
    const graph = normalize(input.graph);
    const uid = c.get("userId");
    const set: Record<string, unknown> = { name: input.name, kind: input.kind, enabled: input.enabled ? 1 : 0, graph: JSON.stringify(graph), tz: input.tz, updated_at: now() };
    if (input.enabled && existing && !num(existing.enabled)) Object.assign(set, { error_count: 0, disabled_reason: null });
    if (graph.nodes.some((n) => n.type === WEBHOOK) && !existing?.hook_hash) {
      const s = newSecret();
      Object.assign(set, { hook_hash: sha(s), hook_secret: ctx.secrets.encrypt(s) });
    }
    await db.transaction().execute(async (trx) => {
      const u = forUser(trx, uid);
      if (existing) await u.updateTable(T.flows).set(set).where("id", "=", id).execute();
      else await u.insertInto(T.flows, { id, error_count: 0, disabled_reason: null, last_run_at: null, last_run_status: null, hook_hash: null, hook_secret: null, created_at: now(), ...set }).execute();
      await indexTriggers(trx, uid, id, graph, input.enabled, input.tz);
    });
  }

  // ---- catalogue
  app.get("/catalog", async (c) => {
    const demo = c.get("isDemo");
    return c.json({ triggers: ctx.automation.triggers(), actions: ctx.automation.actions().filter((a) => !(demo && a.noDemo)) });
  });
  app.get("/catalog/choices", async (c) => {
    const kind = c.req.query("kind") === "trigger" ? "trigger" : "action";
    const id = c.req.query("id") ?? "";
    const key = c.req.query("key") ?? "";
    if (!id || !key) return bad(c, "Expected id and key");
    try {
      return c.json({ options: (await ctx.automation.choices(kind, id, key, c.get("userId"))).slice(0, 500) });
    } catch (err) {
      console.error("[flows] choices:", err);
      return c.json({ options: [] });
    }
  });

  // ---- flows
  app.get("/", async (c) => c.json({ flows: await present(c, (await q(c).selectFrom(T.flows).selectAll().orderBy("created_at", "desc").execute()) as FlowRow[]) }));

  app.post("/", async (c) => {
    const b = await body(c, flowInput);
    if (!b) return bad(c, "That flow isn't valid.");
    const problem = checkGraph(b.graph, b.enabled);
    if (problem) return bad(c, problem);
    const id = newId();
    await save(c, id, b);
    return c.json((await present(c, [(await load(c, id))!]))[0], 201);
  });

  app.put("/:id", async (c) => {
    const id = c.req.param("id");
    const row = await load(c, id);
    if (!row) return c.json({ error: "That flow doesn't exist." }, 404);
    const b = await body(c, flowInput);
    if (!b) return bad(c, "That flow isn't valid.");
    const problem = checkGraph(b.graph, b.enabled);
    if (problem) return bad(c, problem);
    await save(c, id, b, row);
    return c.json((await present(c, [(await load(c, id))!]))[0]);
  });

  app.patch("/:id", async (c) => {
    const id = c.req.param("id");
    const row = await load(c, id);
    if (!row) return c.json({ error: "That flow doesn't exist." }, 404);
    const b = await body(c, flowPatch);
    if (!b) return bad(c, "Invalid change");
    const graph = parseJson<FlowGraph>(row.graph, { nodes: [], edges: [] });
    if (b.enabled) {
      const problem = checkGraph(graph, true);
      if (problem) return bad(c, problem);
    }
    const set: Record<string, unknown> = { updated_at: now() };
    if (b.name !== undefined) set.name = b.name;
    if (b.enabled !== undefined) {
      set.enabled = b.enabled ? 1 : 0;
      if (b.enabled) Object.assign(set, { error_count: 0, disabled_reason: null });
    }
    await db.transaction().execute(async (trx) => {
      await forUser(trx, c.get("userId")).updateTable(T.flows).set(set).where("id", "=", id).execute();
      if (b.enabled !== undefined) await indexTriggers(trx, c.get("userId"), id, graph, b.enabled, row.tz);
    });
    return c.json((await present(c, [(await load(c, id))!]))[0]);
  });

  app.delete("/:id", async (c) => {
    const id = c.req.param("id");
    const uid = c.get("userId");
    const flows = await rowsWhere(db, uid, T.flows, "id", [id]);
    if (!flows.length) return c.json({ error: "That flow doesn't exist." }, 404);
    trash({ module: "flows", kind: "flow", title: String(flows[0].name || "Flow"), rows: { [T.flows]: flows, [T.triggers]: await rowsWhere(db, uid, T.triggers, "flow_id", [id]), [T.pending]: await rowsWhere(db, uid, T.pending, "flow_id", [id]) } });
    await db.transaction().execute(async (trx) => {
      const u = forUser(trx, uid);
      await u.deleteFrom(T.pending).where("flow_id", "=", id).execute();
      await u.deleteFrom(T.triggers).where("flow_id", "=", id).execute();
      await u.deleteFrom(T.flows).where("id", "=", id).execute();
    });
    return c.body(null, 204);
  });

  app.post("/:id/duplicate", async (c) => {
    const row = await load(c, c.req.param("id"));
    if (!row) return c.json({ error: "That flow doesn't exist." }, 404);
    const id = newId();
    await save(c, id, { name: `${row.name} copy`.slice(0, 120), kind: row.kind === "advanced" ? "advanced" : "simple", enabled: false, graph: parseJson<FlowGraph>(row.graph, { nodes: [], edges: [] }), tz: row.tz });
    return c.json((await present(c, [(await load(c, id))!]))[0], 201);
  });

  /** A new webhook address (the old one stops working). */
  app.post("/:id/hook", async (c) => {
    const id = c.req.param("id");
    if (!(await load(c, id))) return c.json({ error: "That flow doesn't exist." }, 404);
    const s = newSecret();
    await q(c).updateTable(T.flows).set({ hook_hash: sha(s), hook_secret: ctx.secrets.encrypt(s) }).where("id", "=", id).execute();
    return c.json({ hookPath: `/api/flows/hook/${s}` });
  });

  /**
   * Runs the flow for real now: from its Run-button triggers, or else from
   * every trigger with the given data, the last real run's, or samples.
   */
  app.post("/:id/run", async (c) => {
    const row = await load(c, c.req.param("id"));
    if (!row) return c.json({ error: "That flow doesn't exist." }, 404);
    const b = (await c.req.json().catch(() => ({}))) as { triggerData?: unknown };
    const graph = parseJson<FlowGraph>(row.graph, { nodes: [], edges: [] });
    const manual = graph.nodes.filter((n) => n.kind === "trigger" && n.type === MANUAL);
    const starts = manual.length ? manual : graph.nodes.filter((n) => n.kind === "trigger");
    if (!starts.length) return bad(c, "Add a trigger first.");
    let data: Record<string, unknown>;
    if (manual.length) {
      const n = nowVars(row.tz);
      data = { date: n.date, time: n.time };
    } else if (b.triggerData && typeof b.triggerData === "object") data = b.triggerData as Record<string, unknown>;
    else {
      const last: any = await q(c).selectFrom(T.runs).select("trigger_data").where("flow_id", "=", row.id).where("trigger", "=", starts[0].type).where("status", "!=", "skipped").orderBy("started_at", "desc").limit(1).executeTakeFirst();
      data = last ? parseJson(last.trigger_data, {}) : eng.sampleData(starts[0].type, row.tz);
    }
    const runId = await eng.start(row, starts.map((n) => n.id), data, "manual");
    if (!runId) return c.json({ error: "The run was skipped (rate limit)." }, 429);
    const run = await q(c).selectFrom(T.runs).selectAll().where("id", "=", runId).executeTakeFirst();
    return c.json(toRun(run));
  });

  /** A dry run of the editor's current (maybe unsaved) graph. */
  app.post("/test", async (c) => {
    const b = await body(c, z.object({ graph: graphSchema, tz: flowInput.shape.tz, flowId: ID.optional(), triggerData: z.record(z.string(), z.unknown()).optional() }));
    if (!b) return bad(c, "That flow isn't valid.");
    const problem = checkGraph(b.graph, false);
    if (problem) return bad(c, problem);
    let data = b.triggerData ?? null;
    const first = b.graph.nodes.find((n) => n.kind === "trigger");
    if (!data && b.flowId && first) {
      const last: any = await q(c).selectFrom(T.runs).select("trigger_data").where("flow_id", "=", b.flowId).where("trigger", "=", first.type).where("status", "!=", "skipped").orderBy("started_at", "desc").limit(1).executeTakeFirst();
      if (last) data = parseJson(last.trigger_data, null);
    }
    return c.json(await eng.dryRun(c.get("userId"), normalize(b.graph), b.tz, data));
  });

  // ---- runs
  app.get("/runs/list", async (c) => {
    let sel = q(c).selectFrom(T.runs).select(["id", "flow_id", "flow_name", "trigger", "status", "trigger_data", "error", "started_at", "finished_at", "duration_ms"]);
    const flow = c.req.query("flow");
    const status = c.req.query("status");
    const before = c.req.query("before");
    if (flow) sel = sel.where("flow_id", "=", flow);
    if (status && ["ok", "error", "waiting", "skipped", "running"].includes(status)) sel = sel.where("status", "=", status);
    if (before) sel = sel.where("started_at", "<", before);
    const limit = Math.max(1, Math.min(200, Number(c.req.query("limit")) || 50));
    const rows = await sel.orderBy("started_at", "desc").limit(limit).execute();
    return c.json({ runs: rows.map((r) => toRun(r, false)) });
  });
  app.get("/runs/:id", async (c) => {
    const r = await q(c).selectFrom(T.runs).selectAll().where("id", "=", c.req.param("id")).executeTakeFirst();
    return r ? c.json(toRun(r)) : c.json({ error: "That run doesn't exist." }, 404);
  });

  // ---- notifications
  app.get("/notifications/list", async (c) => {
    const u = q(c);
    let sel = u.selectFrom(T.notifications).selectAll();
    const since = c.req.query("since");
    if (since) sel = sel.where("created_at", ">", since);
    const rows = await sel.orderBy("created_at", "desc").limit(Math.max(1, Math.min(100, Number(c.req.query("limit")) || (since ? 20 : 100)))).execute();
    const unread: any = await u.selectFrom(T.notifications).select((eb: any) => eb.fn.countAll().as("n")).where("read", "=", 0).executeTakeFirst();
    return c.json({ items: rows.map(toNotification), unread: num(unread?.n) });
  });
  app.post("/notifications/read", async (c) => {
    const b = await body(c, z.object({ ids: z.array(ID).max(500).optional() }));
    if (!b) return bad(c, "Expected { ids? }");
    let upd = q(c).updateTable(T.notifications).set({ read: 1 }).where("read", "=", 0);
    if (b.ids) {
      if (!b.ids.length) return c.json({ ok: true });
      upd = upd.where("id", "in", b.ids);
    }
    await upd.execute();
    return c.json({ ok: true });
  });

  // ---- backup (Settings → Backup): flows only; runs and notifications are logs.
  app.get("/backup", async (c) => {
    const rows = (await q(c).selectFrom(T.flows).selectAll().execute()) as FlowRow[];
    return c.json({ flows: rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, enabled: !!num(r.enabled), graph: parseJson(r.graph, {}), tz: r.tz, created_at: r.created_at, updated_at: r.updated_at })) });
  });
  app.post("/backup", async (c) => {
    const b = await c.req.json().catch(() => null);
    if (!b || (b.mode !== "merge" && b.mode !== "replace") || typeof b.data !== "object" || !b.data) return bad(c, "Expected { mode, data }");
    const list: unknown[] = Array.isArray(b.data.flows) ? b.data.flows : [];
    const uid = c.get("userId");
    let count = 0;
    if (b.mode === "replace") {
      await db.transaction().execute(async (trx) => {
        const u = forUser(trx, uid);
        await u.deleteFrom(T.pending).execute();
        await u.deleteFrom(T.triggers).execute();
        await u.deleteFrom(T.flows).execute();
      });
    }
    for (const raw of list) {
      const r = raw as Record<string, unknown>;
      const parsed = flowInput.safeParse({ name: r.name, kind: r.kind, enabled: !!r.enabled, graph: r.graph, tz: r.tz });
      if (!parsed.success || !ID.safeParse(r.id).success) continue;
      const input = { ...parsed.data, enabled: parsed.data.enabled && !checkGraph(parsed.data.graph, true) };
      if (checkGraph(input.graph, false)) continue;
      const id = String(r.id);
      const existing = await load(c, id);
      await save(c, id, input, existing);
      count++;
    }
    return c.json({ ok: true, counts: { flows: count } });
  });

  // Last, so it never shadows the fixed paths above.
  app.get("/:id", async (c) => {
    const row = await load(c, c.req.param("id"));
    return row ? c.json((await present(c, [row]))[0]) : c.json({ error: "That flow doesn't exist." }, 404);
  });

  return app;
}

/* --------------------------------------------------------------- webhook */

const secretHits = new Map<string, number[]>();

function hooks(ctx: ServerContext) {
  const app = new Hono();
  const eng = engineFor(ctx);
  app.post("/:secret", async (c) => {
    const secret = c.req.param("secret");
    if (!SECRET.test(secret)) return c.json({ error: "Not found" }, 404);
    const h = sha(secret);
    const t = Date.now();
    const hits = (secretHits.get(h) ?? []).filter((x) => t - x < 60_000);
    if (hits.length >= 30) return c.json({ error: "Too many requests" }, 429);
    hits.push(t);
    secretHits.set(h, hits);
    if (secretHits.size > 10_000) secretHits.delete(secretHits.keys().next().value!);
    const row = (await ctx.db.selectFrom(T.flows).selectAll().where("hook_hash", "=", h).executeTakeFirst()) as FlowRow | undefined;
    if (!row) return c.json({ error: "Not found" }, 404);
    if (!num(row.enabled)) return c.json({ error: "This flow is turned off." }, 409);
    const graph = parseJson<FlowGraph>(row.graph, { nodes: [], edges: [] });
    const starts = graph.nodes.filter((n) => n.kind === "trigger" && n.type === WEBHOOK).map((n) => n.id);
    if (!starts.length) return c.json({ error: "This flow has no webhook trigger." }, 409);
    const text = (await c.req.text().catch(() => "")).slice(0, 64 * 1024);
    let json: unknown = {};
    const type = c.req.header("content-type") ?? "";
    if (type.includes("application/x-www-form-urlencoded")) json = Object.fromEntries(new URLSearchParams(text));
    else if (text.trim()) {
      try {
        json = JSON.parse(text);
      } catch {
        json = {};
      }
    }
    const query = Object.fromEntries(new URL(c.req.url).searchParams);
    const data = { body: text.slice(0, 10_000), json: json && typeof json === "object" ? json : { value: json }, query };
    // Answer at once; the run goes on in the background.
    void eng.start(row, starts, data, "webhook").catch((err) => console.error("[flows] webhook run failed:", err));
    return c.json({ ok: true }, 202);
  });
  return app;
}

/* ------------------------------------------------------------ minute job */

let lastPrune = 0;

async function tick(ctx: ServerContext) {
  const eng = engineFor(ctx);
  const db = ctx.db;
  const due = (await db.selectFrom(T.triggers).selectAll().where("type", "=", SCHEDULE).where("next_run_at", "is not", null).where("next_run_at", "<=", now()).orderBy("next_run_at").limit(200).execute()) as any[];
  for (const t of due) {
    const row = (await forUser(db, t.user_id).selectFrom(T.flows).selectAll().where("id", "=", t.flow_id).executeTakeFirst()) as FlowRow | undefined;
    const node = row ? parseJson<FlowGraph>(row.graph, { nodes: [], edges: [] }).nodes.find((n) => n.id === t.node_id) : undefined;
    const spec = node ? scheduleOf(node.params) : null;
    const scheduled = Date.parse(t.next_run_at);
    const next = row && spec && num(row.enabled) ? nextRun(spec, row.tz, Math.max(Date.now(), scheduled)) : null;
    await forUser(db, t.user_id)
      .updateTable(T.triggers)
      .set({ next_run_at: next === null ? null : new Date(next).toISOString() })
      .where("flow_id", "=", t.flow_id)
      .where("node_id", "=", t.node_id)
      .execute();
    // Missed by more than an hour (the server was down): skip to the next one.
    if (!row || !node || !num(row.enabled) || Date.now() - scheduled > eng.LATE_LIMIT_MS) continue;
    const n = nowVars(row.tz, scheduled);
    await eng.start(row, [node.id], { date: n.date, time: n.time, weekday: n.weekday }, "schedule").catch((err) => console.error("[flows] scheduled run failed:", err));
  }
  await eng.resumeDue();
  if (Date.now() - lastPrune > 60 * 60_000) {
    lastPrune = Date.now();
    const cutoff = new Date(Date.now() - RUN_DAYS * 86_400_000).toISOString();
    await db.deleteFrom(T.runs).where("started_at", "<", cutoff).where("status", "!=", "waiting").execute();
    await db.deleteFrom(T.notifications).where("created_at", "<", cutoff).execute();
    const heavy = (await db.selectFrom(T.runs).select(["user_id", (eb: any) => eb.fn.countAll().as("n")]).groupBy("user_id").having(sql`count(*)`, ">", MAX_RUNS_PER_PERSON).execute()) as any[];
    for (const h of heavy) {
      const edge: any = await forUser(db, h.user_id).selectFrom(T.runs).select("started_at").orderBy("started_at", "desc").offset(MAX_RUNS_PER_PERSON).limit(1).executeTakeFirst();
      if (edge) await forUser(db, h.user_id).deleteFrom(T.runs).where("started_at", "<=", edge.started_at).where("status", "!=", "waiting").execute();
    }
  }
}

/* ---------------------------------------------------------------- module */

async function search(ctx: ServerContext, userId: string, text: string, limit: number): Promise<SearchHit[]> {
  const rows = (await forUser(ctx.db, userId).selectFrom(T.flows).select(["id", "name", "enabled", "kind"]).where(textMatch("name", text)).limit(limit).execute()) as any[];
  return rows.map((r) => ({ source: "flows", id: r.id, title: r.name, snippet: `${r.kind === "advanced" ? "Advanced flow" : "Flow"} · ${num(r.enabled) ? "On" : "Off"}`, href: `/flows/f/${r.id}`, icon: "flow" }));
}

async function automationWatchers(ctx: ServerContext, type: string): Promise<string[]> {
  const rows = (await ctx.db
    .selectFrom(`${T.triggers} as t`)
    .innerJoin(`${T.flows} as f`, (j) => j.onRef("f.id", "=", "t.flow_id").onRef("f.user_id", "=", "t.user_id"))
    .select("t.user_id")
    .distinct()
    .where("t.type", "=", type)
    .where("f.enabled", "=", 1)
    .execute()) as { user_id: string }[];
  return rows.map((r) => r.user_id);
}

export const flowsServer: CortexServerModule = {
  id: "flows",
  api: flowsApi,
  migrations,
  routes,
  hooks,
  search,
  triggers: builtinTriggers,
  automationActions: builtinActions,
  automationWatchers,
  jobs: [{ id: "tick", everyMinutes: 1, run: tick }],
  start: (ctx) => ctx.events.subscribe((e) => engineFor(ctx).dispatch(e)),
};
