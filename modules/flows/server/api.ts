import { z } from "zod";
import { ApiError, defineOp, flag, type ApiCall, type ApiOperation } from "@cortex/core/server";
import { HTTP, type Flow, type Notification, type Run, type StepLog } from "../shared/types";

/*
 * Flows for API tokens: read flows, runs and notifications, and run a flow.
 * Nothing here makes, changes or deletes a flow: a token that could write a
 * flow could make it call any address or act in any app on a schedule.
 * Steps' settings are left out (an HTTP step's address, body and headers can
 * carry keys, in runs too), as are webhook addresses (the secret is the
 * address). A run started here
 * keeps the token's network rules, since its input can reach a step's URL.
 */

const ID = z.string().min(1).max(64).regex(/^[\w-]+$/, "That id isn't valid");
const url = (id: string) => `/flows/f/${id}`;

type Catalog = { triggers: { type: string; label: string }[]; actions: { id: string; label: string }[] };

async function labels(call: ApiCall) {
  const c = await call.module<Catalog>("GET", "/catalog");
  return new Map<string, string>([...c.triggers.map((t) => [t.type, t.label] as const), ...c.actions.map((a) => [a.id, a.label] as const)]);
}

const flowOut = (f: Flow) => ({
  id: f.id,
  name: f.name,
  kind: f.kind,
  enabled: f.enabled,
  hasWebhook: f.hookPath !== null,
  triggers: f.graph.nodes.filter((n) => n.kind === "trigger").map((n) => n.type),
  steps: f.graph.nodes.filter((n) => n.kind !== "trigger").length,
  disabledReason: f.disabledReason,
  lastRunAt: f.lastRunAt,
  lastRunStatus: f.lastRunStatus,
  nextRunAt: f.nextRunAt ?? null,
  url: url(f.id),
});

/** An HTTP step's logged input holds its resolved address, body and headers, any of which can be a key: show only the method and host. */
function hostOf(u: unknown): string | null {
  try {
    return typeof u === "string" ? new URL(u).host : null;
  } catch {
    return null;
  }
}
const stepOut = (s: StepLog): StepLog => {
  if (s.type !== HTTP) return s;
  const i = (s.input && typeof s.input === "object" ? s.input : {}) as Record<string, unknown>;
  return { ...s, input: { method: typeof i.method === "string" ? i.method : null, host: hostOf(i.url) } };
};
const runOut = (r: Run, steps = true) => ({ ...r, steps: steps ? r.steps.map(stepOut) : undefined, url: `/flows/runs?flow=${r.flowId}` });

export const flowsApi: ApiOperation[] = [
  defineOp({
    id: "flows.list_flows",
    app: "flows",
    access: "read",
    method: "GET",
    path: "/flows",
    title: "List flows",
    description: "Your automations: name, whether they're on, what starts them and how their last run went.",
    input: z.object({ enabled: flag.optional() }),
    async run(i, call) {
      const r = await call.module<{ flows: Flow[] }>("GET", "/");
      return { items: r.flows.filter((f) => i.enabled === undefined || f.enabled === i.enabled).map(flowOut) };
    },
  }),
  defineOp({
    id: "flows.get_flow",
    app: "flows",
    access: "read",
    method: "GET",
    path: "/flows/{id}",
    title: "Read a flow",
    description: "A flow's triggers and steps in order (their names, not their settings).",
    input: z.object({ id: ID }),
    async run(i, call) {
      const [f, names] = await Promise.all([call.module<Flow>("GET", `/${i.id}`), labels(call)]);
      return {
        ...flowOut(f),
        nodes: f.graph.nodes.map((n) => ({ id: n.id, kind: n.kind, type: n.type, label: names.get(n.type) ?? n.type })),
        edges: f.graph.edges.map((e) => ({ from: e.from, to: e.to, port: e.port })),
      };
    },
  }),
  defineOp({
    id: "flows.run_flow",
    app: "flows",
    access: "write",
    method: "POST",
    path: "/flows/{id}/run",
    title: "Run a flow",
    description:
      "Runs a flow now. A flow with a Manual trigger starts from it; otherwise input is the trigger's data (strings), or the last run's when left out. Returns the run.",
    input: z.object({
      id: ID,
      input: z
        .record(z.string().max(100), z.string().max(5000))
        .refine((o) => Object.keys(o).length <= 50 && JSON.stringify(o).length <= 10_000, "Keep input under 10 KB")
        .optional(),
    }),
    async run(i, call) {
      const f = await call.module<Flow>("GET", `/${i.id}`);
      if (!f.enabled) throw new ApiError("invalid", "That flow is turned off");
      const r = await call.module<Run>("POST", `/${i.id}/run`, i.input ? { triggerData: i.input } : {});
      return { ...runOut(r), flowName: f.name };
    },
    summary: (_i, o) => `Ran "${o.flowName}" (${o.status})`,
  }),
  defineOp({
    id: "flows.list_runs",
    app: "flows",
    access: "read",
    method: "GET",
    path: "/flows/runs",
    title: "List runs",
    description: "Recent runs, newest first. before is the startedAt of the last one you have, for the next page.",
    input: z.object({
      flow: ID.optional(),
      status: z.enum(["ok", "error", "waiting", "skipped", "running"]).optional(),
      before: z.string().max(40).optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }),
    async run(i, call) {
      const p = new URLSearchParams({ limit: String(i.limit) });
      if (i.flow) p.set("flow", i.flow);
      if (i.status) p.set("status", i.status);
      if (i.before) p.set("before", i.before);
      const r = await call.module<{ runs: Run[] }>("GET", `/runs/list?${p}`);
      return { items: r.runs.map((x) => runOut(x, false)) };
    },
  }),
  defineOp({
    id: "flows.get_run",
    app: "flows",
    access: "read",
    method: "GET",
    path: "/flows/runs/{id}",
    title: "Read a run",
    description: "A run with what each step received and returned, and any error.",
    input: z.object({ id: ID }),
    async run(i, call) {
      return runOut(await call.module<Run>("GET", `/runs/${i.id}`));
    },
  }),
  defineOp({
    id: "flows.list_notifications",
    app: "flows",
    access: "read",
    method: "GET",
    path: "/flows/notifications",
    title: "List notifications",
    description: "Notifications your flows sent, newest first, with how many are unread.",
    input: z.object({ since: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }),
    async run(i, call) {
      const p = new URLSearchParams({ limit: String(i.limit) });
      if (i.since) p.set("since", i.since);
      return call.module<{ items: Notification[]; unread: number }>("GET", `/notifications/list?${p}`);
    },
  }),
];
