import { useQuery } from "@tanstack/react-query";
import { api, boolConf, ConnectionSelect, getPath, numConf, SettingNumber, SettingRow, SettingText, SettingToggle, strConf, useApiPoll, useFitCount, useWidgetTitle, WidgetEmpty, WidgetHeader, WidgetSkeleton, type WidgetProps } from "@cortex/core";
import { dateLocale } from "@cortex/ui";

/* ================================================================== RSS */

interface Feed {
  title: string;
  items: { title: string; link: string; date: string | null }[];
}

function ago(iso: string | null): string {
  if (!iso) return "";
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m`;
  if (m < 48 * 60) return `${Math.round(m / 60)}h`;
  if (m < 60 * 24 * 30) return `${Math.round(m / 1440)}d`;
  return new Date(iso).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" });
}

/** Headlines from an RSS or Atom feed, fetched by the server; as many as fit. */
export function RssWidget({ widget }: WidgetProps) {
  const url = strConf(widget.config, "url").trim();
  const dates = boolConf(widget.config, "dates", true);
  const q = useQuery({
    queryKey: ["home", "feed", url],
    queryFn: () => api<Feed>(`/home/feed?url=${encodeURIComponent(url)}`),
    enabled: !!url,
    staleTime: 10 * 60_000,
    refetchInterval: 20 * 60_000,
  });
  const title = q.data?.title || "Feed";
  const shown = useWidgetTitle(title);
  const fit = useFitCount(34, shown === null ? 12 : 44, { fallback: 6 });
  if (!url) return <WidgetEmpty icon="list" title="No feed yet" hint="Paste an RSS or Atom address in the widget's settings." />;
  if (q.isPending) return <WidgetSkeleton rows={4} />;
  if (q.isError) return <WidgetEmpty icon="bolt" title="Feed unavailable" hint={(q.error as Error).message} />;
  const items = q.data.items;
  return (
    <div className="hw-list">
      <WidgetHeader title={title} meta={items.length ? `${items.length}` : undefined} />
      {!items.length ? (
        <WidgetEmpty title="Nothing in this feed" />
      ) : (
        <div className="wg-rows">
          {items.slice(0, fit).map((it, i) => (
            <a key={i} className="wg-row hw-feed__row" href={it.link || undefined} target="_blank" rel="noopener noreferrer">
              <span className="wg-row__main">{it.title}</span>
              {dates && it.date && <span className="wg-row__sub">{ago(it.date)}</span>}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function RssConfig({ widget, dash }: WidgetProps) {
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  return (
    <>
      <SettingText label="Feed address" value={strConf(widget.config, "url")} placeholder="https://example.com/feed.xml" commitOnBlur hint="Most blogs and news sites have one. Press Enter to load it." onChange={(url) => set({ url: url.trim() })} />
      <SettingToggle label="Show how long ago" checked={boolConf(widget.config, "dates", true)} onChange={(dates) => set({ dates })} />
    </>
  );
}

/* ============================================================ API metric */

const refreshOf = (c: Record<string, unknown>, d: number) => numConf(c, "refreshSec", d, 5, 86400);

function display(v: unknown): string {
  if (v === undefined || v === null) return "—";
  if (typeof v === "number") return Number.isInteger(v) ? v.toLocaleString() : (Math.round(v * 100) / 100).toLocaleString();
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "object") return "{…}";
  return String(v);
}

/**
 * One figure from a connected API: GET a path through the proxy on an
 * interval and pull a value out of the JSON with a dot path.
 */
export function ApiMetricWidget({ widget }: WidgetProps) {
  const c = widget.config;
  const connectionId = strConf(c, "connectionId");
  const path = strConf(c, "path");
  const { data, error, loading } = useApiPoll(connectionId, path, refreshOf(c, 60));
  const label = useWidgetTitle(strConf(c, "label") || path || "API metric");
  if (!connectionId || !path) return <WidgetEmpty icon="bolt" title="Not connected" hint="Choose a connection and a path in the widget's settings." />;
  const value = error ? "—" : loading && data === null ? "…" : display(getPath(data, strConf(c, "valuePath")));
  return (
    <div className="hw-stat" title={error ?? undefined}>
      {label && <span className="hw-stat__label">{label}</span>}
      <span className={`hw-stat__value${error ? " is-error" : ""}`}>
        {value}
        {strConf(c, "suffix") && !error && <small>{strConf(c, "suffix")}</small>}
      </span>
      <span className="hw-stat__foot">{error ? "Offline" : `Every ${refreshOf(c, 60)}s`}</span>
    </div>
  );
}

function ApiFields({ widget, dash, fields, refresh }: WidgetProps & { fields: [string, string, string, string?][]; refresh: number }) {
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  return (
    <>
      <SettingRow label="Connection" hint="Add connections in Settings, Connections.">
        <span className="ws-select ws-select--legacy">
          <ConnectionSelect value={strConf(widget.config, "connectionId")} onChange={(connectionId) => set({ connectionId })} />
        </span>
      </SettingRow>
      {fields.map(([key, label, placeholder, hint]) => (
        <SettingText key={key} label={label} hint={hint} value={strConf(widget.config, key)} placeholder={placeholder} onChange={(v) => set({ [key]: v })} />
      ))}
      <SettingNumber label="Refresh every" suffix="s" value={refreshOf(widget.config, refresh)} min={5} max={86400} step={5} onChange={(refreshSec) => set({ refreshSec })} />
    </>
  );
}

export const ApiMetricConfig = (p: WidgetProps) => (
  <ApiFields
    {...p}
    refresh={60}
    fields={[
      ["path", "Path", "sensors/steps/today"],
      ["valuePath", "Value", "data.total", "A dot path into the JSON. Empty uses the whole reply."],
      ["label", "Label", "Steps today"],
      ["suffix", "Unit", "kWh"],
    ]}
  />
);

/* ============================================================= API panel */

/**
 * A live status list over a connected API: one row per item with a label,
 * a status and a health dot (the Docker case: `containers/json`, label
 * `Names[0]`, status `State`, healthy when `running`).
 */
export function ApiPanelWidget({ widget }: WidgetProps) {
  const c = widget.config;
  const connectionId = strConf(c, "connectionId");
  const path = strConf(c, "path");
  const { data, error, loading } = useApiPoll(connectionId, path, refreshOf(c, 30));
  const fit = useFitCount(32, 44, { fallback: 6 });
  if (!connectionId || !path) return <WidgetEmpty icon="list" title="Not connected" hint="Choose a connection and a path in the widget's settings." />;
  const raw = getPath(data, strConf(c, "itemsPath"));
  const items: unknown[] = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? Object.values(raw) : [];
  const statusPath = strConf(c, "statusPath");
  const okValue = strConf(c, "okValue");
  const rows = items.map((item, i) => {
    const status = statusPath ? getPath(item, statusPath) : undefined;
    const text = status === undefined ? "" : String(status);
    return { name: String(getPath(item, strConf(c, "labelPath")) ?? `Item ${i + 1}`).replace(/^\//, ""), text, health: !statusPath || !okValue ? "none" : text === okValue ? "ok" : "bad" };
  });
  const bad = rows.filter((r) => r.health === "bad").length;
  return (
    <div className="hw-list">
      <WidgetHeader title={strConf(c, "label") || path} meta={error ? "Offline" : loading && data === null ? "…" : okValue ? `${rows.length - bad}/${rows.length} healthy` : rows.length} />
      {error ? (
        <WidgetEmpty icon="bolt" title="Can't reach it" hint={error} />
      ) : !rows.length && !loading ? (
        <WidgetEmpty title="No items" />
      ) : (
        <div className="wg-rows">
          {rows.slice(0, fit).map((r, i) => (
            <div key={i} className="wg-row">
              <span className={`hw-health hw-health--${r.health}`} aria-label={r.health === "ok" ? "Healthy" : r.health === "bad" ? "Unhealthy" : undefined} />
              <span className="wg-row__main">{r.name}</span>
              {r.text && <span className="wg-row__sub">{r.text}</span>}
            </div>
          ))}
          {rows.length > fit && <span className="wg-more">+{rows.length - fit} more</span>}
        </div>
      )}
    </div>
  );
}

export const ApiPanelConfig = (p: WidgetProps) => (
  <ApiFields
    {...p}
    refresh={30}
    fields={[
      ["path", "Path", "containers/json"],
      ["itemsPath", "Items", "data.devices", "A dot path to the list. Empty uses the whole reply."],
      ["labelPath", "Item name", "Names[0]"],
      ["statusPath", "Item status", "State"],
      ["okValue", "Healthy when status is", "running"],
      ["label", "Title", "Containers"],
    ]}
  />
);
