import { useMemo, useState } from "react";
import { uses12Hour, formatClock } from "@cortex/core";
import { DateInput, dateLocale, Button, Icon, Segmented, Toggle, type IconName } from "@cortex/ui";
import { describeSchedule, nextRun } from "../shared/schedule";
import { waitPhrase } from "../shared/describe";
import { DEFAULT_SCHEDULE, HTTP, MANUAL, OPS, SCHEDULE, WEBHOOK, type ConditionOp, type FlowGraph, type FlowNode, type NodeKind, type ScheduleSpec } from "../shared/types";
import { appOf, moduleOf, useChoices, type ActionInfo, type Catalog, type TriggerInfo } from "./data";
import { Select, TokenField, type PickItem, type TokenGroup } from "./ui";

/*
 * What every step is and how it's configured, shared by the sentence
 * editor and the canvas: labels and icons, the settings form for each
 * kind, the {{tokens}} a step can use, and what's still missing.
 */

type FieldInfo = TriggerInfo["outputs"][number];
type AnyField = ActionInfo["params"][number];

export const LOGIC: { kind: NodeKind; type: string; label: string; description: string; icon: IconName }[] = [
  { kind: "condition", type: "flows.condition", label: "Condition", description: "Compare a value: continue on yes or no.", icon: "shuffle" },
  { kind: "filter", type: "flows.filter", label: "Only if", description: "Continue only when a value matches.", icon: "sliders" },
  { kind: "all", type: "flows.all", label: "All of", description: "Continue once every incoming branch arrives.", icon: "subtask" },
  { kind: "any", type: "flows.any", label: "Any of", description: "Continue when the first incoming branch arrives.", icon: "repeat" },
  { kind: "delay", type: "flows.delay", label: "Wait", description: "Pause, then continue (survives restarts).", icon: "clock" },
];

export interface StepMeta {
  label: string;
  icon: IconName;
  app: string;
  /** "When" / "If" / "Then" / "Wait". */
  role: string;
  known: boolean;
}

export function stepMeta(n: FlowNode, cat: Catalog | undefined): StepMeta {
  if (n.kind === "trigger") {
    const t = cat?.triggers.find((x) => x.type === n.type);
    const app = appOf(moduleOf(n.type));
    const icon = (n.type === SCHEDULE ? "clock" : n.type === WEBHOOK ? "link" : n.type === MANUAL ? "play" : app.icon) as IconName;
    return { label: t?.label ?? n.type, icon, app: app.name, role: "When", known: !!t || !cat };
  }
  if (n.kind === "action") {
    const a = cat?.actions.find((x) => x.id === n.type);
    const app = appOf(moduleOf(n.type));
    const icon = (n.type === HTTP ? "link" : n.type === "flows.notify" ? "bell" : app.icon) as IconName;
    return { label: a?.label ?? n.type, icon, app: app.name, role: "Then", known: !!a || !cat };
  }
  const l = LOGIC.find((x) => x.kind === n.kind)!;
  return { label: l.label, icon: l.icon, app: "Logic", role: n.kind === "delay" ? "Wait" : n.kind === "condition" || n.kind === "filter" ? "If" : "Join", known: true };
}

/** Pickers for adding steps, grouped by app. */
export function triggerItems(cat: Catalog | undefined): PickItem[] {
  return (cat?.triggers ?? [])
    .slice()
    .sort((a, b) => (a.module === "flows" ? -1 : b.module === "flows" ? 1 : appOf(a.module).name.localeCompare(appOf(b.module).name)))
    .map((t) => ({ id: t.type, label: t.label, description: t.description, icon: stepMeta({ id: "", kind: "trigger", type: t.type, params: {}, x: 0, y: 0 }, cat).icon, group: appOf(t.module).name, groupIcon: appOf(t.module).icon as IconName }));
}

export function actionItems(cat: Catalog | undefined, withWait = false): PickItem[] {
  const items: PickItem[] = (cat?.actions ?? [])
    .slice()
    .sort((a, b) => (a.module === "flows" ? 1 : b.module === "flows" ? -1 : appOf(a.module).name.localeCompare(appOf(b.module).name)))
    .map((a) => ({ id: a.id, label: a.label, description: a.description, icon: stepMeta({ id: "", kind: "action", type: a.id, params: {}, x: 0, y: 0 }, cat).icon, group: appOf(a.module).name, groupIcon: appOf(a.module).icon as IconName }));
  if (withWait) items.push({ id: "flows.delay", label: "Wait", description: "Pause before the next step.", icon: "clock", group: "Logic", groupIcon: "sliders" });
  return items;
}

/** Default params for a new step of a kind/type. */
export function defaultParams(kind: NodeKind, type: string, cat: Catalog | undefined, graph?: FlowGraph): Record<string, unknown> {
  if (kind === "trigger" && type === SCHEDULE) return { ...DEFAULT_SCHEDULE };
  if (kind === "delay") return { amount: 1, unit: "hours" };
  if (kind === "condition" || kind === "filter") {
    const t = graph?.nodes.find((n) => n.kind === "trigger");
    const first = t ? cat?.triggers.find((x) => x.type === t.type)?.outputs.find((o) => o.key !== "json" && o.key !== "query") : undefined;
    return { left: first ? `{{trigger.${first.key}}}` : "", op: "equals", right: "" };
  }
  if (kind === "action") {
    const a = cat?.actions.find((x) => x.id === type);
    return Object.fromEntries((a?.params ?? []).filter((p) => p.default !== undefined).map((p) => [p.key, p.type === "boolean" ? p.default : String(p.default)]));
  }
  return {};
}

/** Steps that lead to this one (any distance). */
function ancestors(g: FlowGraph, id: string): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const e of g.edges) if (e.to === cur && !out.has(e.from)) (out.add(e.from), stack.push(e.from));
  }
  return out;
}

/** The tokens a step can use: the trigger's values, earlier actions' results, the time. */
export function tokenGroups(g: FlowGraph, nodeId: string, cat: Catalog | undefined, linear = false): TokenGroup[] {
  const before = linear ? linearBefore(g, nodeId) : ancestors(g, nodeId);
  const groups: TokenGroup[] = [];
  const triggers = g.nodes.filter((n) => n.kind === "trigger");
  const seen = new Set<string>();
  const tTokens = triggers.flatMap((t) => (cat?.triggers.find((x) => x.type === t.type)?.outputs ?? []).filter((o) => !seen.has(o.key) && seen.add(o.key)).map((o) => ({ token: o.key === "json" || o.key === "query" ? `{{trigger.${o.key}.name}}` : `{{trigger.${o.key}}}`, label: o.label, hint: o.hint })));
  if (tTokens.length) groups.push({ label: triggers.length === 1 ? stepMeta(triggers[0], cat).label : "Trigger", tokens: tTokens });
  for (const n of g.nodes) {
    if (n.kind !== "action" || !before.has(n.id)) continue;
    const a = cat?.actions.find((x) => x.id === n.type);
    if (!a?.outputs.length) continue;
    groups.push({ label: a.label, tokens: [...a.outputs.map((o) => ({ token: o.key === "json" ? `{{step.${n.id}.json.name}}` : `{{step.${n.id}.${o.key}}}`, label: o.label, hint: o.hint })), { token: `{{step.${n.id}.error}}`, label: "Error message", hint: "Set when the step failed" }] });
  }
  groups.push({
    label: "Now",
    tokens: [
      { token: "{{now.date}}", label: "Today's date" },
      { token: "{{now.time}}", label: "Time" },
      { token: "{{now.weekday}}", label: "Weekday" },
      { token: "{{now.datetime}}", label: "Date and time" },
    ],
  });
  return groups;
}

function linearBefore(g: FlowGraph, id: string): Set<string> {
  return ancestors(g, id);
}

/** What still needs filling in before the step can run, or null. */
export function incomplete(n: FlowNode, cat: Catalog | undefined): string | null {
  if (!cat) return null;
  const meta = stepMeta(n, cat);
  if (!meta.known) return "This app isn't available";
  if (n.kind === "action") {
    const a = cat.actions.find((x) => x.id === n.type)!;
    const miss = a.params.find((p) => p.required && (n.params[p.key] === undefined || String(n.params[p.key]).trim() === ""));
    return miss ? `${miss.label} is empty` : null;
  }
  if (n.kind === "trigger" && n.type === SCHEDULE) {
    const s = n.params as unknown as ScheduleSpec;
    if (s.mode === "weekly" && !s.days?.length) return "Pick at least one day";
    if (s.mode === "once" && !s.date) return "Pick a date";
    return null;
  }
  if (n.kind === "condition" || n.kind === "filter") return String(n.params.left ?? "").trim() ? null : "Choose a value to compare";
  return null;
}

/** One line describing a step's settings, for cards on the canvas. */
export function summary(n: FlowNode, cat: Catalog | undefined): string {
  if (n.kind === "trigger" && n.type === SCHEDULE) return describeSchedule({ ...DEFAULT_SCHEDULE, ...(n.params as Partial<ScheduleSpec>) }, formatClock);
  if (n.kind === "trigger" && n.type === WEBHOOK) return "POST to the flow's secret address";
  if (n.kind === "trigger" && n.type === MANUAL) return "Press Run";
  if (n.kind === "delay") return waitPhrase(n.params).replace(/^w/, "W");
  if (n.kind === "condition" || n.kind === "filter") {
    const op = OPS.find((o) => o.value === n.params.op);
    return `${prettyTokens(String(n.params.left ?? "")) || "…"} ${op?.label ?? "?"}${op?.unary ? "" : ` ${prettyTokens(String(n.params.right ?? "")) || "…"}`}`;
  }
  if (n.kind === "all") return "Every branch arrives";
  if (n.kind === "any") return "The first branch arrives";
  const defs: AnyField[] = n.kind === "action" ? (cat?.actions.find((x) => x.id === n.type)?.params ?? []) : (cat?.triggers.find((x) => x.type === n.type)?.params ?? []);
  const parts = defs
    .filter((f) => f.type !== "select" && f.type !== "boolean" && String(n.params[f.key] ?? "").trim())
    .slice(0, 2)
    .map((f) => prettyTokens(String(n.params[f.key])));
  return parts.join(" · ") || (n.kind === "trigger" ? (cat?.triggers.find((x) => x.type === n.type)?.description ?? "") : "");
}

/** `{{trigger.title}}` → `‹title›` for compact display. */
export const prettyTokens = (s: string) => s.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k: string) => `‹${k.split(".").slice(k.startsWith("step.") ? 2 : 1).join(".") || k}›`);

/* ----------------------------------------------------------- settings UI */

export interface SettingsProps {
  node: FlowNode;
  graph: FlowGraph;
  cat: Catalog | undefined;
  tz: string;
  hookPath: string | null;
  onParams: (params: Record<string, unknown>) => void;
  onRegenerateHook?: () => void;
  /** Sentence editor: tokens from earlier steps in the line. */
  linear?: boolean;
}

/** The settings form for a step. */
export function StepSettings(p: SettingsProps) {
  const { node, cat } = p;
  const groups = useMemo(() => tokenGroups(p.graph, node.id, cat, p.linear), [p.graph, node.id, cat, p.linear]);
  const set = (k: string, v: unknown) => p.onParams({ ...node.params, [k]: v });
  if (node.kind === "trigger") {
    if (node.type === SCHEDULE) return <ScheduleSettings spec={{ ...DEFAULT_SCHEDULE, ...(node.params as Partial<ScheduleSpec>) }} tz={p.tz} onChange={(s) => p.onParams(s as unknown as Record<string, unknown>)} />;
    if (node.type === WEBHOOK) return <WebhookSettings hookPath={p.hookPath} onRegenerate={p.onRegenerateHook} />;
    if (node.type === MANUAL) return <p className="fl-help">Starts when you press Run at the top of the flow, or an Action button on a dashboard.</p>;
    const t = cat?.triggers.find((x) => x.type === node.type);
    if (!t) return <p className="fl-help">This trigger's app isn't available. Turn it on in Settings → Apps.</p>;
    return (
      <div className="fl-fields">
        {t.description && <p className="fl-help">{t.description}</p>}
        {t.params.map((f) => (
          <FieldRow key={f.key} field={f} value={node.params[f.key]} onChange={(v) => set(f.key, v)} groups={[]} kind="trigger" ownerId={t.type} />
        ))}
      </div>
    );
  }
  if (node.kind === "condition" || node.kind === "filter") return <ConditionSettings params={node.params} groups={groups} onChange={p.onParams} filter={node.kind === "filter"} />;
  if (node.kind === "delay") return <DelaySettings params={node.params} onChange={p.onParams} />;
  if (node.kind === "all") return <p className="fl-help">Waits until every wire coming into it has arrived in the same run, then continues. A branch that stops early (a condition that doesn't hold) means it never continues.</p>;
  if (node.kind === "any") return <p className="fl-help">Continues as soon as the first wire coming into it arrives; later arrivals in the same run are ignored.</p>;
  const a = cat?.actions.find((x) => x.id === node.type);
  if (!a) return <p className="fl-help">This step's app isn't available. Turn it on in Settings → Apps.</p>;
  return (
    <div className="fl-fields">
      {a.description && <p className="fl-help">{a.description}</p>}
      {a.params.map((f) => (
        <FieldRow key={f.key} field={f} value={node.params[f.key]} onChange={(v) => set(f.key, v)} groups={groups} kind="action" ownerId={a.id} />
      ))}
    </div>
  );
}

const DATE_SUGGEST = ["today", "tomorrow", "+7d"];

function FieldRow({ field, value, onChange, groups, kind, ownerId }: { field: FieldInfo; value: unknown; onChange: (v: unknown) => void; groups: TokenGroup[]; kind: "trigger" | "action"; ownerId: string }) {
  const str = value === undefined || value === null ? "" : String(value);
  const label = (
    <span className="fl-field__label">
      {field.label}
      {field.required && <span className="fl-field__req" aria-label="required">·</span>}
    </span>
  );
  let input;
  if (field.type === "boolean") {
    return (
      <div className="fl-field fl-field--row">
        {label}
        <Toggle checked={value === true || value === "true"} onChange={(v) => onChange(v)} />
      </div>
    );
  } else if (field.type === "select") {
    input = field.dynamic ? (
      <DynamicSelect kind={kind} ownerId={ownerId} field={field} value={str} onChange={onChange} />
    ) : (
      <Select value={str} options={field.options ?? []} onChange={onChange} allowEmpty={!field.required} emptyLabel={kind === "trigger" ? "Any" : "None"} ariaLabel={field.label} />
    );
  } else {
    input = (
      <>
        <TokenField value={str} onChange={onChange} groups={groups} multiline={field.type === "longtext"} placeholder={field.placeholder ?? (field.type === "date" ? "today, tomorrow, 2027-01-31 or a value" : field.type === "time" ? "18:00" : field.type === "number" ? "0" : "")} ariaLabel={field.label} invalid={field.required && !str.trim() ? undefined : false} />
        {field.type === "date" && (
          <span className="fl-chips">
            {DATE_SUGGEST.map((d) => (
              <button key={d} type="button" className={`fl-chip${str === d ? " is-on" : ""}`} onClick={() => onChange(d)}>
                {d}
              </button>
            ))}
          </span>
        )}
      </>
    );
  }
  return (
    <label className="fl-field" onClick={(e) => field.type === "select" && e.preventDefault()}>
      {label}
      {input}
      {field.hint && <span className="fl-field__hint">{field.hint}</span>}
    </label>
  );
}

function DynamicSelect({ kind, ownerId, field, value, onChange }: { kind: "trigger" | "action"; ownerId: string; field: FieldInfo; value: string; onChange: (v: string) => void }) {
  const q = useChoices(kind, ownerId, field.key);
  return <Select value={value} options={q.data ?? []} loading={q.isPending} onChange={onChange} allowEmpty={!field.required} emptyLabel={kind === "trigger" ? "Any" : "Default"} placeholder={`Choose ${field.label.toLowerCase()}`} ariaLabel={field.label} />;
}

function ConditionSettings({ params, groups, onChange, filter }: { params: Record<string, unknown>; groups: TokenGroup[]; onChange: (p: Record<string, unknown>) => void; filter: boolean }) {
  const op = OPS.find((o) => o.value === params.op) ?? OPS[0];
  return (
    <div className="fl-fields">
      <p className="fl-help">{filter ? "The flow continues only when this holds." : "Wire the yes and no ports to what should happen in each case."} Text compares without case; numbers compare as numbers.</p>
      <label className="fl-field">
        <span className="fl-field__label">Value</span>
        <TokenField value={String(params.left ?? "")} onChange={(v) => onChange({ ...params, left: v })} groups={groups} placeholder="{{trigger.title}}" ariaLabel="Value" />
      </label>
      <div className="fl-field">
        <span className="fl-field__label">Comparison</span>
        <Select value={op.value} options={OPS} onChange={(v) => onChange({ ...params, op: v as ConditionOp })} ariaLabel="Comparison" />
      </div>
      {!op.unary && (
        <label className="fl-field">
          <span className="fl-field__label">Compared with</span>
          <TokenField value={String(params.right ?? "")} onChange={(v) => onChange({ ...params, right: v })} groups={groups} ariaLabel="Compared with" />
        </label>
      )}
    </div>
  );
}

function DelaySettings({ params, onChange }: { params: Record<string, unknown>; onChange: (p: Record<string, unknown>) => void }) {
  return (
    <div className="fl-fields">
      <div className="fl-inline">
        <input className="fl-num" type="number" min={1} max={params.unit === "days" ? 30 : params.unit === "hours" ? 720 : 43200} value={String(params.amount ?? 1)} aria-label="Wait for" onChange={(e) => onChange({ ...params, amount: Math.max(1, Number(e.target.value) || 1) })} />
        <Segmented size="sm" value={String(params.unit ?? "hours")} options={[{ value: "minutes", label: "Minutes" }, { value: "hours", label: "Hours" }, { value: "days", label: "Days" }]} onChange={(v) => onChange({ ...params, unit: v })} aria-label="Unit" />
      </div>
      <p className="fl-help">Up to 30 days. Waits are saved, so they carry on after a restart.</p>
    </div>
  );
}

const DAY_LETTERS = ["S", "M", "T", "W", "T", "F", "S"];
const DAY_FULL = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function ScheduleSettings({ spec, tz, onChange }: { spec: ScheduleSpec; tz: string; onChange: (s: ScheduleSpec) => void }) {
  const next = nextRun(spec, tz, Date.now());
  const set = (patch: Partial<ScheduleSpec>) => onChange({ ...spec, ...patch });
  const preset = spec.days.slice().sort().join(",");
  return (
    <div className="fl-fields">
      <Segmented
        size="sm"
        value={spec.mode}
        options={[
          { value: "daily", label: "Every day" },
          { value: "weekly", label: "Some days" },
          { value: "once", label: "Once" },
          { value: "interval", label: "Repeat" },
        ]}
        onChange={(v) => set({ mode: v as ScheduleSpec["mode"] })}
        aria-label="How often"
      />
      {spec.mode === "weekly" && (
        <div className="fl-field">
          <span className="fl-field__label">On</span>
          <div className="fl-days" role="group" aria-label="Days">
            {DAY_LETTERS.map((d, i) => {
              const on = spec.days.includes(i);
              return (
                <button key={i} type="button" className={`fl-day${on ? " is-on" : ""}`} aria-pressed={on} aria-label={DAY_FULL[i]} title={DAY_FULL[i]} onClick={() => set({ days: on ? spec.days.filter((x) => x !== i) : [...spec.days, i].sort() })}>
                  {d}
                </button>
              );
            })}
          </div>
          <span className="fl-chips">
            {[
              ["Mon–Fri", [1, 2, 3, 4, 5]],
              ["Weekends", [0, 6]],
              ["Sundays", [0]],
            ].map(([l, days]) => (
              <button key={l as string} type="button" className={`fl-chip${preset === (days as number[]).join(",") ? " is-on" : ""}`} onClick={() => set({ days: days as number[] })}>
                {l as string}
              </button>
            ))}
          </span>
        </div>
      )}
      {spec.mode === "once" && (
        <label className="fl-field">
          <span className="fl-field__label">Date</span>
          <DateInput className="fl-native" value={spec.date} required onChange={(date) => set({ date })} />
        </label>
      )}
      {spec.mode !== "interval" ? (
        <label className="fl-field">
          <span className="fl-field__label">At</span>
          <input className="fl-native" type="time" value={spec.time} onChange={(e) => e.target.value && set({ time: e.target.value })} />
        </label>
      ) : (
        <div className="fl-field">
          <span className="fl-field__label">Every</span>
          <div className="fl-inline">
            <input className="fl-num" type="number" min={1} max={10000} value={spec.every} aria-label="Every" onChange={(e) => set({ every: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} />
            <Segmented size="sm" value={spec.unit} options={[{ value: "minutes", label: "Minutes" }, { value: "hours", label: "Hours" }]} onChange={(v) => set({ unit: v as ScheduleSpec["unit"] })} aria-label="Unit" />
          </div>
          {spec.unit === "minutes" && spec.every < 5 && <span className="fl-field__hint">Runs at most every 5 minutes.</span>}
        </div>
      )}
      <p className="fl-help fl-help--meta">
        <Icon name="clock" size={12} />
        {next ? `Next ${new Date(next).toLocaleString(dateLocale(), { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: uses12Hour() })}` : "No upcoming time"} · {tz.replace(/_/g, " ")}
      </p>
    </div>
  );
}

function WebhookSettings({ hookPath, onRegenerate }: { hookPath: string | null; onRegenerate?: () => void }) {
  const [copied, setCopied] = useState(false);
  if (!hookPath) return <p className="fl-help">Save the flow to get its secret address.</p>;
  const url = `${window.location.origin}${hookPath}`;
  const canCopy = typeof navigator !== "undefined" && !!navigator.clipboard;
  return (
    <div className="fl-fields">
      <p className="fl-help">Send a POST here from another service. A JSON body's fields become {"{{trigger.json.name}}"}; query parameters {"{{trigger.query.name}}"}. Keep the address secret: anyone with it can start this flow.</p>
      <div className="fl-hook">
        <code className="fl-hook__url">{url}</code>
        {canCopy && (
          <Button
            size="sm"
            variant="ghost"
            icon={copied ? "check" : "copy"}
            aria-label="Copy address"
            onClick={() =>
              void navigator.clipboard.writeText(url).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              })
            }
          />
        )}
      </div>
      {onRegenerate && (
        <Button size="sm" variant="ghost" icon="repeat" onClick={onRegenerate}>
          New address
        </Button>
      )}
    </div>
  );
}
