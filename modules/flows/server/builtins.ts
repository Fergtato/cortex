import { forUser, newId, type AutomationActionDef, type ServerContext, type TriggerDef } from "@cortex/core/server";
import { HTTP, MANUAL, NOTIFY, SCHEDULE, WEBHOOK } from "../shared/types";
import { now, T } from "./db";

/*
 * Flows' own triggers and actions. The triggers are never emitted on the
 * bus: the scheduler, the Run button and the webhook start them directly.
 * The actions are ordinary catalogue actions, so other automation code
 * could use them too.
 */

export const builtinTriggers: TriggerDef[] = [
  {
    type: SCHEDULE,
    label: "Time and date",
    phrase: "it's time",
    description: "Every day, on chosen weekdays, on a date, or every few minutes or hours, in your time zone.",
    outputs: [
      { key: "date", label: "Date", type: "date" },
      { key: "time", label: "Time", type: "time" },
      { key: "weekday", label: "Weekday", type: "text" },
    ],
  },
  {
    type: MANUAL,
    label: "Run button",
    phrase: "I press run",
    description: "Starts when you press Run on the flow.",
    outputs: [
      { key: "date", label: "Date", type: "date" },
      { key: "time", label: "Time", type: "time" },
    ],
  },
  {
    type: WEBHOOK,
    label: "Webhook",
    phrase: "a webhook is called",
    description: "Starts when another service sends a POST to this flow's secret address.",
    outputs: [
      { key: "body", label: "Body", type: "longtext" },
      { key: "json", label: "JSON field", type: "text", hint: "Add the field name after json, e.g. {{trigger.json.title}}." },
      { key: "query", label: "Query value", type: "text", hint: "Add the parameter name, e.g. {{trigger.query.id}}." },
    ],
  },
];

/** Extra facts the engine hands its own actions. */
export interface RunMeta {
  flowId: string;
  runId: string;
}

const MAX_BODY = 100 * 1024;
const BLOCKED_HEADERS = new Set(["host", "content-length", "cookie", "connection", "transfer-encoding", "user-agent"]);

export function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    const name = line.slice(0, i).trim().toLowerCase();
    const value = line.slice(i + 1).trim();
    if (!/^[a-z0-9-]{1,64}$/.test(name) || BLOCKED_HEADERS.has(name) || /[\r\n]/.test(value) || value.length > 2000) continue;
    out[name] = value;
  }
  return out;
}

export async function notify(ctx: ServerContext, userId: string, input: Record<string, unknown>, meta?: RunMeta) {
  const title = String(input.title ?? "").trim().slice(0, 200);
  if (!title) throw new Error("A notification needs a title.");
  const id = newId();
  await forUser(ctx.db, userId)
    .insertInto(T.notifications, { id, title, body: String(input.body ?? "").slice(0, 2000), flow_id: meta?.flowId ?? null, run_id: meta?.runId ?? null, read: 0, created_at: now() })
    .execute();
  return { id };
}

/** An HTTP request through ctx.outbound (the person's network policy; private addresses refused for non-admins). */
export async function http(ctx: ServerContext, _userId: string, input: Record<string, unknown>) {
  const url = String(input.url ?? "").trim();
  if (!/^https?:\/\//i.test(url)) throw new Error("The address must start with http:// or https://.");
  const method = input.method === "GET" ? "GET" : "POST";
  const headers: Record<string, string> = { accept: "application/json, text/plain;q=0.9, */*;q=0.5", ...parseHeaders(String(input.headers ?? "")) };
  let body: string | undefined;
  if (method === "POST") {
    body = String(input.body ?? "");
    if (!headers["content-type"]) headers["content-type"] = "application/json";
    if (body.length > MAX_BODY) throw new Error("The request body is too large.");
  }
  const res = await ctx.outbound(url, headers, { method, body, timeoutMs: 10_000 });
  const text = res.text().slice(0, MAX_BODY);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  if (res.status >= 400) throw new Error(`The server answered ${res.status}.`);
  return { status: res.status, body: text.slice(0, 10_000), json };
}

export const builtinActions: AutomationActionDef[] = [
  {
    id: NOTIFY,
    label: "Send a notification",
    phrase: "notify me",
    description: "Shows a notification in Cortex.",
    params: [
      { key: "title", label: "Title", type: "text", required: true, placeholder: "Something happened" },
      { key: "body", label: "Message", type: "longtext" },
    ],
    outputs: [{ key: "id", label: "Notification id", type: "text" }],
    run: (ctx, userId, input) => notify(ctx, userId, input),
  },
  {
    id: HTTP,
    label: "HTTP request",
    phrase: "send a web request",
    description: "Calls another service with GET or a JSON POST.",
    noDemo: true,
    params: [
      { key: "method", label: "Method", type: "select", options: [{ value: "POST", label: "POST" }, { value: "GET", label: "GET" }], default: "POST" },
      { key: "url", label: "Address", type: "text", required: true, placeholder: "https://example.com/hook" },
      { key: "body", label: "JSON body", type: "longtext", placeholder: '{ "title": "{{trigger.title}}" }', hint: "Sent with POST. Token values are escaped to sit inside JSON quotes." },
      { key: "headers", label: "Headers", type: "longtext", placeholder: "Authorization: Bearer …", hint: "One per line." },
    ],
    outputs: [
      { key: "status", label: "Status", type: "number" },
      { key: "body", label: "Response", type: "longtext" },
      { key: "json", label: "Response JSON field", type: "text", hint: "Add the field name after json." },
    ],
    run: (ctx, userId, input) => http(ctx, userId, input),
  },
];
