import { useState } from "react";
import { api, PageFrame, useRouter } from "@cortex/core";
import { Badge, Button, EmptyState, Grid, Panel, Skeleton } from "hexium";
import { ago, allZones, scopeSummary, statusOf, useRefreshTokens, useTokens, type TokensState } from "./data";
import { CopyField, NewToken } from "./NewToken";
import { TokenPage } from "./TokenPage";
import "./api.css";

/*
 * Settings → API: tokens for agents and other apps (REST, MCP, OpenAPI), each
 * with its own permissions, limits and activity. A lazy chunk.
 */

export function ApiSettings({ subpath }: { subpath: string }) {
  const id = subpath.startsWith("/api/") ? subpath.slice(5) : "";
  const q = useTokens();
  if (id) return <TokenPage id={id} state={q.data} loading={q.isPending} />;
  return <TokenList state={q.data} loading={q.isPending} error={q.error} />;
}

function TokenList({ state, loading, error }: { state?: TokensState; loading: boolean; error: unknown }) {
  const { navigate } = useRouter();
  const [creating, setCreating] = useState(false);
  const names = new Map((state?.apps ?? []).map((a) => [a.id, a.name]));
  const tokens = state?.tokens ?? [];
  const base = (state?.publicUrl ?? window.location.origin).replace(/\/$/, "");
  const open = (id: string) => navigate(`/settings/api/${id}`);

  return (
    <PageFrame
      crumbs={["Settings", "API"]}
      title="API"
      subtitle="Let agents and other apps read and change your Cortex data with a token."
      actions={
        state && (
          <Button size="sm" variant="primary" icon="plus" onClick={() => setCreating(true)}>
            New token
          </Button>
        )
      }
    >
      <Grid>
        <Panel span={12} label="Tokens" meta={loading ? "Loading…" : `${tokens.length}`} flush={tokens.length > 0}>
          {loading ? (
            <div className="settings-stack" aria-busy>
              <Skeleton width="60%" />
              <Skeleton width="40%" />
            </div>
          ) : error ? (
            <p className="settings-error">{error instanceof Error && error.message ? error.message : "Couldn't load tokens."}</p>
          ) : tokens.length === 0 ? (
            <EmptyState icon="code" title="No tokens yet" compact actions={<Button variant="primary" icon="plus" onClick={() => setCreating(true)}>New token</Button>}>
              Make one for each agent or app, so you can see and stop each one on its own.
            </EmptyState>
          ) : (
            <table className="api-table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Permissions</th>
                  <th scope="col">Last used</th>
                  <th scope="col" className="api-num">
                    Today
                  </th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {tokens.map((t) => {
                  const s = statusOf(t);
                  return (
                    <tr key={t.id} onClick={() => open(t.id)}>
                      <td>
                        <a
                          href={`/settings/api/${t.id}`}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            open(t.id);
                          }}
                        >
                          {t.name}
                        </a>
                        <span className="api-hint">cortex_{t.hint}…</span>
                      </td>
                      <td className="api-dim">{scopeSummary(t, names)}</td>
                      <td className="api-dim">{ago(t.lastUsedAt)}</td>
                      <td className="api-num">{t.today}</td>
                      <td>
                        <Badge tone={s.tone} dot>
                          {s.label}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Panel>

        {state && (
          <Panel span={12} label="Connect an agent">
            <div className="api-connect">
              <section>
                <h3 className="api-h">MCP (Muse, Claude and other agents)</h3>
                <CopyField text={`${base}/api/mcp`} label="MCP address" />
                <p className="settings-muted">In Muse, enter the token in the secure credential prompt, never in chat.</p>
                <p className="settings-muted">To keep a page, list, project or event away from every token, choose Hide from AI in its own menu.</p>
              </section>
              <section>
                <h3 className="api-h">OpenClaw</h3>
                <CopyField
                  multiline
                  label="OpenClaw server entry"
                  text={JSON.stringify({ url: `${base}/api/mcp`, transport: "streamable-http", headers: { Authorization: "Bearer <token>" } }, null, 2)}
                />
              </section>
              <section>
                <h3 className="api-h">REST</h3>
                <CopyField text={`curl -H "Authorization: Bearer <token>" ${base}/api/v1/`} label="curl command" />
                <p className="settings-muted">
                  The full description is at <code>{base}/api/v1/openapi.json</code>.
                </p>
              </section>
            </div>
          </Panel>
        )}

        {state && <ZonePanel state={state} />}
      </Grid>
      {creating && state && <NewToken state={state} onClose={() => setCreating(false)} onOpen={(id) => (setCreating(false), open(id))} />}
    </PageFrame>
  );
}

function ZonePanel({ state }: { state: TokensState }) {
  const refresh = useRefreshTokens();
  const [error, setError] = useState("");
  const zones = allZones();
  if (!zones.includes(state.zone)) zones.unshift(state.zone);
  return (
    <Panel span={12} label="Time zone">
      <div className="settings-stack">
        <label className="api-field">
          <span className="api-label">Today for API calls</span>
          <select
            className="cx-select"
            value={state.zone}
            onChange={async (e) => {
              setError("");
              try {
                await api("/tokens/zone", { method: "PUT", json: { zone: e.target.value } });
                void refresh();
              } catch (err) {
                setError(err instanceof Error && err.message ? err.message : "Couldn't save the time zone.");
              }
            }}
          >
            {zones.map((z) => (
              <option key={z} value={z}>
                {z.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </label>
        <p className="settings-muted">Agents' "today", "overdue" and due dates follow this zone.</p>
        {error && <p className="settings-error">{error}</p>}
      </div>
    </Panel>
  );
}
