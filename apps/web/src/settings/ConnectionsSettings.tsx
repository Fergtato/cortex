import { useDeferredValue } from "react";
import { PageFrame, useAiStatus, useConnections, useRouter, useSettings, type ConnectionDef, type ConnectionStatus } from "@cortex/core";
import { Badge, EmptyState, Icon } from "@cortex/ui";
import { MODULES } from "../modules";
import { CATEGORIES, COMING_SOON, type ComingSoon } from "./connections/catalogue";
import { WebApiConnection } from "./connections/WebApi";

/*
 * Settings → Connections: everything outside Cortex that Cortex talks to,
 * as one library. Live entries come from the shell (Web API, AI) and from
 * modules (`CortexModule.connections`); the rest of the catalogue is marked
 * Coming soon. Each live entry has its own page at /settings/connections/<id>.
 * Search and the category are kept in the address.
 */

const BASE = "/settings/connections";

const SHELL: ConnectionDef[] = [
  {
    id: "web-api",
    name: "Web API",
    category: "developer",
    icon: "code",
    description: "Any HTTP API, for API widgets on your dashboards. Presets for Docker and Homey.",
    keywords: ["http", "rest", "json", "proxy", "docker", "homey", "custom"],
    Component: WebApiConnection,
    useStatus: (): ConnectionStatus | undefined => {
      const { connections, loading } = useConnections();
      if (loading) return undefined;
      return { connected: connections.length > 0, detail: connections.length ? `${connections.length} API${connections.length === 1 ? "" : "s"}` : undefined };
    },
  },
  {
    id: "ai",
    name: "AI providers",
    category: "ai",
    icon: "sparkle",
    description: "Claude, OpenAI, Gemini, OpenRouter or a local model, for AI features across Cortex.",
    keywords: ["anthropic", "claude", "openai", "gpt", "gemini", "ollama", "lm studio", "llm"],
    to: "/settings/ai",
    useStatus: (): ConnectionStatus | undefined => {
      const d = useAiStatus().data;
      return d && { connected: d.available, detail: d.connection ? `${d.connection.name}${d.connection.shared ? ", shared" : ""}` : undefined };
    },
  },
];

type Live = ConnectionDef & { moduleId?: string };
/** Fixed for the life of the app, so calling each `useStatus` in this order is a stable hook order. */
const LIVE: Live[] = [...SHELL, ...MODULES.flatMap((m) => (m.connections ?? []).map((c) => ({ ...c, moduleId: m.id })))];

type Entry = { live: Live; status: ConnectionStatus | undefined } | { soon: ComingSoon };
const nameOf = (e: Entry) => ("live" in e ? e.live.name : e.soon.name);
const catOf = (e: Entry) => ("live" in e ? e.live.category : e.soon.category);

function matches(e: Entry, q: string): boolean {
  if (!q) return true;
  const d = "live" in e ? e.live : e.soon;
  const cat = CATEGORIES.find((c) => c.id === d.category)?.label ?? "";
  return [d.name, d.description, cat, ...(d.keywords ?? [])].some((t) => t.toLowerCase().includes(q));
}

function StatusMark({ status, soon }: { status?: ConnectionStatus; soon?: boolean }) {
  if (soon) return <span className="cn-soon">Coming soon</span>;
  if (!status) return <span className="cn-wait" aria-label="Checking" />;
  if (status.problem)
    return (
      <Badge tone="negative" dot>
        Needs a look
      </Badge>
    );
  if (status.connected)
    return (
      <Badge tone="positive" dot>
        Connected
      </Badge>
    );
  return (
    <span className="cn-setup">
      Set up <Icon name="chevron-right" size={12} />
    </span>
  );
}

function Row({ entry, onOpen }: { entry: Entry; onOpen: (d: Live) => void }) {
  if ("soon" in entry) {
    const s = entry.soon;
    return (
      <li className="cn-row is-soon" aria-label={`${s.name}, coming soon`}>
        <span className="cn-row__tile">
          <Icon name={s.icon} size={16} />
        </span>
        <span className="cn-row__text">
          <span className="cn-row__name">{s.name}</span>
          <span className="cn-row__desc">{s.description}</span>
        </span>
        <StatusMark soon />
      </li>
    );
  }
  const { live: d, status } = entry;
  return (
    <li>
      <button type="button" className={`cn-row${status?.connected ? " is-on" : ""}`} onClick={() => onOpen(d)}>
        <span className="cn-row__tile">
          <Icon name={d.icon} size={16} />
        </span>
        <span className="cn-row__text">
          <span className="cn-row__name">
            {d.name}
            {status?.detail && <span className={`cn-row__detail${status.problem ? " is-bad" : ""}`}>{status.detail}</span>}
          </span>
          <span className="cn-row__desc">{d.description}</span>
        </span>
        <StatusMark status={status} />
      </button>
    </li>
  );
}

function useEntries(): { live: { live: Live; status: ConnectionStatus | undefined }[]; all: Entry[] } {
  const { settings } = useSettings();
  // One hook call per entry, in LIVE's fixed order (see LIVE).
  const statuses = LIVE.map((d) => d.useStatus?.());
  const live = LIVE.map((d, i) => ({ live: d, status: statuses[i] })).filter(({ live: d }) => !d.moduleId || !settings.disabledModules.includes(d.moduleId));
  return { live, all: [...live, ...COMING_SOON.map((soon) => ({ soon }))] };
}

function Library() {
  const { search, navigate } = useRouter();
  const params = new URLSearchParams(search);
  const category = params.get("category") ?? "";
  const qRaw = params.get("q") ?? "";
  const q = useDeferredValue(qRaw.trim().toLowerCase());
  const { live, all } = useEntries();
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(search);
    if (value) next.set(key, value);
    else next.delete(key);
    const s = next.toString();
    navigate(`${BASE}${s ? `?${s}` : ""}`, { replace: true });
  };
  const open = (d: Live) => navigate(d.to ?? `${BASE}/${d.id}`);

  const connected = live.filter((e) => e.status?.connected);
  const shown = all.filter((e) => matches(e, q) && (category === "connected" ? "live" in e && !!e.status?.connected : !category || catOf(e) === category));
  const groups = CATEGORIES.map((c) => ({
    ...c,
    entries: shown
      .filter((e) => catOf(e) === c.id)
      // Live first (connected before not), then coming soon; by name within each.
      .sort((a, b) => rank(a) - rank(b) || nameOf(a).localeCompare(nameOf(b))),
  })).filter((g) => g.entries.length);
  const counts = new Map(CATEGORIES.map((c) => [c.id, all.filter((e) => catOf(e) === c.id).length]));

  return (
    <PageFrame crumbs={["Settings", "Connections"]} title="Connections" subtitle="The services Cortex talks to. Keys stay on the server, encrypted, and are never sent back to a browser.">
      <div className="cn">
        <div className="cn-bar">
          <label className="cn-search">
            <Icon name="search" size={14} />
            <input type="search" placeholder="Search connections" aria-label="Search connections" value={qRaw} onChange={(e) => setParam("q", e.target.value)} />
          </label>
          <div className="cn-cats" role="group" aria-label="Category">
            <button type="button" className="cn-cat" aria-pressed={!category} onClick={() => setParam("category", "")}>
              All
            </button>
            <button type="button" className="cn-cat" aria-pressed={category === "connected"} onClick={() => setParam("category", category === "connected" ? "" : "connected")}>
              Connected <span className="cn-cat__n">{connected.length}</span>
            </button>
            {CATEGORIES.filter((c) => counts.get(c.id)).map((c) => (
              <button key={c.id} type="button" className="cn-cat" aria-pressed={category === c.id} onClick={() => setParam("category", category === c.id ? "" : c.id)}>
                {c.label}
              </button>
            ))}
          </div>
        </div>

        {!category && !q && connected.length > 0 && (
          <section className="cn-group cn-group--on" aria-label="Connected">
            <h2 className="cx-label cn-group__head">
              Connected <span className="cn-group__n">{connected.length}</span>
            </h2>
            <ul className="cn-list">
              {connected.map((e) => (
                <Row key={e.live.id} entry={e} onOpen={open} />
              ))}
            </ul>
          </section>
        )}

        {groups.map((g) => {
          const soon = g.entries.filter((e) => "soon" in e).length;
          return (
            <section key={g.id} className="cn-group" aria-label={g.label}>
              <h2 className="cx-label cn-group__head">
                {g.label}
                <span className="cn-group__n">{soon === g.entries.length ? `${soon} coming soon` : soon ? `${g.entries.length - soon} available, ${soon} coming soon` : `${g.entries.length}`}</span>
              </h2>
              <ul className="cn-list">
                {g.entries.map((e) => (
                  <Row key={"live" in e ? e.live.id : e.soon.id} entry={e} onOpen={open} />
                ))}
              </ul>
            </section>
          );
        })}

        {!groups.length && (
          <EmptyState icon="search" title="Nothing matches" compact>
            {category === "connected" && !q ? "Nothing is connected yet. Choose All to see what you can set up." : "Try another word, or clear the search."}
          </EmptyState>
        )}
      </div>
    </PageFrame>
  );
}

const rank = (e: Entry) => ("soon" in e ? 2 : e.status?.connected ? 0 : 1);

function Detail({ def }: { def: Live }) {
  const status = def.useStatus?.();
  const Body = def.Component;
  return (
    <PageFrame
      crumbs={["Settings", { label: "Connections", to: BASE }, def.name]}
      title={def.name}
      subtitle={def.description}
      actions={status?.connected ? <StatusMark status={status} /> : undefined}
    >
      {Body ? <Body /> : null}
    </PageFrame>
  );
}

/** `/settings/connections` (the library) and `/settings/connections/<id>` (one connection's page). */
export function ConnectionsSettings({ subpath }: { subpath: string }) {
  const id = subpath.replace(/^\/connections\/?/, "");
  const def = id ? LIVE.find((d) => d.id === id && d.Component) : undefined;
  return def ? <Detail key={def.id} def={def} /> : <Library />;
}
