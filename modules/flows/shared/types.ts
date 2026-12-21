/*
 * Flows: automations across Cortex. Every flow, simple or advanced, is one
 * graph of nodes joined by edges. A simple flow is a straight line (a
 * trigger, optional conditions, then actions and waits) edited as a
 * sentence; an advanced flow is the same graph drawn on a canvas.
 */

export type FlowKind = "simple" | "advanced";

/**
 * trigger: starts the flow (a module trigger type, or flows.schedule / manual / webhook).
 * condition: compares a value; continues on "yes" or "no".
 * filter: like a condition, but only continues when it holds.
 * all / any: joins branches (all arrived / the first to arrive).
 * delay: waits, persisted, then continues.
 * action: a module action, or flows.notify / flows.http.
 */
export type NodeKind = "trigger" | "condition" | "filter" | "all" | "any" | "delay" | "action";

export interface FlowNode {
  id: string;
  kind: NodeKind;
  /** Trigger type or action id; for logic nodes `flows.<kind>`. */
  type: string;
  params: Record<string, unknown>;
  /** Canvas position (advanced editor); simple flows are laid out on conversion. */
  x: number;
  y: number;
}

export interface FlowEdge {
  id: string;
  from: string;
  /** Output port of `from`: next, yes, no, error. */
  port: string;
  to: string;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export type RunStatus = "running" | "waiting" | "ok" | "error" | "skipped";

export interface Flow {
  id: string;
  name: string;
  kind: FlowKind;
  enabled: boolean;
  graph: FlowGraph;
  /** The IANA zone the person's browser was in when they saved (schedules and `now` tokens use it). */
  tz: string;
  /** `/api/flows/hook/<secret>` when the flow has a webhook trigger. */
  hookPath: string | null;
  errorCount: number;
  /** Why the flow switched itself off (repeated failures), shown on its card. */
  disabledReason: string | null;
  lastRunAt: string | null;
  lastRunStatus: RunStatus | null;
  /** Next scheduled start (schedule triggers), ISO. */
  nextRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type StepStatus = "ok" | "error" | "skipped" | "waiting" | "stopped" | "dry";

export interface StepLog {
  node: string;
  kind: NodeKind;
  type: string;
  status: StepStatus;
  /** For conditions: the port taken. */
  port?: string;
  input?: unknown;
  output?: unknown;
  error?: string;
  ms: number;
  at: string;
}

export interface Run {
  id: string;
  flowId: string;
  flowName: string;
  trigger: string;
  status: RunStatus;
  triggerData: Record<string, unknown>;
  steps: StepLog[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
}

export interface Notification {
  id: string;
  title: string;
  body: string;
  flowId: string | null;
  runId: string | null;
  read: boolean;
  createdAt: string;
}

/* ---------------------------------------------------------- built-ins */

export const SCHEDULE = "flows.schedule";
export const MANUAL = "flows.manual";
export const WEBHOOK = "flows.webhook";
export const NOTIFY = "flows.notify";
export const HTTP = "flows.http";

export type ScheduleMode = "daily" | "weekly" | "once" | "interval";
export interface ScheduleSpec {
  mode: ScheduleMode;
  /** HH:MM (daily, weekly, once). */
  time: string;
  /** 0 = Sunday … 6 = Saturday (weekly). */
  days: number[];
  /** YYYY-MM-DD (once). */
  date: string;
  /** interval */
  every: number;
  unit: "minutes" | "hours";
}

export const DEFAULT_SCHEDULE: ScheduleSpec = { mode: "daily", time: "09:00", days: [1, 2, 3, 4, 5], date: "", every: 1, unit: "hours" };

export type ConditionOp = "equals" | "not_equals" | "contains" | "not_contains" | "starts_with" | "ends_with" | "gt" | "lt" | "gte" | "lte" | "is_empty" | "not_empty";

export const OPS: { value: ConditionOp; label: string; unary?: boolean }[] = [
  { value: "equals", label: "is" },
  { value: "not_equals", label: "is not" },
  { value: "contains", label: "contains" },
  { value: "not_contains", label: "doesn't contain" },
  { value: "starts_with", label: "starts with" },
  { value: "ends_with", label: "ends with" },
  { value: "gt", label: "is greater than" },
  { value: "lt", label: "is less than" },
  { value: "gte", label: "is at least" },
  { value: "lte", label: "is at most" },
  { value: "is_empty", label: "is empty", unary: true },
  { value: "not_empty", label: "is not empty", unary: true },
];

/** Output ports each kind of node has. */
export function portsOf(kind: NodeKind): string[] {
  if (kind === "condition") return ["yes", "no"];
  if (kind === "action") return ["next", "error"];
  return ["next"];
}

/** Whether a node of this kind takes incoming wires. */
export const hasInput = (kind: NodeKind) => kind !== "trigger";

/** Short node ids (letters and digits only, so `{{step.<id>.key}}` tokens parse). */
export function nodeId(): string {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "n";
  for (let i = 0; i < 7; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

/** Evaluates a condition. Numbers compare as numbers when both sides are numeric; text compares case-insensitively. */
export function compare(left: string, op: ConditionOp, right: string): boolean {
  const l = left.trim();
  const r = right.trim();
  const ln = Number(l);
  const rn = Number(r);
  const numeric = l !== "" && r !== "" && Number.isFinite(ln) && Number.isFinite(rn);
  const a = l.toLowerCase();
  const b = r.toLowerCase();
  switch (op) {
    case "equals":
      return numeric ? ln === rn : a === b;
    case "not_equals":
      return numeric ? ln !== rn : a !== b;
    case "contains":
      return a.includes(b);
    case "not_contains":
      return !a.includes(b);
    case "starts_with":
      return a.startsWith(b);
    case "ends_with":
      return a.endsWith(b);
    case "gt":
      return numeric ? ln > rn : a > b;
    case "lt":
      return numeric ? ln < rn : a < b;
    case "gte":
      return numeric ? ln >= rn : a >= b;
    case "lte":
      return numeric ? ln <= rn : a <= b;
    case "is_empty":
      return l === "";
    case "not_empty":
      return l !== "";
    default:
      return false;
  }
}
