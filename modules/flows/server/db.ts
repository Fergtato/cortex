import type { Kysely } from "kysely";
import type { Flow, FlowGraph, Notification, Run, RunStatus, StepLog } from "../shared/types";

/*
 * Flows tables (portable SQL). One row per flow with its whole graph as
 * JSON; `flows_triggers` indexes each flow's trigger nodes (event type,
 * next scheduled start) so dispatch and the scheduler never scan graphs;
 * `flows_pending` holds waits (delay nodes) so they survive restarts.
 */

export const T = {
  flows: "flows_flows",
  triggers: "flows_triggers",
  runs: "flows_runs",
  pending: "flows_pending",
  notifications: "flows_notifications",
} as const;

export const migrations = {
  "0001_init": {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable(T.flows)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("name", "text", (c) => c.notNull())
        .addColumn("kind", "text", (c) => c.notNull())
        .addColumn("enabled", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("graph", "text", (c) => c.notNull())
        .addColumn("tz", "text", (c) => c.notNull())
        // sha256 of the webhook secret (lookup) and the secret itself, encrypted (to show it again).
        .addColumn("hook_hash", "text")
        .addColumn("hook_secret", "text")
        .addColumn("error_count", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("disabled_reason", "text")
        .addColumn("last_run_at", "text")
        .addColumn("last_run_status", "text")
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.flows}_pk`, ["user_id", "id"])
        .execute();
      await db.schema.createIndex(`${T.flows}_hook_idx`).on(T.flows).column("hook_hash").execute();
      await db.schema
        .createTable(T.triggers)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("flow_id", "text", (c) => c.notNull())
        .addColumn("node_id", "text", (c) => c.notNull())
        .addColumn("type", "text", (c) => c.notNull())
        .addColumn("next_run_at", "text")
        .addPrimaryKeyConstraint(`${T.triggers}_pk`, ["user_id", "flow_id", "node_id"])
        .execute();
      await db.schema.createIndex(`${T.triggers}_type_idx`).on(T.triggers).columns(["type", "user_id"]).execute();
      await db.schema.createIndex(`${T.triggers}_due_idx`).on(T.triggers).column("next_run_at").execute();
      await db.schema
        .createTable(T.runs)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("flow_id", "text", (c) => c.notNull())
        .addColumn("flow_name", "text", (c) => c.notNull())
        .addColumn("trigger", "text", (c) => c.notNull())
        .addColumn("status", "text", (c) => c.notNull())
        .addColumn("trigger_data", "text", (c) => c.notNull())
        .addColumn("steps", "text", (c) => c.notNull())
        .addColumn("error", "text")
        .addColumn("started_at", "text", (c) => c.notNull())
        .addColumn("finished_at", "text")
        .addColumn("duration_ms", "integer")
        .addPrimaryKeyConstraint(`${T.runs}_pk`, ["user_id", "id"])
        .execute();
      await db.schema.createIndex(`${T.runs}_time_idx`).on(T.runs).columns(["user_id", "started_at"]).execute();
      await db.schema.createIndex(`${T.runs}_flow_idx`).on(T.runs).columns(["user_id", "flow_id", "started_at"]).execute();
      await db.schema
        .createTable(T.pending)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("run_id", "text", (c) => c.notNull())
        .addColumn("flow_id", "text", (c) => c.notNull())
        .addColumn("due_at", "text", (c) => c.notNull())
        .addColumn("data", "text", (c) => c.notNull())
        .addColumn("created_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.pending}_pk`, ["user_id", "id"])
        .execute();
      await db.schema.createIndex(`${T.pending}_due_idx`).on(T.pending).column("due_at").execute();
      await db.schema
        .createTable(T.notifications)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("title", "text", (c) => c.notNull())
        .addColumn("body", "text", (c) => c.notNull())
        .addColumn("flow_id", "text")
        .addColumn("run_id", "text")
        .addColumn("read", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.notifications}_pk`, ["user_id", "id"])
        .execute();
      await db.schema.createIndex(`${T.notifications}_time_idx`).on(T.notifications).columns(["user_id", "created_at"]).execute();
    },
  },
};

export const num = (v: unknown) => Number(v ?? 0);
export const now = () => new Date().toISOString();

export function parseJson<V>(s: unknown, fallback: V): V {
  if (typeof s !== "string" || !s) return fallback;
  try {
    return JSON.parse(s) as V;
  } catch {
    return fallback;
  }
}

export interface FlowRow {
  user_id: string;
  id: string;
  name: string;
  kind: string;
  enabled: number | string;
  graph: string;
  tz: string;
  hook_hash: string | null;
  hook_secret: string | null;
  error_count: number | string;
  disabled_reason: string | null;
  last_run_at: string | null;
  last_run_status: string | null;
  created_at: string;
  updated_at: string;
}

export function toFlow(r: FlowRow, hookPath: string | null, nextRunAt: string | null): Flow {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind === "advanced" ? "advanced" : "simple",
    enabled: !!num(r.enabled),
    graph: parseJson<FlowGraph>(r.graph, { nodes: [], edges: [] }),
    tz: r.tz,
    hookPath,
    errorCount: num(r.error_count),
    disabledReason: r.disabled_reason ?? null,
    lastRunAt: r.last_run_at ?? null,
    lastRunStatus: (r.last_run_status as RunStatus | null) ?? null,
    nextRunAt,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function toRun(r: any, withSteps = true): Run {
  return {
    id: r.id,
    flowId: r.flow_id,
    flowName: r.flow_name,
    trigger: r.trigger,
    status: r.status as RunStatus,
    triggerData: parseJson<Record<string, unknown>>(r.trigger_data, {}),
    steps: withSteps ? parseJson<StepLog[]>(r.steps, []) : [],
    error: r.error ?? null,
    startedAt: r.started_at,
    finishedAt: r.finished_at ?? null,
    durationMs: r.duration_ms === null || r.duration_ms === undefined ? null : num(r.duration_ms),
  };
}

export const toNotification = (r: any): Notification => ({
  id: r.id,
  title: r.title,
  body: r.body,
  flowId: r.flow_id ?? null,
  runId: r.run_id ?? null,
  read: !!num(r.read),
  createdAt: r.created_at,
});
