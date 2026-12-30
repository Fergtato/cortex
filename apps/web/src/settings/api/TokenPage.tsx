import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, formatClock, PageFrame, useDialog, useRouter } from "@cortex/core";
import { Badge, BarChart, Button, dateLocale, Grid, Input, Panel, Skeleton, Stat, Toggle } from "hexium";
import { ago, EXPIRIES, patchToken, RATES, statusOf, useRefreshTokens, useUsage, type ActivityRow, type Scopes, type TokensState } from "./data";
import { ScopeGrid } from "./NewToken";

/* One token: its settings (saved as they change), requests per day and activity. */

const fmtDate = (iso: string, opts: Intl.DateTimeFormatOptions = { day: "numeric", month: "short", year: "numeric" }) => new Date(iso).toLocaleDateString(dateLocale(), opts);
const clockOf = (iso: string) => {
  const d = new Date(iso);
  return formatClock(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`);
};

export function TokenPage({ id, state, loading }: { id: string; state?: TokensState; loading: boolean }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const refresh = useRefreshTokens();
  const t = state?.tokens.find((x) => x.id === id);
  const [name, setName] = useState(t?.name ?? "");
  const [error, setError] = useState("");
  useEffect(() => setName(t?.name ?? ""), [t?.name]);

  const crumbs = [{ label: "API", to: "/settings/api" }, t?.name ?? "Token"];
  if (loading) return <PageFrame crumbs={["Settings", ...crumbs]} title="Token" />;
  if (!t || !state)
    return (
      <PageFrame crumbs={["Settings", ...crumbs]} title="Token not found">
        <p className="settings-muted">It may have been revoked.</p>
      </PageFrame>
    );

  const save = async (json: Record<string, unknown>) => {
    setError("");
    try {
      await patchToken(t.id, json);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't save.");
    }
    void refresh();
  };
  const s = statusOf(t);

  return (
    <PageFrame
      crumbs={["Settings", ...crumbs]}
      title={t.name}
      subtitle={t.clientName || t.lastIp ? [t.clientName && `Seen as ${t.clientName}`, t.lastIp && `last from ${t.lastIp}`].filter(Boolean).join(" · ") : "Not used yet."}
      actions={
        <span className="settings-row">
          <Button size="sm" variant="ghost" onClick={() => save({ disabled: !t.disabled })}>
            {t.disabled ? "Turn on" : "Turn off"}
          </Button>
          <Button
            size="sm"
            variant="danger"
            icon="trash"
            onClick={async () => {
              if (!(await dialog.confirm(`Revoke ${t.name}? Anything using it stops working.`, { confirmLabel: "Revoke", danger: true }))) return;
              try {
                await api(`/tokens/${t.id}`, { method: "DELETE" });
                await refresh();
                navigate("/settings/api", { replace: true });
              } catch (e) {
                setError(e instanceof Error && e.message ? e.message : "Couldn't revoke the token.");
              }
            }}
          >
            Revoke
          </Button>
        </span>
      }
    >
      <Grid>
        <Panel span={3} label="Status">
          <Badge tone={s.tone} dot>
            {s.label}
          </Badge>
        </Panel>
        <Panel span={3}>
          <Stat label="Today" value={t.today} />
        </Panel>
        <Panel span={3}>
          <Stat label="All requests" value={t.requestCount} />
        </Panel>
        <Panel span={3} label="Last used">
          <span className="api-big">{ago(t.lastUsedAt)}</span>
        </Panel>

        <UsagePanel id={t.id} />

        <Panel span={12} label="Settings">
          <div className="settings-stack">
            <Input
              label="Name"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => name.trim() && name.trim() !== t.name && save({ name: name.trim() })}
              onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()}
            />
            <p className="settings-muted">
              Made {fmtDate(t.createdAt)} · cortex_{t.hint}… · {t.expiresAt ? `${t.expired ? "expired" : "expires"} ${fmtDate(t.expiresAt)}` : "never expires"}
            </p>
            <ScopeGrid apps={state.apps} scopes={t.scopes} onChange={(sc: Scopes) => Object.keys(sc).length && save({ scopes: sc })} />
            {Object.keys(t.scopes).length > 0 && <p className="settings-muted">A token needs at least one app. Turn it off or revoke it to stop it.</p>}
            <Toggle checked={t.allowDelete} onChange={(v) => save({ allowDelete: v })} label="Allow deleting" />
            <p className="settings-muted">Deleted things go to Trash.</p>
            <div className="api-limits">
              <label className="api-field">
                <span className="api-label">Expiry</span>
                <select
                  className="cx-select"
                  value=""
                  onChange={(e) => {
                    const x = EXPIRIES.find((o) => o.value === e.target.value);
                    if (x) void save({ expiresInDays: x.days });
                  }}
                >
                  <option value="">{t.expiresAt ? `Keep (${fmtDate(t.expiresAt)})` : "Keep (never)"}</option>
                  {EXPIRIES.map((x) => (
                    <option key={x.value} value={x.value}>
                      {x.days ? `${x.label} from today` : "Never"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="api-field">
                <span className="api-label">Requests per minute</span>
                <select className="cx-select" value={t.ratePerMin} onChange={(e) => save({ ratePerMin: Number(e.target.value) })}>
                  {RATES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {error && <p className="settings-error">{error}</p>}
          </div>
        </Panel>

        <ActivityPanel id={t.id} />
      </Grid>
    </PageFrame>
  );
}

function UsagePanel({ id }: { id: string }) {
  const q = useUsage(id);
  const days = q.data?.days ?? [];
  const total = days.reduce((n, d) => n + d.count, 0);
  const dayLabel = (d: string) => fmtDate(`${d}T12:00:00`, { day: "numeric", month: "short" });
  return (
    <Panel span={12} label="Requests per day" meta={q.data ? `${total} in 30 days` : undefined}>
      {!q.data ? (
        <Skeleton height={200} />
      ) : (
        <>
          <BarChart
            label="Requests per day, last 30 days"
            bars={days.map((d, i) => ({ key: d.day, label: String(Number(d.day.slice(8))), value: d.count, highlight: i === days.length - 1 }))}
            format={(v) => `${v} request${v === 1 ? "" : "s"}`}
            formatTick={(v) => String(v)}
          />
          <table className="cx-sr">
            <caption>Requests per day</caption>
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col">Requests</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day}>
                  <td>{dayLabel(d.day)}</td>
                  <td>{d.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Panel>
  );
}

const FILTERS = [
  { value: "all", label: "All" },
  { value: "errors", label: "Errors" },
  { value: "refused", label: "Refused" },
] as const;

function ActivityPanel({ id }: { id: string }) {
  const [filter, setFilter] = useState<"all" | "errors" | "refused">("all");
  const [pages, setPages] = useState(1);
  useEffect(() => setPages(1), [filter, id]);
  const q = useQuery({
    queryKey: ["api-tokens", id, "activity", filter, pages],
    queryFn: async () => {
      const items: ActivityRow[] = [];
      let offset: number | null = 0;
      for (let i = 0; i < pages && offset !== null; i++) {
        const r: { items: ActivityRow[]; nextOffset: number | null } = await api(`/tokens/${id}/activity?filter=${filter}&offset=${offset}`);
        items.push(...r.items);
        offset = r.nextOffset;
      }
      return { items, more: offset !== null };
    },
    placeholderData: (prev) => prev,
    refetchOnMount: "always",
    refetchInterval: 30_000,
  });
  const items = q.data?.items ?? [];
  return (
    <Panel
      span={12}
      label="Activity"
      meta="Kept 30 days"
      flush={items.length > 0}
      action={
        <select className="cx-select api-filter" aria-label="Show" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          {FILTERS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>
      }
    >
      {q.isPending ? (
        <Skeleton height={120} />
      ) : items.length === 0 ? (
        <p className="settings-muted">{filter === "all" ? "No requests yet." : "None in the last 30 days."}</p>
      ) : (
        <>
          <table className="api-table api-table--log">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Operation</th>
                <th scope="col">What happened</th>
                <th scope="col">Result</th>
                <th scope="col" className="api-num">
                  ms
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id}>
                  <td className="api-dim api-log__time">
                    {fmtDate(r.at, { day: "numeric", month: "short" })} {clockOf(r.at)}
                  </td>
                  <td>
                    <code>{r.op}</code>
                    <span className="api-hint">{r.via === "mcp" ? "MCP" : "REST"}</span>
                  </td>
                  <td className="api-log__what">{r.summary}</td>
                  <td className="api-log__result">
                    <Badge tone={r.status < 400 ? "positive" : r.status === 429 || r.code === "forbidden" ? "neutral" : "negative"}>{r.status < 400 ? "OK" : `${r.status} ${r.code}`}</Badge>
                  </td>
                  <td className="api-num">
                    {r.ms}
                    <span className="api-log__unit"> ms</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {q.data?.more && (
            <div className="api-more">
              <Button size="sm" variant="ghost" disabled={q.isFetching} onClick={() => setPages((p) => p + 1)}>
                Load more
              </Button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
