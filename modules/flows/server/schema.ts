import { z } from "zod";
import { isZone } from "../shared/schedule";
import { OPS, portsOf, SCHEDULE, type FlowGraph, type NodeKind, type ScheduleSpec } from "../shared/types";

/* Validation for everything a flow is saved with. */

export const ID = z.string().min(1).max(64).regex(/^[\w-]+$/);
const NODE_ID = z.string().regex(/^[a-z0-9]{1,16}$/i);
const KINDS = ["trigger", "condition", "filter", "all", "any", "delay", "action"] as const;
const TYPE = z.string().max(80).regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/);

const node = z.object({
  id: NODE_ID,
  kind: z.enum(KINDS),
  type: TYPE,
  params: z.record(z.string().max(60), z.unknown()),
  x: z.number().finite().min(-100_000).max(100_000),
  y: z.number().finite().min(-100_000).max(100_000),
});
const edge = z.object({ id: z.string().min(1).max(32).regex(/^[\w-]+$/), from: NODE_ID, port: z.enum(["next", "yes", "no", "error"]), to: NODE_ID });

export const graphSchema = z.object({ nodes: z.array(node).max(150), edges: z.array(edge).max(400) });

export const flowInput = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(["simple", "advanced"]),
  enabled: z.boolean(),
  graph: graphSchema,
  tz: z.string().refine(isZone, "Unknown time zone"),
});

export const flowPatch = z.object({ name: z.string().trim().min(1).max(120), enabled: z.boolean() }).partial();

export const scheduleSchema = z.object({
  mode: z.enum(["daily", "weekly", "once", "interval"]),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  days: z.array(z.number().int().min(0).max(6)).max(7),
  date: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  every: z.number().int().min(1).max(10_000),
  unit: z.enum(["minutes", "hours"]),
});

export const MAX_DELAY_MINUTES = 30 * 24 * 60;
const UNIT_MINUTES = { minutes: 1, hours: 60, days: 1440 } as const;

/** A delay node's wait in minutes, or null if it's invalid. */
export function delayMinutes(params: Record<string, unknown>): number | null {
  const amount = Number(params.amount);
  const unit = params.unit as keyof typeof UNIT_MINUTES;
  if (!Number.isFinite(amount) || amount <= 0 || !UNIT_MINUTES[unit]) return null;
  const m = Math.round(amount * UNIT_MINUTES[unit]);
  return m >= 1 && m <= MAX_DELAY_MINUTES ? m : null;
}

export function scheduleOf(params: Record<string, unknown>): ScheduleSpec | null {
  const r = scheduleSchema.safeParse(params);
  return r.success ? r.data : null;
}

const MAX_GRAPH_BYTES = 256 * 1024;
const OP_VALUES = new Set(OPS.map((o) => o.value));

/**
 * Structural checks a schema can't express: wires point at real nodes and
 * real ports, nothing wires into a trigger, no cycles (a run is a walk
 * forward), and logic nodes have usable settings. Returns a message to
 * show, or null when the graph is fine.
 */
export function checkGraph(g: FlowGraph, enabled: boolean): string | null {
  if (JSON.stringify(g).length > MAX_GRAPH_BYTES) return "This flow is too large.";
  const byId = new Map<string, { kind: NodeKind; type: string; params: Record<string, unknown> }>();
  for (const n of g.nodes) {
    if (byId.has(n.id)) return "Two steps share an id.";
    byId.set(n.id, n);
    if (n.kind === "trigger" && n.type === SCHEDULE && !scheduleOf(n.params)) return "A schedule isn't complete.";
    if (n.kind === "delay" && delayMinutes(n.params) === null) return "A wait must be between 1 minute and 30 days.";
    if ((n.kind === "condition" || n.kind === "filter") && !OP_VALUES.has(n.params.op as never)) return "A condition needs a comparison.";
  }
  const seen = new Set<string>();
  const out = new Map<string, string[]>();
  const indeg = new Map<string, number>([...byId.keys()].map((k) => [k, 0]));
  for (const e of g.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b) return "A wire points at a step that isn't there.";
    if (e.from === e.to) return "A step can't wire into itself.";
    if (b.kind === "trigger") return "Nothing can wire into a trigger.";
    if (!portsOf(a.kind).includes(e.port)) return "A wire leaves from a port that step doesn't have.";
    const key = `${e.from}:${e.port}:${e.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
    indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }
  // Kahn: anything left over sits on a cycle.
  const queue = [...indeg].filter(([, d]) => d === 0).map(([k]) => k);
  let visited = 0;
  while (queue.length) {
    const k = queue.shift()!;
    visited++;
    for (const t of out.get(k) ?? []) {
      indeg.set(t, indeg.get(t)! - 1);
      if (indeg.get(t) === 0) queue.push(t);
    }
  }
  if (visited < byId.size) return "Wires can't loop back to an earlier step.";
  if (enabled && !g.nodes.some((n) => n.kind === "trigger")) return "Add a trigger before turning the flow on.";
  return null;
}
