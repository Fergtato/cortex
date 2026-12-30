import { useMemo, useRef, type ReactNode } from "react";
import { uses12Hour, formatClock, PageFrame, useRouter, type ModuleViewProps } from "@cortex/core";
import { dateLocale, Badge, Button, Icon, Segmented, Sidebar, Toggle, type IconName } from "hexium";
import "./flows.css";
import { sentence, walkOrder } from "../shared/describe";
import type { Flow, Run, RunStatus } from "../shared/types";
import { ago, appOf, duration, moduleOf, until, useFlowActions, useFlows, useLiveCatalog, useNotifications, usePhrases, useRun, useRuns, type Catalog } from "./data";
import { adoptedIds, FlowEditor, KeyValues, ResultBadge } from "./editor";
import { stepMeta } from "./steps";
import { TEMPLATES, typesOf, type Template } from "./templates";
import { MenuButton } from "./ui";

export const BASE = "/flows";

/* ---------------------------------------------------------------- sidebar */

export function FlowsSidebar({ subpath }: ModuleViewProps) {
  const { navigate } = useRouter();
  const flows = useFlows().data ?? [];
  const unread = useNotifications().data?.unread ?? 0;
  const active = subpath.startsWith("/f/") ? `/f/${subpath.split("/")[2]}` : (["/templates", "/runs", "/notifications"].find((p) => subpath.startsWith(p)) ?? "/");
  return (
    <Sidebar
      title="Flows"
      actions={<MenuButton className="cx-btn cx-btn--ghost cx-btn--sm cx-btn--icon" title="New flow" items={newItems(navigate)}><Icon name="plus" size={14} /></MenuButton>}
      sections={[
        {
          items: [
            { id: "/", label: "All flows", icon: "flow", count: flows.length || undefined },
            { id: "/templates", label: "Templates", icon: "template" },
            { id: "/runs", label: "Run history", icon: "timeline" },
            { id: "/notifications", label: "Notifications", icon: "bell", count: unread || undefined },
          ],
        },
        ...(flows.length ? [{ label: "Your flows", items: flows.slice(0, 50).map((f) => ({ id: `/f/${f.id}`, label: f.name, icon: (f.enabled ? "bolt" : "minus") as IconName })) }] : []),
      ]}
      active={active}
      onSelect={(id) => navigate(id === "/" ? BASE : BASE + id)}
    />
  );
}

const newItems = (navigate: (to: string) => void) => [
  { id: "simple", label: "Simple flow", icon: "list" as const, onSelect: () => navigate(`${BASE}/new?kind=simple`) },
  { id: "advanced", label: "Advanced flow", icon: "canvas" as const, onSelect: () => navigate(`${BASE}/new?kind=advanced`) },
  "sep" as const,
  { id: "templates", label: "From a template", icon: "template" as const, onSelect: () => navigate(`${BASE}/templates`) },
];

/* ------------------------------------------------------------------ pages */

export function FlowsPage({ subpath }: ModuleViewProps) {
  const { search } = useRouter();
  const params = new URLSearchParams(search);
  const editor = useRef<{ key: string; at: string }>({ key: "", at: "" });
  if (subpath.startsWith("/f/") || subpath.startsWith("/new")) {
    const id = subpath.startsWith("/f/") ? subpath.split("/")[2] : null;
    const kind = params.get("kind") === "advanced" ? "advanced" : "simple";
    // Each flow (and each new-flow page) gets its own editor, except that a new
    // flow keeps its editor when its first save moves the address to /f/<id>.
    const at = id ? `f:${id}` : `new:${search}`;
    if (editor.current.at !== at) {
      const adopt = id && adoptedIds.has(id) && editor.current.at.startsWith("new:");
      if (id) adoptedIds.delete(id);
      editor.current = { key: adopt ? editor.current.key : `${at}:${Date.now()}`, at };
    }
    return <FlowEditor key={editor.current.key} id={id} kind={kind} template={params.get("template")} />;
  }
  if (subpath.startsWith("/templates")) return <TemplatesPage />;
  if (subpath.startsWith("/runs/")) return <RunPage id={subpath.split("/")[2]} />;
  if (subpath.startsWith("/runs")) return <RunsPage />;
  if (subpath.startsWith("/notifications")) return <NotificationsPage />;
  return <Home />;
}

function NewButton() {
  const { navigate } = useRouter();
  return (
    <MenuButton className="cx-btn cx-btn--primary cx-btn--sm" title="New flow" items={newItems(navigate)}>
      <Icon name="plus" size={14} />
      <span className="cx-btn__label">New flow</span>
    </MenuButton>
  );
}

function Home() {
  const q = useFlows();
  const flows = q.data;
  const { navigate } = useRouter();
  const on = flows?.filter((f) => f.enabled).length ?? 0;
  return (
    <PageFrame crumbs={["Flows"]} actions={<NewButton />}>
      <div className="fl-page">
        {q.isPending ? (
          <div className="fl-grid">{Array.from({ length: 3 }, (_, i) => <div key={i} className="fl-flow fl-flow--skeleton" />)}</div>
        ) : q.isError ? (
          <p className="fl-muted">Couldn't load your flows.</p>
        ) : !flows?.length ? (
          <div className="fl-hero">
            <span className="fl-hero__icon">
              <Icon name="flow" size={26} />
            </span>
            <h1>Automate the busywork</h1>
            <p>Flows connect your apps: when something happens, or at a time you choose, Cortex does the next thing for you.</p>
            <div className="fl-hero__actions">
              <Button variant="primary" icon="plus" onClick={() => navigate(`${BASE}/new?kind=simple`)}>
                New flow
              </Button>
              <Button variant="ghost" icon="canvas" onClick={() => navigate(`${BASE}/new?kind=advanced`)}>
                Advanced flow
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div className="fl-pagehead">
              <h1>Flows</h1>
              <span className="fl-muted">
                {flows.length} flow{flows.length === 1 ? "" : "s"} · {on} on
              </span>
            </div>
            <div className="fl-grid">
              {flows.map((f) => (
                <FlowCard key={f.id} flow={f} />
              ))}
            </div>
          </>
        )}
        <section className="fl-row">
          <div className="fl-row__head">
            <h2 className="cx-label">Start from a template</h2>
            <Button size="sm" variant="ghost" iconRight="chevron-right" onClick={() => navigate(`${BASE}/templates`)}>
              All templates
            </Button>
          </div>
          <TemplateGrid limit={flows?.length ? 3 : 6} />
        </section>
      </div>
    </PageFrame>
  );
}

/** App icons along a flow: its trigger, then its actions. */
function Chain({ types, cat }: { types: { kind: string; type: string }[]; cat: Catalog | undefined }) {
  const icons = types.filter((t) => t.kind === "trigger" || t.kind === "action").slice(0, 4);
  return (
    <span className="fl-chain" aria-hidden>
      {icons.map((t, i) => (
        <span key={i} className="fl-chain__item">
          {i > 0 && <Icon name="chevron-right" size={11} />}
          <span className={`fl-tile fl-tile--${t.kind} fl-tile--sm`}>
            <Icon name={stepMeta({ id: "", kind: t.kind as "trigger", type: t.type, params: {}, x: 0, y: 0 }, cat).icon} size={13} />
          </span>
        </span>
      ))}
    </span>
  );
}

const STATUS_TONE: Record<RunStatus, "positive" | "negative" | "info" | "neutral"> = { ok: "positive", error: "negative", waiting: "info", running: "info", skipped: "neutral" };
const STATUS_TEXT: Record<RunStatus, string> = { ok: "Ran", error: "Failed", waiting: "Waiting", running: "Running", skipped: "Skipped" };

function FlowCard({ flow }: { flow: Flow }) {
  const { navigate } = useRouter();
  const act = useFlowActions();
  const { data: cat } = useLiveCatalog();
  const phrases = usePhrases();
  const order = useMemo(() => walkOrder(flow.graph), [flow.graph]);
  const meta = flow.lastRunStatus ? `${STATUS_TEXT[flow.lastRunStatus]} ${ago(flow.lastRunAt)}` : "Never run";
  return (
    <article className={`fl-flow${flow.enabled ? " is-on" : ""}`}>
      <button type="button" className="fl-flow__hit" onClick={() => navigate(`${BASE}/f/${flow.id}`)} aria-label={`Open ${flow.name}`} />
      <div className="fl-flow__top">
        <Chain types={order} cat={cat} />
        <span className="fl-flow__toggle">
          <Toggle checked={flow.enabled} onChange={(v) => void act.setEnabled(flow.id, v).catch(() => navigate(`${BASE}/f/${flow.id}`))} />
        </span>
      </div>
      <h3 className="fl-flow__name">{flow.name}</h3>
      <p className="fl-flow__sentence">{sentence(flow.graph, phrases, formatClock)}</p>
      {flow.disabledReason && !flow.enabled && (
        <p className="fl-flow__reason">
          <Icon name="flag" size={12} />
          {flow.disabledReason}
        </p>
      )}
      <div className="fl-flow__meta">
        <span className={`fl-dot fl-dot--${flow.lastRunStatus ?? "none"}`} aria-hidden />
        <span>{meta}</span>
        {flow.enabled && flow.nextRunAt && <span>· next {until(flow.nextRunAt)}</span>}
        {flow.kind === "advanced" && <Badge>Advanced</Badge>}
      </div>
    </article>
  );
}

/* -------------------------------------------------------------- templates */

function TemplatesPage() {
  return (
    <PageFrame crumbs={["Flows", "Templates"]} actions={<NewButton />}>
      <div className="fl-page">
        <div className="fl-pagehead">
          <h1>Templates</h1>
          <span className="fl-muted">Quick starts you can change. They begin switched off.</span>
        </div>
        <TemplateGrid />
      </div>
    </PageFrame>
  );
}

function TemplateGrid({ limit }: { limit?: number }) {
  const { data: cat } = useLiveCatalog();
  const { navigate } = useRouter();
  const known = (t: Template) => typesOf(t).filter((x) => (x.kind === "trigger" ? !cat?.triggers.some((c) => c.type === x.type) : x.kind === "action" ? !cat?.actions.some((c) => c.id === x.type) : false));
  const list = TEMPLATES.map((t) => ({ t, missing: cat ? known(t) : [] })).sort((a, b) => Number(a.missing.length > 0) - Number(b.missing.length > 0));
  return (
    <div className="fl-grid fl-grid--templates">
      {list.slice(0, limit).map(({ t, missing }) => (
        <button key={t.id} type="button" className="fl-tpl" disabled={missing.length > 0} onClick={() => navigate(`${BASE}/new?template=${t.id}`)}>
          <Chain types={typesOf(t)} cat={cat} />
          <strong>{t.title}</strong>
          <span>{t.description}</span>
          {missing.length > 0 && <Badge>Needs {appOf(moduleOf(missing[0].type)).name}</Badge>}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------- runs */

const STATUS_FILTERS = [
  { value: "", label: "All" },
  { value: "error", label: "Failed" },
  { value: "waiting", label: "Waiting" },
  { value: "skipped", label: "Skipped" },
];

function RunsPage() {
  const { search, navigate } = useRouter();
  const params = new URLSearchParams(search);
  const flowId = params.get("flow") ?? undefined;
  const status = params.get("status") ?? "";
  const runs = useRuns({ flow: flowId, status: status || undefined });
  const flows = useFlows().data ?? [];
  const flow = flows.find((f) => f.id === flowId);
  const setParam = (k: string, v: string) => {
    const p = new URLSearchParams(search);
    if (v) p.set(k, v);
    else p.delete(k);
    navigate(`${BASE}/runs${p.toString() ? `?${p}` : ""}`, { replace: true });
  };
  return (
    <PageFrame crumbs={["Flows", "Run history"]}>
      <div className="fl-page">
        <div className="fl-pagehead">
          <h1>{flow ? flow.name : "Run history"}</h1>
          <span className="fl-muted">{flow ? "Run history" : "Every flow, newest first. Kept for 30 days."}</span>
        </div>
        <div className="fl-filters">
          <Segmented size="sm" value={status} options={STATUS_FILTERS} onChange={(v) => setParam("status", v)} fold="always" aria-label="Status" />
          {flow && (
            <Button size="sm" variant="ghost" icon="x" onClick={() => setParam("flow", "")}>
              All flows
            </Button>
          )}
        </div>
        <RunList runs={runs.data} loading={runs.isPending} empty={status ? "No runs like that." : "No runs yet. Runs show up here as your flows work."} />
      </div>
    </PageFrame>
  );
}

export function RunList({ runs, loading, empty, compact }: { runs: Run[] | undefined; loading?: boolean; empty: string; compact?: boolean }) {
  const { navigate } = useRouter();
  const { data: cat } = useLiveCatalog();
  if (loading && !runs) return <div className="fl-runs">{Array.from({ length: compact ? 3 : 6 }, (_, i) => <div key={i} className="fl-run fl-run--skeleton" />)}</div>;
  if (!runs?.length) return <p className="fl-muted fl-empty">{empty}</p>;
  return (
    <ul className={`fl-runs${compact ? " fl-runs--compact" : ""}`}>
      {runs.map((r) => {
        const t = stepMeta({ id: "", kind: "trigger", type: r.trigger, params: {}, x: 0, y: 0 }, cat);
        return (
          <li key={r.id}>
            <button type="button" className="fl-run" onClick={() => navigate(`${BASE}/runs/${r.id}`)}>
              <span className={`fl-dot fl-dot--${r.status}`} aria-hidden />
              <span className="fl-run__main">
                <strong>{r.flowName}</strong>
                <span>{r.error ?? `${t.label}${r.status === "waiting" ? " · waiting" : ""}`}</span>
              </span>
              {!compact && <span className="fl-run__dur">{duration(r.durationMs)}</span>}
              <span className="fl-run__when" title={new Date(r.startedAt).toLocaleString(dateLocale(), { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: uses12Hour() })}>
                {ago(r.startedAt)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function RunPage({ id }: { id: string }) {
  const q = useRun(id);
  const { navigate } = useRouter();
  const { data: cat } = useLiveCatalog();
  const r = q.data;
  if (q.isError) return <PageFrame crumbs={[{ label: "Run history", to: `${BASE}/runs` }, "Run"]} title="Run not found" subtitle="Runs are kept for 30 days." />;
  if (!r) return <PageFrame crumbs={[{ label: "Run history", to: `${BASE}/runs` }, "…"]} />;
  return (
    <PageFrame
      crumbs={["Flows", { label: "Run history", to: `${BASE}/runs` }, r.flowName]}
      actions={
        <Button size="sm" variant="ghost" icon="pencil" onClick={() => navigate(`${BASE}/f/${r.flowId}`)}>
          Open flow
        </Button>
      }
    >
      <div className="fl-page fl-page--narrow">
        <div className="fl-pagehead">
          <h1>{r.flowName}</h1>
          <span className="fl-runhead">
            <Badge tone={STATUS_TONE[r.status]} dot>
              {STATUS_TEXT[r.status]}
            </Badge>
            <span className="fl-muted">
              {new Date(r.startedAt).toLocaleString(dateLocale(), { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: uses12Hour() })} · {duration(r.durationMs)}
            </span>
          </span>
        </div>
        {r.error && (
          <div className="fl-banner" role="alert">
            <Icon name="flag" size={14} />
            <span>{r.error}</span>
          </div>
        )}
        <ol className="fl-steps">
          {r.steps.map((s, i) => {
            const n = { id: s.node, kind: s.kind, type: s.type, params: {}, x: 0, y: 0 };
            const m = stepMeta(n, cat);
            return (
              <li key={i} className={`fl-step is-${s.status}`}>
                <span className={`fl-tile fl-tile--${s.kind}`}>
                  <Icon name={m.icon} size={14} />
                </span>
                <div className="fl-step__body">
                  <div className="fl-step__head">
                    <strong>{m.label}</strong>
                    <span className="fl-muted">
                      {m.role} · {m.app}
                    </span>
                    <ResultBadge step={s} />
                    <span className="fl-step__ms">{duration(s.ms)}</span>
                  </div>
                  {s.error && <p className="fl-card__error">{s.error}</p>}
                  {s.input !== undefined && <Detail label="Input" value={s.input} />}
                  {s.output !== undefined && <Detail label={s.kind === "trigger" ? "Values" : "Output"} value={s.output} />}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </PageFrame>
  );
}

function Detail({ label, value }: { label: string; value: unknown }): ReactNode {
  if (value && typeof value === "object" && !Object.keys(value).length) return null;
  return (
    <div className="fl-detail">
      <span className="fl-field__label">{label}</span>
      <KeyValues value={value} />
    </div>
  );
}

/* ---------------------------------------------------------- notifications */

function NotificationsPage() {
  const q = useNotifications();
  const act = useFlowActions();
  const { navigate } = useRouter();
  const items = q.data?.items ?? [];
  return (
    <PageFrame
      crumbs={["Flows", "Notifications"]}
      actions={
        q.data?.unread ? (
          <Button size="sm" variant="ghost" icon="check" onClick={() => void act.markRead()}>
            Mark all read
          </Button>
        ) : undefined
      }
    >
      <div className="fl-page fl-page--narrow">
        <div className="fl-pagehead">
          <h1>Notifications</h1>
          <span className="fl-muted">From flows with a “Send a notification” step.</span>
        </div>
        {q.isPending ? (
          <div className="fl-runs">{Array.from({ length: 3 }, (_, i) => <div key={i} className="fl-run fl-run--skeleton" />)}</div>
        ) : !items.length ? (
          <p className="fl-muted fl-empty">Nothing yet.</p>
        ) : (
          <ul className="fl-notes">
            {items.map((n) => (
              <li key={n.id} className={`fl-note${n.read ? "" : " is-unread"}`}>
                <span className="fl-note__dot" aria-hidden />
                <div className="fl-note__body">
                  <strong>{n.title}</strong>
                  {n.body && <p>{n.body}</p>}
                  <span className="fl-muted">
                    {ago(n.createdAt)}
                    {n.runId && (
                      <>
                        {" · "}
                        <button type="button" className="fl-link" onClick={() => navigate(`${BASE}/runs/${n.runId}`)}>
                          View run
                        </button>
                      </>
                    )}
                  </span>
                </div>
                {!n.read && <Button size="sm" variant="ghost" icon="check" aria-label="Mark read" onClick={() => void act.markRead([n.id])} />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </PageFrame>
  );
}
