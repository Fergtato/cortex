import { describeSchedule } from "./schedule";
import { SCHEDULE, type FlowGraph, type FlowNode, type ScheduleSpec } from "./types";

/* Plain-language summaries of flows: "When an episode is watched → add a list item". */

export interface Phrases {
  trigger: (type: string) => string | undefined;
  action: (id: string) => string | undefined;
}

const UNIT: Record<string, string> = { minutes: "minute", hours: "hour", days: "day" };

export function waitPhrase(params: Record<string, unknown>): string {
  const n = Number(params.amount) || 1;
  const u = UNIT[String(params.unit)] ?? "minute";
  return `wait ${n} ${u}${n === 1 ? "" : "s"}`;
}

/** Nodes in walk order from the triggers (breadth first), each once. */
export function walkOrder(g: FlowGraph): FlowNode[] {
  const byId = new Map(g.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const out: FlowNode[] = [];
  const queue = g.nodes.filter((n) => n.kind === "trigger").map((n) => n.id);
  while (queue.length) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const n = byId.get(id);
    if (!n) continue;
    out.push(n);
    for (const e of g.edges) if (e.from === id) queue.push(e.to);
  }
  return out;
}

export function triggerPhrase(n: FlowNode, p: Phrases, clock?: (t: string) => string): string {
  if (n.type === SCHEDULE) return describeSchedule(n.params as unknown as ScheduleSpec, clock);
  return `When ${p.trigger(n.type) ?? "something happens"}`;
}

export function describeFlow(g: FlowGraph, p: Phrases, clock?: (t: string) => string): { when: string; conditions: number; then: string[] } {
  const order = walkOrder(g);
  const triggers = order.filter((n) => n.kind === "trigger");
  const when = triggers.length ? triggers.map((n, i) => (i === 0 ? triggerPhrase(n, p, clock) : triggerPhrase(n, p, clock).replace(/^When /, "").replace(/^\w/, (c) => c.toLowerCase()))).join(" or ") : "No trigger yet";
  const conditions = order.filter((n) => n.kind === "condition" || n.kind === "filter").length;
  const then = order.filter((n) => n.kind === "action" || n.kind === "delay").map((n) => (n.kind === "delay" ? waitPhrase(n.params) : (p.action(n.type) ?? "do something")));
  return { when, conditions, then };
}

export function sentence(g: FlowGraph, p: Phrases, clock?: (t: string) => string): string {
  const d = describeFlow(g, p, clock);
  const cond = d.conditions ? ` and ${d.conditions === 1 ? "a condition holds" : `${d.conditions} conditions hold`}` : "";
  const then = d.then.length ? d.then.slice(0, 3).join(", ") + (d.then.length > 3 ? ` and ${d.then.length - 3} more` : "") : "nothing yet";
  return `${d.when}${cond} → ${then}`;
}
