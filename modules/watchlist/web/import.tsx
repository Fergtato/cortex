import { useEffect, useRef, useState } from "react";
import { api, useRouter } from "@cortex/core";
import { Badge, Button, Checkbox, Grid, Input, Meter, Panel } from "@cortex/ui";
import { useQueryClient } from "@tanstack/react-query";
import type { ImportResult, PlexTask, TaskProgress } from "../shared/integrations";
import { BASE } from "./components";
import { ago, errorMessage, useIntegrations } from "./media";
import { Frame } from "./views";
import "./integrations.css";

/*
 * Import watch history from Plex: sign in (or an address and token), pick
 * a server and its libraries, then the server reads Plex in the background
 * while this page shows its progress. The token is sent with each request
 * and never stored.
 */

interface Section {
  id: string;
  title: string;
  type: "movie" | "show";
}

interface PlexConnection {
  uri: string;
  local: boolean;
  relay: boolean;
}

interface PlexServer {
  id: string;
  name: string;
  owned: boolean;
  owner: string | null;
  accessToken: string;
  sameNetwork: boolean;
  connections: PlexConnection[];
}

type Via = "local" | "remote" | "relay" | "manual";

const VIA_LABEL: Record<Via, string> = { local: "On your network", remote: "Direct connection", relay: "Through Plex's relay", manual: "" };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function ImportPage() {
  const { navigate } = useRouter();
  const qc = useQueryClient();
  const integrations = useIntegrations();
  const last = integrations.data?.plex;
  // Manual form (own server)…
  const [manualUrl, setManualUrl] = useState("");
  const [manualToken, setManualToken] = useState("");
  // …or a Plex account: its servers, and the one being read.
  const [account, setAccount] = useState<string | null>(null);
  const [servers, setServers] = useState<PlexServer[] | null>(null);
  const [server, setServer] = useState<PlexServer | null>(null);
  const [waiting, setWaiting] = useState(false);
  // What the import uses: the resolved address and token of the chosen server.
  const [conn, setConn] = useState<{ url: string; token: string; via: Via } | null>(null);
  const [sections, setSections] = useState<Section[] | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [task, setTask] = useState<PlexTask | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Stops polling when the page goes away.
  const alive = useRef(true);
  useEffect(() => {
    // Set on mount too: StrictMode runs mount → cleanup → mount in development.
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const working = connecting || task?.phase === "scanning" || task?.phase === "importing";

  const open = (r: { url: string; sections: Section[]; via: Via }, token: string) => {
    setConn({ url: r.url, token, via: r.via });
    setSections(r.sections);
    setChosen(new Set(r.sections.map((x) => x.id)));
    setTask(null);
  };

  const connectWith = async (fn: () => Promise<{ url: string; sections: Section[]; via: Via }>, token: string) => {
    setConnecting(true);
    setError(null);
    setSections(null);
    setConn(null);
    setTask(null);
    try {
      open(await fn(), token);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setConnecting(false);
    }
  };
  const connectManual = () => {
    setServer(null);
    void connectWith(() => api("/watchlist/import/plex/sections", { method: "POST", json: { url: manualUrl, token: manualToken } }), manualToken.trim());
  };
  const pickServer = (s: PlexServer) => {
    setServer(s);
    void connectWith(() => api("/watchlist/import/plex/sections", { method: "POST", json: { token: s.accessToken, serverId: s.id, connections: s.connections, sameNetwork: s.sameNetwork } }), s.accessToken);
  };

  /** Plex's PIN sign-in: approve on plex.tv in a new tab while we wait for the token. */
  const signIn = async () => {
    setError(null);
    const tab = window.open("about:blank", "_blank");
    try {
      const pin = await api<{ id: number; authUrl: string }>("/watchlist/import/plex/pin", { method: "POST", json: {} });
      if (tab) tab.location.href = pin.authUrl;
      else window.location.assign(pin.authUrl);
      setWaiting(true);
      const started = Date.now();
      let t: string | null = null;
      while (!t && alive.current && Date.now() - started < 5 * 60_000) {
        await sleep(2000);
        t = (await api<{ token: string | null }>(`/watchlist/import/plex/pin/${pin.id}`)).token;
      }
      if (!alive.current) return;
      if (!t) throw new Error("Plex sign-in timed out. Try again.");
      try {
        tab?.close();
      } catch {
        /* the tab may have navigated away */
      }
      setAccount(t);
      const list = await api<PlexServer[]>("/watchlist/import/plex/servers", { method: "POST", json: { token: t } });
      setServers(list);
      // One server, or the one imported from last time: open it straight away.
      const again = list.find((s) => s.id === last?.serverId) ?? (list.length === 1 ? list[0] : null);
      if (again) pickServer(again);
    } catch (e) {
      tab?.close();
      setError(errorMessage(e));
    } finally {
      setWaiting(false);
    }
  };

  /** Polls a task until it settles. */
  const follow = async (start: PlexTask) => {
    let t = start;
    setTask(t);
    while (alive.current && (t.phase === "scanning" || t.phase === "importing")) {
      await sleep(700);
      try {
        t = await api<PlexTask>(`/watchlist/import/plex/task/${t.id}`);
      } catch (e) {
        t = { ...t, phase: "error", error: errorMessage(e), progress: null };
      }
      if (alive.current) setTask(t);
    }
    return t;
  };

  const scan = async () => {
    if (!conn) return;
    setError(null);
    try {
      await follow(await api<PlexTask>("/watchlist/import/plex/scan", { method: "POST", json: { url: conn.url, token: conn.token, sections: [...chosen], serverId: server?.id, serverName: server?.name } }));
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const doImport = async () => {
    if (!task) return;
    setError(null);
    try {
      const t = await follow(await api<PlexTask>(`/watchlist/import/plex/task/${task.id}/import`, { method: "POST", json: {} }));
      if (t.phase === "done") await qc.invalidateQueries({ queryKey: ["watchlist"] });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const shownError = error ?? (task?.phase === "error" ? task.error || "The import stopped. Try again." : null);
  const result = task?.result;
  const done = task?.phase === "done";

  return (
    <Frame
      crumbs={["Watchlist", "Import"]}
      title="Import from Plex"
      subtitle="Brings in the movies and episodes Plex has marked as watched for you, on your own server or a friend's. Anything already in your history is skipped. Your Plex sign-in is used for this import only and never stored."
    >
      <Grid>
        <Panel span={6} label="1 · Plex" meta={last ? `Last import ${ago(last.lastImportAt)}` : undefined}>
          <div className="wl-form">
            {!account ? (
              <>
                <p className="wl-help">Sign in with your Plex account to read any server you can watch on: your own, or one a friend shares with you. You don't need Plex Pass.</p>
                <div>
                  <Button variant="primary" onClick={signIn} disabled={waiting}>
                    {waiting ? "Waiting for Plex…" : "Sign in with Plex"}
                  </Button>
                </div>
                {waiting && <p className="wl-muted wl-small">Approve Cortex in the Plex tab that opened, then come back here.</p>}
              </>
            ) : (
              <>
                <span className="cx-label">Servers</span>
                {servers && !servers.length && <p className="wl-help">This account can't see any servers.</p>}
                <div className="wl-servers">
                  {servers?.map((sv) => (
                    <button key={sv.id} type="button" className={`wl-server${server?.id === sv.id ? " is-on" : ""}`} onClick={() => pickServer(sv)} disabled={working}>
                      <span className="wl-server__name">{sv.name}</span>
                      <span className="wl-muted wl-small">
                        {sv.owned ? "Your server" : `Shared by ${sv.owner ?? "a friend"}`}
                        {server?.id === sv.id && conn?.via && conn.via !== "manual" ? ` · ${VIA_LABEL[conn.via]}` : ""}
                      </span>
                    </button>
                  ))}
                </div>
                {connecting && server && <p className="wl-muted wl-small wl-pulse">Finding the best way to reach {server.name}…</p>}
                <div>
                  <Button size="sm" variant="ghost" disabled={working} onClick={() => (setAccount(null), setServers(null), setServer(null), setSections(null), setConn(null), setTask(null))}>
                    Sign out of Plex
                  </Button>
                </div>
              </>
            )}
            <details className="wl-advanced">
              <summary>Use a server address and token instead</summary>
              <form
                className="wl-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  connectManual();
                }}
              >
                <Input label="Server address" placeholder="http://192.168.1.20:32400" value={manualUrl} onChange={(e) => setManualUrl(e.target.value)} hint="Port 32400 is added if you leave it out." />
                <Input
                  label="Plex token"
                  type="password"
                  autoComplete="off"
                  value={manualToken}
                  onChange={(e) => setManualToken(e.target.value)}
                  hint={
                    <>
                      Used for this import only, never stored. For a friend's server, sign in with Plex instead.{" "}
                      <a href="https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/" target="_blank" rel="noreferrer">
                        Finding your token
                      </a>
                    </>
                  }
                />
                <div>
                  <Button type="submit" variant="secondary" disabled={!manualUrl.trim() || !manualToken.trim() || working}>
                    {connecting && !server ? "Connecting…" : "Connect"}
                  </Button>
                </div>
              </form>
            </details>
          </div>
        </Panel>

        <Panel span={6} label="2 · Libraries" meta={sections ? `${chosen.size} of ${sections.length}` : undefined}>
          {!sections ? (
            <p className="wl-help">{connecting ? "Connecting…" : "Pick a server to choose which movie and TV libraries to read."}</p>
          ) : sections.length === 0 ? (
            <p className="wl-help">That server has no movie or TV libraries you can see.</p>
          ) : (
            <div className="wl-form">
              {sections.map((s) => (
                <Checkbox
                  className="cx-check--select"
                  key={s.id}
                  label={`${s.title} · ${s.type === "movie" ? "Movies" : "TV"}`}
                  checked={chosen.has(s.id)}
                  disabled={working}
                  onChange={(on) => {
                    const n = new Set(chosen);
                    if (on) n.add(s.id);
                    else n.delete(s.id);
                    setChosen(n);
                    if (task?.phase === "ready") setTask(null);
                  }}
                />
              ))}
              <div>
                <Button variant="secondary" onClick={scan} disabled={!chosen.size || working}>
                  {task?.phase === "scanning" ? "Reading Plex…" : "Check what will be imported"}
                </Button>
              </div>
              {conn?.via === "relay" && <p className="wl-muted wl-small">Plex only offers its relay for this server, which is slow. Reading can take a few minutes.</p>}
            </div>
          )}
        </Panel>

        {shownError && (
          <Panel span={12} label="Couldn't import">
            <p className="wl-help wl-error" role="alert">
              {shownError}
            </p>
          </Panel>
        )}

        {task && (task.phase === "scanning" || task.phase === "importing") && (
          <Panel span={12} label={task.phase === "scanning" ? "Reading Plex" : "Importing"}>
            <TaskMeter progress={task.progress} />
          </Panel>
        )}

        {result && (task?.phase === "ready" || done) && (
          <Panel span={12} label={done ? "Imported" : "3 · Ready to import"} meta={done ? <Badge tone="positive">Done</Badge> : undefined}>
            <div className="wl-form">
              <Summary r={result} verb={done ? "added" : "to add"} />
              {result.unmatched.length > 0 && (
                <details className="wl-import-unmatched">
                  <summary>
                    {result.unmatched.length === 1 ? "1 title" : `${result.unmatched.length} titles`} couldn't be matched to TMDB {done ? (result.unmatched.length === 1 ? "and was skipped" : "and were skipped") : "and will be skipped"}
                  </summary>
                  <p className="wl-muted wl-small">{result.unmatched.join(" · ")}</p>
                </details>
              )}
              <div className="wl-inline">
                {!done && (
                  <Button variant="primary" onClick={doImport} disabled={result.movies.added === 0 && result.episodes.added === 0}>
                    {result.movies.added === 0 && result.episodes.added === 0 ? "Nothing new to import" : "Import"}
                  </Button>
                )}
                {done && (
                  <Button variant="primary" onClick={() => navigate(`${BASE}/library?status=completed`)}>
                    Open library
                  </Button>
                )}
              </div>
            </div>
          </Panel>
        )}
      </Grid>
    </Frame>
  );
}

function Summary({ r, verb }: { r: ImportResult; verb: string }) {
  return (
    <ul className="wl-import-sum">
      <li>
        <strong>{r.movies.added}</strong> {r.movies.added === 1 ? "movie" : "movies"} {verb} <span className="wl-muted">of {r.movies.watched} watched</span>
      </li>
      <li>
        <strong>{r.episodes.added}</strong> {r.episodes.added === 1 ? "episode" : "episodes"} {verb} across <strong>{r.shows.added}</strong> {r.shows.added === 1 ? "show" : "shows"}{" "}
        <span className="wl-muted">of {r.episodes.watched} watched</span>
      </li>
    </ul>
  );
}

/** A step and its count; a determinate meter once the total is known. */
export function TaskMeter({ progress }: { progress: TaskProgress | null }) {
  const p = progress ?? { step: "Starting", done: 0, total: 0 };
  return (
    <div className="wl-task" aria-live="polite">
      <Meter value={p.total ? p.done : 0} max={p.total || 1} segments={40} tone="accent" label={p.step} valueLabel={p.total ? `${p.done.toLocaleString()} of ${p.total.toLocaleString()}` : p.done ? p.done.toLocaleString() : "…"} className={p.total ? undefined : "wl-task--busy"} />
    </div>
  );
}
