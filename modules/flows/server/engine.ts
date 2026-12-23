import { AsyncLocalStorage } from "node:async_hooks";
import { forUser, newId, type ActionInfo, type AutomationFieldInfo, type CortexEvent, type ServerContext } from "@cortex/core/server";
import { resolveDate, resolveTime, wallAt, DAY_NAMES } from "../shared/schedule";
import { compare, HTTP, MANUAL, NOTIFY, type ConditionOp, type FlowGraph, type FlowNode, type RunStatus, type StepLog } from "../shared/types";
import { http, notify, type RunMeta } from "./builtins";
import { now, num, parseJson, T, type FlowRow } from "./db";
import { delayMinutes } from "./schema";

/*
 * The one engine for simple and advanced flows. A run walks the graph
 * forward from its trigger node(s): conditions pick a port, joins wait for
 * their branches, actions run as the person, and a wait (delay node)
 * parks the rest of the walk in `flows_pending` for the minute job.
 *
 * Guards:
 * - a run takes at most MAX_STEPS steps;
 * - a flow whose own action fires an event that would start it again is
 *   skipped (the chain of running flows travels with the event through
 *   AsyncLocalStorage), and chains stop at MAX_DEPTH flows;
 * - per-flow and per-person rate limits;
 * - MAX_FAILURES failed runs in a row turn the flow off with a reason.
 */

export const MAX_STEPS = 200;
export const MAX_DEPTH = 4;
export const MAX_FAILURES = 5;
const FLOW_RATE = { max: 20, windowMs: 60_000 };
const PERSON_RATE = { max: 300, windowMs: 60 * 60_000 };
const LATE_LIMIT_MS = 60 * 60_000;

interface Scope {
  depth: number;
  chain: string[];
}
/** Set while a flow's action runs, so events it causes carry the chain. */
export const flowScope = new AsyncLocalStorage<Scope>();

type Vars = { trigger: Record<string, unknown>; now: Record<string, string>; step: Record<string, unknown> };
interface WalkState {
  vars: Vars;
  /** all-nodes: sources that have arrived. */
  joins: Record<string, string[]>;
  /** any-nodes that already continued. */
  fired: string[];
  count: number;
  unhandled: string | null;
}
interface Env {
  userId: string;
  flowId: string;
  runId: string;
  tz: string;
  graph: FlowGraph;
  depth: number;
  chain: string[];
  dry: boolean;
}
type QueueItem = { node: string; from: string | null };

const clip = (v: unknown, max = 4000): unknown => {
  if (v === undefined) return undefined;
  const s = JSON.stringify(v);
  if (s === undefined) return undefined;
  return s.length <= max ? v : `${s.slice(0, max)}…`;
};

export function nowVars(tz: string, at = Date.now()): Record<string, string> {
  const w = wallAt(at, tz);
  return { date: w.date, time: w.time, weekday: DAY_NAMES[w.weekday] ?? "", datetime: `${w.date}T${w.time}`, iso: new Date(at).toISOString() };
}

/** Fills `{{…}}` tokens. In JSON bodies values are escaped to sit inside quotes. */
export function fill(template: string, vars: Vars, json = false): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
    const v = key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k) ? (o as Record<string, unknown>)[k] : undefined), vars);
    const s = v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return json ? JSON.stringify(s).slice(1, -1) : s;
  });
}

/** An action's input: tokens filled, then each value shaped by its field type. */
export function resolveInput(node: FlowNode, fields: AutomationFieldInfo[], vars: Vars, tz: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const raw = node.params[f.key] ?? f.default;
    if (raw === undefined || raw === null) continue;
    if (f.type === "boolean") {
      out[f.key] = typeof raw === "string" ? ["true", "yes", "1", "on"].includes(fill(raw, vars).trim().toLowerCase()) : !!raw;
      continue;
    }
    const s = typeof raw === "string" ? fill(raw, vars, node.type === HTTP && f.key === "body") : String(raw);
    if (f.type === "number") {
      const n = Number(s.trim());
      if (s.trim() !== "" && Number.isFinite(n)) out[f.key] = n;
    } else if (f.type === "date") {
      if (s.trim()) {
        const d = resolveDate(s, tz);
        if (!d) throw new Error(`${f.label}: "${s.slice(0, 40)}" isn't a date.`);
        out[f.key] = d;
      }
    } else if (f.type === "time") {
      if (s.trim()) {
        const t = resolveTime(s);
        if (!t) throw new Error(`${f.label}: "${s.slice(0, 40)}" isn't a time.`);
        out[f.key] = t;
      }
    } else out[f.key] = s;
  }
  for (const f of fields) if (f.required && (out[f.key] === undefined || out[f.key] === "")) throw new Error(`${f.label} is empty.`);
  return out;
}

/** Placeholder trigger data for test runs when there is no real run to borrow from. */
export function sampleData(fields: AutomationFieldInfo[], tz: string): Record<string, unknown> {
  const n = nowVars(tz);
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.key === "json" || f.key === "query") out[f.key] = {};
    else if (f.type === "number") out[f.key] = 1;
    else if (f.type === "date") out[f.key] = n.date;
    else if (f.type === "time") out[f.key] = n.time;
    else if (f.type === "boolean") out[f.key] = true;
    else if (f.key === "weekday") out[f.key] = n.weekday;
    else out[f.key] = `Sample ${f.label.toLowerCase()}`;
  }
  return out;
}

/** Whether a trigger node's narrowing params let this event through. */
export function matches(node: FlowNode, data: Record<string, unknown>): boolean {
  for (const [k, v] of Object.entries(node.params)) {
    if (v === undefined || v === null || v === "") continue;
    if (String(data[k] ?? "") !== String(v)) return false;
  }
  return true;
}

function windowHit(map: Map<string, number[]>, key: string, rate: { max: number; windowMs: number }): boolean {
  const t = Date.now();
  const hits = (map.get(key) ?? []).filter((x) => t - x < rate.windowMs);
  if (hits.length >= rate.max) {
    map.set(key, hits);
    return false;
  }
  hits.push(t);
  map.set(key, hits);
  if (map.size > 20_000) map.delete(map.keys().next().value!);
  return true;
}

export type StartSource = "event" | "schedule" | "manual" | "webhook";

export function createEngine(ctx: ServerContext) {
  const db = ctx.db;
  const flowHits = new Map<string, number[]>();
  const personHits = new Map<string, number[]>();
  const skipNoted = new Map<string, number>();
  const catalogActions = () => new Map<string, ActionInfo>(ctx.automation.actions().map((a) => [a.id, a]));
  const triggerFields = (type: string) => ctx.automation.triggers().find((t) => t.type === type)?.outputs ?? [];

  async function runAction(env: Env, node: FlowNode, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const meta: RunMeta = { flowId: env.flowId, runId: env.runId };
    const scope: Scope = { depth: env.depth + 1, chain: [...env.chain, env.flowId] };
    return flowScope.run(scope, async () => {
      if (node.type === NOTIFY) return notify(ctx, env.userId, input, meta);
      if (node.type === HTTP) {
        if (await ctx.isDemo(env.userId)) throw new Error("Web requests aren't available on the demo account.");
        return ctx.asUser(env.userId, () => http(ctx, env.userId, input));
      }
      return ctx.automation.run(node.type, env.userId, input);
    });
  }

  /** Walks the graph from `queue`, appending to `steps`. */
  async function walk(env: Env, state: WalkState, queue: QueueItem[], steps: StepLog[]) {
    const nodes = new Map(env.graph.nodes.map((n) => [n.id, n]));
    const seen = new Set<string>();
    const edges = env.graph.edges.filter((e) => {
      const k = `${e.from}:${e.port}:${e.to}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const next = (id: string, port: string) => edges.filter((e) => e.from === id && e.port === port).map((e) => ({ node: e.to, from: id }));
    const actions = catalogActions();
    while (queue.length) {
      const item = queue.shift()!;
      const node = nodes.get(item.node);
      if (!node) continue;
      if (++state.count > MAX_STEPS) {
        state.unhandled = `Stopped after ${MAX_STEPS} steps.`;
        break;
      }
      const t0 = Date.now();
      const log = (s: Omit<StepLog, "node" | "kind" | "type" | "ms" | "at">) => steps.push({ node: node.id, kind: node.kind, type: node.type, ms: Date.now() - t0, at: new Date(t0).toISOString(), ...s, input: clip(s.input), output: clip(s.output) });
      state.vars.now = nowVars(env.tz);
      switch (node.kind) {
        case "trigger":
          queue.push(...next(node.id, "next"));
          break;
        case "condition":
        case "filter": {
          const left = fill(String(node.params.left ?? ""), state.vars);
          const right = fill(String(node.params.right ?? ""), state.vars);
          const op = node.params.op as ConditionOp;
          const ok = compare(left, op, right);
          if (node.kind === "condition") {
            log({ status: "ok", port: ok ? "yes" : "no", input: { left, op, right }, output: { result: ok } });
            queue.push(...next(node.id, ok ? "yes" : "no"));
          } else {
            log({ status: ok ? "ok" : "stopped", input: { left, op, right }, output: { result: ok } });
            if (ok) queue.push(...next(node.id, "next"));
          }
          break;
        }
        case "all": {
          const arrived = new Set(state.joins[node.id] ?? []);
          if (item.from) arrived.add(item.from);
          state.joins[node.id] = [...arrived];
          const need = new Set(edges.filter((e) => e.to === node.id).map((e) => e.from));
          if ([...need].every((s) => arrived.has(s))) {
            log({ status: "ok", output: { arrived: arrived.size } });
            queue.push(...next(node.id, "next"));
          }
          break;
        }
        case "any":
          if (state.fired.includes(node.id)) break;
          state.fired.push(node.id);
          log({ status: "ok" });
          queue.push(...next(node.id, "next"));
          break;
        case "delay": {
          const minutes = delayMinutes(node.params) ?? 1;
          const until = new Date(Date.now() + minutes * 60_000).toISOString();
          const rest = next(node.id, "next");
          if (env.dry) {
            log({ status: "dry", output: { minutes } });
            queue.push(...rest);
            break;
          }
          if (rest.length) {
            await forUser(db, env.userId)
              .insertInto(T.pending, {
                id: newId(),
                run_id: env.runId,
                flow_id: env.flowId,
                due_at: until,
                // A run started with private addresses denied (an API token) keeps that after the wait.
                data: JSON.stringify({ queue: rest, state: { ...state, unhandled: null }, depth: env.depth, chain: env.chain, deny: ctx.privateDenied() }),
                created_at: now(),
              })
              .execute();
          }
          log({ status: "waiting", output: { minutes, until } });
          break;
        }
        case "action": {
          const def = actions.get(node.type);
          if (!def) {
            log({ status: "error", error: "This step's app isn't available." });
            if (next(node.id, "error").length) queue.push(...next(node.id, "error"));
            else state.unhandled ??= "A step's app isn't available.";
            break;
          }
          let input: Record<string, unknown> = {};
          try {
            input = resolveInput(node, def.params, state.vars, env.tz);
            if (env.dry) {
              state.vars.step[node.id] = Object.fromEntries((def.outputs ?? []).map((o) => [o.key, `‹${o.label.toLowerCase()}›`]));
              log({ status: "dry", input });
              queue.push(...next(node.id, "next"));
              break;
            }
            const output = await runAction(env, node, input);
            state.vars.step[node.id] = output;
            log({ status: "ok", input, output });
            queue.push(...next(node.id, "next"));
          } catch (err) {
            const msg = (err as Error)?.message || "Failed";
            state.vars.step[node.id] = { error: msg };
            log({ status: "error", input, error: msg });
            const handlers = next(node.id, "error");
            if (handlers.length) queue.push(...handlers);
            else state.unhandled ??= `${def.label}: ${msg}`;
          }
          break;
        }
      }
    }
  }

  /** Writes a run's outcome and keeps the flow's failure count. */
  async function finish(env: Env, state: WalkState, steps: StepLog[], startedAt: string) {
    const u = forUser(db, env.userId);
    const waiting = await u.selectFrom(T.pending).select("id").where("run_id", "=", env.runId).limit(1).execute();
    const status: RunStatus = waiting.length ? "waiting" : state.unhandled ? "error" : "ok";
    const done = status !== "waiting";
    const t = now();
    await u
      .updateTable(T.runs)
      .set({ status, steps: JSON.stringify(steps), error: state.unhandled, finished_at: done ? t : null, duration_ms: done ? Date.parse(t) - Date.parse(startedAt) : null })
      .where("id", "=", env.runId)
      .execute();
    const flow = (await u.selectFrom(T.flows).select(["error_count", "enabled"]).where("id", "=", env.flowId).executeTakeFirst()) as { error_count: unknown; enabled: unknown } | undefined;
    if (!flow) return status;
    const set: Record<string, unknown> = { last_run_at: t, last_run_status: status };
    if (status === "error") {
      const count = num(flow.error_count) + 1;
      set.error_count = count;
      if (count >= MAX_FAILURES && num(flow.enabled)) {
        set.enabled = 0;
        set.disabled_reason = `Turned off after ${count} failed runs in a row. Last error: ${state.unhandled}`.slice(0, 500);
        await u.updateTable(T.triggers).set({ next_run_at: null }).where("flow_id", "=", env.flowId).execute();
      }
    } else if (status === "ok") set.error_count = 0;
    await u.updateTable(T.flows).set(set).where("id", "=", env.flowId).execute();
    return status;
  }

  async function noteSkip(row: FlowRow, trigger: string, data: Record<string, unknown>, reason: string) {
    const key = `${row.user_id}:${row.id}`;
    if (Date.now() - (skipNoted.get(key) ?? 0) < 60_000) return;
    skipNoted.set(key, Date.now());
    const t = now();
    await forUser(db, row.user_id)
      .insertInto(T.runs, { id: newId(), flow_id: row.id, flow_name: row.name, trigger, status: "skipped", trigger_data: JSON.stringify(clip(data, 16_000) ?? {}), steps: "[]", error: reason, started_at: t, finished_at: t, duration_ms: 0 })
      .execute();
  }

  /**
   * Starts a real run of a flow from some of its trigger nodes. Returns the
   * run id, or null when a guard skipped it.
   */
  async function start(row: FlowRow, starts: string[], data: Record<string, unknown>, source: StartSource, scope?: Scope): Promise<string | null> {
    const graph = parseJson<FlowGraph>(row.graph, { nodes: [], edges: [] });
    const triggerNodes = graph.nodes.filter((n) => starts.includes(n.id));
    if (!triggerNodes.length) return null;
    const trigger = triggerNodes[0].type;
    const depth = scope?.depth ?? 0;
    const chain = scope?.chain ?? [];
    if (chain.includes(row.id)) {
      await noteSkip(row, trigger, data, "Skipped: one of this flow's own steps started it again.");
      return null;
    }
    if (depth >= MAX_DEPTH) {
      await noteSkip(row, trigger, data, `Skipped: more than ${MAX_DEPTH} flows started each other in a row.`);
      return null;
    }
    if (source !== "manual" && !windowHit(flowHits, `${row.user_id}:${row.id}`, FLOW_RATE)) {
      await noteSkip(row, trigger, data, `Skipped: this flow ran more than ${FLOW_RATE.max} times in a minute.`);
      return null;
    }
    if (!windowHit(personHits, row.user_id, PERSON_RATE)) {
      await noteSkip(row, trigger, data, `Skipped: your flows ran more than ${PERSON_RATE.max} times in an hour.`);
      return null;
    }
    const runId = newId();
    const startedAt = now();
    const env: Env = { userId: row.user_id, flowId: row.id, runId, tz: row.tz, graph, depth, chain, dry: false };
    const state: WalkState = { vars: { trigger: data, now: nowVars(row.tz), step: {} }, joins: {}, fired: [], count: 0, unhandled: null };
    const steps: StepLog[] = triggerNodes.map((n) => ({ node: n.id, kind: "trigger", type: n.type, status: "ok", output: clip(data), ms: 0, at: startedAt }));
    await forUser(db, row.user_id)
      .insertInto(T.runs, { id: runId, flow_id: row.id, flow_name: row.name, trigger, status: "running", trigger_data: JSON.stringify(clip(data, 16_000) ?? {}), steps: JSON.stringify(steps), error: null, started_at: startedAt, finished_at: null, duration_ms: null })
      .execute();
    try {
      await walk(env, state, triggerNodes.map((n) => ({ node: n.id, from: null })), steps);
    } catch (err) {
      state.unhandled ??= (err as Error)?.message || "The run failed.";
    }
    // The trigger steps were logged above; walking them again added nothing.
    await finish(env, state, steps, startedAt);
    return runId;
  }

  /** A test run of an unsaved graph: conditions are checked, actions and waits only described. */
  async function dryRun(userId: string, graph: FlowGraph, tz: string, data: Record<string, unknown> | null) {
    const triggers = graph.nodes.filter((n) => n.kind === "trigger");
    const env: Env = { userId, flowId: "test", runId: "test", tz, graph, depth: 0, chain: [], dry: true };
    const trigger = data ?? (triggers[0] ? sampleData(triggerFields(triggers[0].type), tz) : {});
    const state: WalkState = { vars: { trigger, now: nowVars(tz), step: {} }, joins: {}, fired: [], count: 0, unhandled: null };
    const at = now();
    const steps: StepLog[] = triggers.map((n) => ({ node: n.id, kind: "trigger", type: n.type, status: "ok", output: clip(trigger), ms: 0, at }));
    await walk(env, state, triggers.map((n) => ({ node: n.id, from: null })), steps);
    return { triggerData: trigger, steps, error: state.unhandled };
  }

  /** Event bus listener: starts every enabled flow of that person listening for this event type. */
  async function dispatch(e: CortexEvent) {
    if (e.type.startsWith("flows.")) return;
    const scope = flowScope.getStore();
    const rows = (await db.selectFrom(T.triggers).select(["flow_id", "node_id"]).where("type", "=", e.type).where("user_id", "=", e.userId).execute()) as { flow_id: string; node_id: string }[];
    if (!rows.length) return;
    const byFlow = new Map<string, string[]>();
    for (const r of rows) byFlow.set(r.flow_id, [...(byFlow.get(r.flow_id) ?? []), r.node_id]);
    for (const [flowId, nodeIds] of byFlow) {
      const row = (await forUser(db, e.userId).selectFrom(T.flows).selectAll().where("id", "=", flowId).executeTakeFirst()) as FlowRow | undefined;
      if (!row || !num(row.enabled)) continue;
      const graph = parseJson<FlowGraph>(row.graph, { nodes: [], edges: [] });
      const starts = graph.nodes.filter((n) => nodeIds.includes(n.id) && n.kind === "trigger" && n.type === e.type && matches(n, e.data)).map((n) => n.id);
      if (starts.length) await start(row, starts, e.data, "event", scope).catch((err) => console.error("[flows] run failed:", err));
    }
  }

  /** Continues runs whose wait is over. */
  async function resumeDue() {
    const due = (await db.selectFrom(T.pending).selectAll().where("due_at", "<=", now()).orderBy("due_at").limit(100).execute()) as any[];
    for (const p of due) {
      const u = forUser(db, p.user_id);
      // Claim it first so a slow run can't be picked up twice.
      const claimed = await u.deleteFrom(T.pending).where("id", "=", p.id).executeTakeFirst();
      if (!num(claimed.numDeletedRows)) continue;
      const run: any = await u.selectFrom(T.runs).selectAll().where("id", "=", p.run_id).executeTakeFirst();
      const row = (await u.selectFrom(T.flows).selectAll().where("id", "=", p.flow_id).executeTakeFirst()) as FlowRow | undefined;
      if (!run) continue;
      const steps = parseJson<StepLog[]>(run.steps, []);
      const saved = parseJson<{ queue: QueueItem[]; state: WalkState; depth: number; chain: string[]; deny?: boolean }>(p.data, { queue: [], state: { vars: { trigger: {}, now: {}, step: {} }, joins: {}, fired: [], count: 0, unhandled: null }, depth: 0, chain: [] });
      const state: WalkState = { ...saved.state, unhandled: run.error ?? null };
      if (!row || !num(row.enabled)) {
        state.unhandled ??= row ? "The flow was turned off while waiting." : "The flow was deleted while waiting.";
        if (!row) {
          await u.updateTable(T.runs).set({ status: "error", error: state.unhandled, finished_at: now() }).where("id", "=", run.id).execute();
          continue;
        }
      } else {
        const env: Env = { userId: p.user_id, flowId: row.id, runId: run.id, tz: row.tz, graph: parseJson<FlowGraph>(row.graph, { nodes: [], edges: [] }), depth: saved.depth, chain: saved.chain, dry: false };
        try {
          const go = () => walk(env, state, saved.queue, steps);
          await (saved.deny ? ctx.publicOnly(go) : go());
        } catch (err) {
          state.unhandled ??= (err as Error)?.message || "The run failed.";
        }
      }
      const env: Env = { userId: p.user_id, flowId: row.id, runId: run.id, tz: row.tz, graph: { nodes: [], edges: [] }, depth: 0, chain: [], dry: false };
      await finish(env, state, steps, run.started_at);
    }
  }

  return { start, dryRun, dispatch, resumeDue, sampleData: (type: string, tz: string) => sampleData(triggerFields(type), tz), LATE_LIMIT_MS, MANUAL };
}

export type Engine = ReturnType<typeof createEngine>;
