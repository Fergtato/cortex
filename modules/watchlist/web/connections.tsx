import { useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, useDialog, useRouter } from "@cortex/core";
import { Badge, Button, Grid, Input, Panel, Segmented, Toggle } from "@cortex/ui";
import { JELLYFIN_INTERVALS, type IntegrationsState, type JellyfinInfo, type SeerrInfo } from "../shared/integrations";
import { useConfig } from "./data";
import { TmdbKeyForm } from "./tmdbkey";
import { TaskMeter } from "./task";
import { ago, errorMessage, useIntegrations, useRefreshIntegrations } from "./media";
import "./watchlist.css";
import "./integrations.css";

/*
 * Watchlist's pages in Settings → Connections: TMDB (the instance key),
 * Seerr (request what you add), Jellyfin (sync what you watch) and the Plex
 * import. Keys are write-only:
 * an empty key field keeps the stored one.
 */

type Msg = { tone: "ok" | "bad" | "info"; text: string } | null;

function Note({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p className={`wl-conn__msg${msg.tone === "ok" ? " is-ok" : msg.tone === "bad" ? " is-bad" : ""}`} role={msg.tone === "bad" ? "alert" : "status"}>
      {msg.text}
    </p>
  );
}

function Status({ on, children }: { on: boolean; children?: ReactNode }) {
  return (
    <div className="wl-conn__status">
      <Badge tone={on ? "positive" : "neutral"} dot>
        {on ? "Connected" : "Not connected"}
      </Badge>
      {children}
    </div>
  );
}

const INTERVAL_LABEL: Record<number, string> = { 15: "15 min", 60: "Hourly", 360: "6 h", 1440: "Daily" };

/** Loading, error and demo states shared by the media-server pages; renders `children` once the state is in. */
function MediaGate({ label, children }: { label: string; children: (s: IntegrationsState) => ReactNode }) {
  const q = useIntegrations({ poll: true });
  const s = q.data;
  if (q.isError)
    return (
      <Grid>
        <Panel span={8} label={label}>
          <p className="settings-muted wl-error">{errorMessage(q.error)}</p>
        </Panel>
      </Grid>
    );
  if (!s)
    return (
      <Grid>
        <Panel span={8} label={label}>
          <p className="settings-muted">Loading…</p>
        </Panel>
      </Grid>
    );
  if (!s.allowed)
    return (
      <Grid>
        <Panel span={8} label={label}>
          <p className="settings-muted">The demo account can't connect media servers.</p>
        </Panel>
      </Grid>
    );
  return <Grid>{children(s)}</Grid>;
}

/** Settings → Connections → Seerr. */
export function SeerrConnection() {
  return (
    <MediaGate label="Seerr">
      {(s) => (
        <Panel span={8} label="Seerr" meta="Jellyseerr · Overseerr">
          <SeerrCard info={s.seerr} />
        </Panel>
      )}
    </MediaGate>
  );
}

/** Settings → Connections → Jellyfin. */
export function JellyfinConnection() {
  return (
    <MediaGate label="Jellyfin">
      {(s) => (
        <Panel span={8} label="Jellyfin">
          <JellyfinCard info={s.jellyfin} />
        </Panel>
      )}
    </MediaGate>
  );
}

/** Settings → Connections → Plex: a manual import, since Cortex never keeps the Plex sign-in. */
export function PlexConnection() {
  const { navigate } = useRouter();
  return (
    <MediaGate label="Plex">
      {(s) => (
        <Panel span={8} label="Plex">
          <div className="wl-conn">
            <div className="wl-conn__status">
              <Badge tone="neutral">Manual import</Badge>
              <span className="wl-muted">{s.plex ? `Last import ${ago(s.plex.lastImportAt)} from ${s.plex.serverName || "Plex"}: ${s.plex.movies} movies, ${s.plex.episodes} episodes` : "No import yet"}</span>
            </div>
            <p className="settings-muted">
              Plex is a manual import: reading Plex needs your Plex sign-in, and Cortex never stores it, so it can't check Plex in the background. Run the import again any time; nothing is added twice. Works on a friend's server too, without Plex Pass.
            </p>
            <div>
              <Button variant="secondary" iconRight="arrow-up-right" onClick={() => navigate("/watchlist/import")}>
                {s.plex ? "Import again" : "Import from Plex"}
              </Button>
            </div>
          </div>
        </Panel>
      )}
    </MediaGate>
  );
}

/** Settings → Connections → TMDB: the instance's key (admins), and the attribution TMDB's terms ask for. */
export function TmdbConnection() {
  const qc = useQueryClient();
  const config = useConfig();
  const c = config.data;
  const remove = async () => {
    await api("/watchlist/config", { method: "PUT", json: { apiKey: "" } });
    await qc.invalidateQueries({ queryKey: ["watchlist"] });
  };
  return (
    <Grid>
      <Panel span={8} label="TMDB key" meta={c ? (c.configured ? "Connected" : "Not set") : undefined}>
        {!c ? (
          <p className="settings-muted">Loading…</p>
        ) : c.fromEnv ? (
          <p className="settings-muted">The key is set by the server's TMDB_API_KEY environment variable.</p>
        ) : c.canConfigure ? (
          <div className="wl-setup">
            {c.configured ? (
              <p className="settings-muted">
                <Badge tone="positive">Key saved</Badge> Paste a new key to replace it.
              </p>
            ) : (
              <ol className="wl-steps">
                <li>
                  Create a free account at <a href="https://www.themoviedb.org/signup" target="_blank" rel="noreferrer">themoviedb.org</a>.
                </li>
                <li>
                  Open <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer">Settings → API</a> and copy the <strong>API Read Access Token</strong> (or the API key).
                </li>
                <li>Paste it below. One key serves everyone on this Cortex.</li>
              </ol>
            )}
            <TmdbKeyForm />
            {c.configured && (
              <div>
                <Button size="sm" variant="ghost" onClick={() => void remove()}>
                  Remove key
                </Button>
              </div>
            )}
          </div>
        ) : (
          <p className="settings-muted">{c.configured ? "TMDB is connected. One key serves everyone on this Cortex." : "Ask an admin to add a TMDB key here."}</p>
        )}
      </Panel>
      <Panel span={4} label="About TMDB">
        <p className="wl-help">Watchlist uses TMDB for titles, posters and episode data. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
      </Panel>
    </Grid>
  );
}

/* ------------------------------------------------------------------ Seerr */

function SeerrCard({ info }: { info: SeerrInfo | null }) {
  const refresh = useRefreshIntegrations();
  const dialog = useDialog();
  const [url, setUrl] = useState(info?.url ?? "");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<null | "test" | "save" | "remove">(null);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => setUrl(info?.url ?? ""), [info?.url]);

  const creds = () => ({ url: url.trim() || undefined, apiKey: key.trim() || undefined });
  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<Msg>) => {
    setBusy(kind);
    setMsg(null);
    try {
      setMsg(await fn());
    } catch (e) {
      setMsg({ tone: "bad", text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };
  const test = () =>
    run("test", async () => {
      const r = await api<{ version: string | null; user: string | null }>("/watchlist/integrations/seerr/test", { method: "POST", json: creds() });
      return { tone: "ok", text: `Seerr answered${r.version ? ` (version ${r.version})` : ""}${r.user ? `. Requests go in as ${r.user}.` : "."}` };
    });
  const save = (patch: Record<string, unknown> = {}) =>
    run("save", async () => {
      await api("/watchlist/integrations/seerr", { method: "PUT", json: { ...creds(), ...patch } });
      setKey("");
      await refresh();
      return info ? { tone: "ok", text: "Saved." } : { tone: "ok", text: "Connected." };
    });
  const remove = async () => {
    if (!(await dialog.confirm("Disconnect Seerr? Its API key is removed from Cortex.", { confirmLabel: "Disconnect", danger: true }))) return;
    await run("remove", async () => {
      await api("/watchlist/integrations/seerr", { method: "DELETE" });
      setUrl("");
      setKey("");
      await refresh();
      return null;
    });
  };
  const dirty = !!key.trim() || (url.trim() && url.trim() !== info?.url);

  return (
    <div className="wl-conn">
      <Status on={!!info}>{info?.lastError && <span className="wl-seerr__err">{info.lastError}</span>}</Status>
      <form
        className="wl-conn__form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Input label="Server address" placeholder="http://192.168.1.20:5055" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" />
        <Input
          label="API key"
          type="password"
          autoComplete="off"
          placeholder={info ? "Saved · paste a new key to replace it" : ""}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          hint="In Seerr: Settings → General → API key. Stored encrypted, never shown again."
        />
        <div className="wl-conn__row">
          <Button type="submit" variant="primary" disabled={!!busy || (!info && (!url.trim() || !key.trim())) || (!!info && !dirty)}>
            {busy === "save" ? "Checking…" : info ? "Save" : "Connect"}
          </Button>
          <Button type="button" variant="secondary" onClick={test} disabled={!!busy || (!info && (!url.trim() || !key.trim()))}>
            {busy === "test" ? "Testing…" : "Test connection"}
          </Button>
          {info && (
            <Button type="button" variant="ghost" onClick={remove} disabled={!!busy}>
              Disconnect
            </Button>
          )}
        </div>
        <Note msg={msg} />
      </form>
      {info && (
        <>
          <hr className="wl-conn__divider" />
          <Toggle checked={info.autoRequest} disabled={!!busy} onChange={(v) => save({ autoRequest: v })} label="Request automatically when I add a title to my watchlist" />
          <div className="wl-conn__field">
            <span className="cx-label">Shows: request</span>
            <Segmented
              size="sm"
              aria-label="Seasons to request"
              options={[
                { value: "all", label: "All seasons" },
                { value: "first", label: "First season" },
              ]}
              value={info.tvSeasons}
              onChange={(v) => save({ tvSeasons: v })}
            />
          </div>
          <p className="settings-muted">Titles already requested or available on Seerr are left alone. Each title's page also has a Request button.</p>
        </>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- Jellyfin */

interface JellyfinUser {
  id: string;
  name: string;
}

function JellyfinCard({ info }: { info: JellyfinInfo | null }) {
  const refresh = useRefreshIntegrations();
  const dialog = useDialog();
  const [url, setUrl] = useState(info?.url ?? "");
  const [key, setKey] = useState("");
  const [users, setUsers] = useState<JellyfinUser[] | null>(null);
  const [userId, setUserId] = useState(info?.userId ?? "");
  const [backfill, setBackfill] = useState(true);
  const [busy, setBusy] = useState<null | "test" | "save" | "sync" | "remove">(null);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => setUrl(info?.url ?? ""), [info?.url]);
  useEffect(() => setUserId(info?.userId ?? ""), [info?.userId]);

  const creds = () => ({ url: url.trim() || undefined, apiKey: key.trim() || undefined });
  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<Msg>) => {
    setBusy(kind);
    setMsg(null);
    try {
      setMsg(await fn());
    } catch (e) {
      setMsg({ tone: "bad", text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };
  /** Checks the address and key and lists the server's users to pick from. */
  const test = () =>
    run("test", async () => {
      const r = await api<{ serverName: string; version: string | null; users: JellyfinUser[] }>("/watchlist/integrations/jellyfin/test", { method: "POST", json: creds() });
      setUsers(r.users);
      if (!r.users.some((u) => u.id === userId)) setUserId(r.users.length === 1 ? r.users[0].id : "");
      return { tone: "ok", text: `Found ${r.serverName}${r.version ? ` (version ${r.version})` : ""}. Choose whose watches to sync.` };
    });
  const save = (patch: Record<string, unknown> = {}) =>
    run("save", async () => {
      await api("/watchlist/integrations/jellyfin", { method: "PUT", json: { ...creds(), userId: userId || undefined, ...(info ? {} : { backfill }), ...patch } });
      setKey("");
      setUsers(null);
      await refresh();
      return { tone: "ok", text: info ? "Saved." : "Connected." };
    });
  const sync = () =>
    run("sync", async () => {
      await api("/watchlist/integrations/jellyfin/sync", { method: "POST", json: {} });
      await refresh();
      return null;
    });
  const remove = async () => {
    if (!(await dialog.confirm("Disconnect Jellyfin? Syncing stops and its API key is removed from Cortex. Watches already synced stay in your history.", { confirmLabel: "Disconnect", danger: true }))) return;
    await run("remove", async () => {
      await api("/watchlist/integrations/jellyfin", { method: "DELETE" });
      setUrl("");
      setKey("");
      setUsers(null);
      await refresh();
      return null;
    });
  };

  const changingServer = !info || !!key.trim() || (!!url.trim() && url.trim() !== info.url);
  // A new server or key needs a test first, to choose the user.
  const canSave = !busy && !!userId && (!changingServer || !!users) && (!!info || (!!url.trim() && !!key.trim()));
  const last = info?.lastResult;

  return (
    <div className="wl-conn">
      <Status on={!!info}>
        {info && <span className="wl-muted">{info.syncing ? "Syncing…" : `${info.enabled ? "Synced" : "Paused · last synced"} ${ago(info.lastSyncAt)}`}</span>}
      </Status>
      {info && (
        <dl className="wl-conn__facts">
          <dt>Server</dt>
          <dd>{info.serverName || info.url}</dd>
          <dt>User</dt>
          <dd>{info.userName || "—"}</dd>
          {last && (
            <>
              <dt>Last sync</dt>
              <dd>
                {last.movies || last.episodes ? `${last.movies} ${last.movies === 1 ? "movie" : "movies"}, ${last.episodes} ${last.episodes === 1 ? "episode" : "episodes"} added` : "Nothing new"}
                {last.unmatched ? ` · ${last.unmatched} not matched` : ""}
              </dd>
            </>
          )}
        </dl>
      )}
      {info?.syncing && <TaskMeter progress={info.progress} />}
      {info?.lastError && !info.syncing && <p className="wl-conn__msg is-bad">Last sync failed: {info.lastError}</p>}
      {info && (
        <div className="wl-conn__row">
          <Button variant="secondary" icon="repeat" onClick={sync} disabled={!!busy || info.syncing}>
            {info.syncing ? "Syncing…" : "Sync now"}
          </Button>
        </div>
      )}
      {info && <hr className="wl-conn__divider" />}
      <form
        className="wl-conn__form"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSave) void save();
          else void test();
        }}
      >
        <Input label="Server address" placeholder="http://192.168.1.20:8096" value={url} onChange={(e) => (setUrl(e.target.value), setUsers(null))} autoComplete="off" />
        <Input
          label="API key"
          type="password"
          autoComplete="off"
          placeholder={info ? "Saved · paste a new key to replace it" : ""}
          value={key}
          onChange={(e) => (setKey(e.target.value), setUsers(null))}
          hint="In Jellyfin: Dashboard → API keys. Stored encrypted, never shown again."
        />
        {users && (
          <label className="wl-conn__field">
            <span className="cx-label">Whose watches</span>
            <select className="wl-select" value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="Jellyfin user">
              <option value="">Choose a user</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {!info && users && <Toggle checked={backfill} onChange={setBackfill} label="Also bring in what I've already watched" />}
        <div className="wl-conn__row">
          {(changingServer && !users) || (info && !changingServer && !users) ? (
            <Button type="button" variant={info ? "secondary" : "primary"} onClick={test} disabled={!!busy || (!info && (!url.trim() || !key.trim()))}>
              {busy === "test" ? "Testing…" : info && !changingServer ? "Change user" : "Test connection"}
            </Button>
          ) : (
            <Button type="submit" variant="primary" disabled={!canSave}>
              {busy === "save" ? "Saving…" : info ? "Save" : "Connect"}
            </Button>
          )}
          {info && (
            <Button type="button" variant="ghost" onClick={remove} disabled={!!busy}>
              Disconnect
            </Button>
          )}
        </div>
        <Note msg={msg} />
      </form>
      {info && (
        <>
          <hr className="wl-conn__divider" />
          <Toggle checked={info.enabled} disabled={!!busy} onChange={(v) => save({ enabled: v })} label="Sync in the background" />
          <div className="wl-conn__field">
            <span className="cx-label">Check every</span>
            <Segmented size="sm" aria-label="Sync interval" options={JELLYFIN_INTERVALS.map((n) => ({ value: String(n), label: INTERVAL_LABEL[n] }))} value={String(info.intervalMinutes)} onChange={(v) => save({ intervalMinutes: Number(v) })} />
          </div>
          <p className="settings-muted">Watched movies and episodes are logged in Watchlist with the time you watched them. Anything already logged is skipped.</p>
        </>
      )}
    </div>
  );
}
