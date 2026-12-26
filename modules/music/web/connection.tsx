import { useEffect, useState } from "react";
import { useDialog, useRouter } from "@cortex/core";
import { Badge, Button, Grid, Input, Panel, Toggle } from "hexium";
import { MONITOR_OPTIONS, type LidarrInfo, type MonitorOption } from "../shared/types";
import { errorText, useLibrary, useLidarrActions, useLidarrOptions, useMusicActions, useMusicState } from "./data";
import "hexium/media.css";

/*
 * Settings → Connections → Lidarr. The key is write-only: an empty field
 * keeps the stored one. Once connected, the defaults for adding an artist
 * (profiles, root folder, what to monitor) live here too.
 */

type Msg = { ok: boolean; text: string } | null;

function Note({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p className={msg.ok ? "mu-ok" : "mu-error"} role={msg.ok ? "status" : "alert"}>
      {msg.text}
    </p>
  );
}

function ago(iso: string | null) {
  if (!iso) return "never";
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

function Defaults({ info }: { info: LidarrInfo }) {
  const options = useLidarrOptions(true);
  const act = useLidarrActions();
  const [msg, setMsg] = useState<Msg>(null);
  const save = async (patch: Record<string, unknown>) => {
    setMsg(null);
    try {
      await act.save(patch);
      setMsg({ ok: true, text: "Saved." });
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    }
  };
  const o = options.data;
  return (
    <div className="mu-conn">
      <p className="settings-muted">Used when you add an artist. You can change them for each artist under “Where it goes”.</p>
      {options.isError && <p className="mu-error">{errorText(options.error)}</p>}
      {o && (
        <div className="mu-add__selects">
          <label className="mu-field">
            <span className="cx-label">Quality profile</span>
            <select className="cx-select" value={info.qualityProfileId ?? ""} onChange={(e) => void save({ qualityProfileId: Number(e.target.value) || null })}>
              {!info.qualityProfileId && <option value="">Choose…</option>}
              {o.qualityProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mu-field">
            <span className="cx-label">Metadata profile</span>
            <select className="cx-select" value={info.metadataProfileId ?? ""} onChange={(e) => void save({ metadataProfileId: Number(e.target.value) || null })}>
              {!info.metadataProfileId && <option value="">Choose…</option>}
              {o.metadataProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="mu-field">
            <span className="cx-label">Root folder</span>
            <select className="cx-select" value={info.rootFolder ?? ""} onChange={(e) => void save({ rootFolder: e.target.value || null })}>
              {!info.rootFolder && <option value="">Choose…</option>}
              {o.rootFolders.map((f) => (
                <option key={f.path} value={f.path}>
                  {f.path}
                </option>
              ))}
            </select>
          </label>
          <label className="mu-field">
            <span className="cx-label">Monitor</span>
            <select className="cx-select" value={info.monitor} onChange={(e) => void save({ monitor: e.target.value as MonitorOption })}>
              {MONITOR_OPTIONS.filter((m) => m.id !== "pick").map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {o && !o.rootFolders.length && <p className="mu-error">Lidarr has no root folder yet. Add one in Lidarr: Settings → Media Management.</p>}
      <Toggle checked={info.searchOnAdd} onChange={(v) => void save({ searchOnAdd: v })} label="Search as soon as an artist is added" />
      <Note msg={msg} />
    </div>
  );
}

function LidarrCard({ info }: { info: LidarrInfo | null }) {
  const act = useLidarrActions();
  const music = useMusicActions();
  const lib = useLibrary();
  const dialog = useDialog();
  const { navigate } = useRouter();
  const [url, setUrl] = useState(info?.url ?? "");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<null | "test" | "save" | "remove" | "sync">(null);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => setUrl(info?.url ?? ""), [info?.url]);

  const creds = () => ({ url: url.trim() || undefined, apiKey: key.trim() || undefined });
  const run = async (kind: NonNullable<typeof busy>, fn: () => Promise<Msg>) => {
    setBusy(kind);
    setMsg(null);
    try {
      setMsg(await fn());
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };
  const test = () =>
    run("test", async () => {
      const r = await act.test(creds());
      return { ok: true, text: `Lidarr answered${r.version ? ` (version ${r.version})` : ""}.` };
    });
  const save = () =>
    run("save", async () => {
      await act.save(creds());
      setKey("");
      return { ok: true, text: info ? "Saved." : "Connected. Reading Lidarr's library…" };
    });
  const remove = async () => {
    if (!(await dialog.confirm("Disconnect Lidarr? Its API key is removed from Cortex, and artists that came only from Lidarr leave your library. Nothing changes in Lidarr.", { confirmLabel: "Disconnect", danger: true }))) return;
    await run("remove", async () => {
      await act.remove();
      setUrl("");
      setKey("");
      return null;
    });
  };
  const dirty = !!key.trim() || (!!url.trim() && url.trim() !== info?.url);
  const inLidarr = (lib.data?.artists ?? []).filter((a) => a.lidarrId).length;

  return (
    <div className="mu-conn">
      <div className="mu-conn__status">
        <Badge tone={info ? (info.lastError ? "negative" : "positive") : "neutral"} dot>
          {info ? (info.lastError ? "Sync failing" : "Connected") : "Not connected"}
        </Badge>
        {info && (
          <span className="settings-muted">
            {[info.version ? `Lidarr ${info.version}` : null, `synced ${ago(info.lastSyncAt)}`, lib.data ? `${inLidarr} ${inLidarr === 1 ? "artist" : "artists"}` : null].filter(Boolean).join(" · ")}
          </span>
        )}
      </div>
      {info?.lastError && <p className="mu-error">{info.lastError}</p>}
      <form
        className="mu-conn__form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Input label="Server address" placeholder="http://192.168.1.20:8686" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" />
        <Input
          label="API key"
          type="password"
          autoComplete="off"
          placeholder={info ? "Saved · paste a new key to replace it" : ""}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          hint="In Lidarr: Settings → General → Security → API key. Stored encrypted, never shown again."
        />
        <div className="mu-conn__row">
          <Button type="submit" variant="primary" disabled={!!busy || (!info && (!url.trim() || !key.trim())) || (!!info && !dirty)}>
            {busy === "save" ? "Checking…" : info ? "Save" : "Connect"}
          </Button>
          <Button type="button" variant="secondary" onClick={() => void test()} disabled={!!busy || (!info && (!url.trim() || !key.trim()))}>
            {busy === "test" ? "Testing…" : "Test connection"}
          </Button>
          {info && (
            <Button
              type="button"
              variant="ghost"
              icon="repeat"
              disabled={!!busy}
              onClick={() =>
                void run("sync", async () => {
                  await music.sync();
                  return { ok: true, text: "Synced with Lidarr." };
                })
              }
            >
              {busy === "sync" ? "Syncing…" : "Sync now"}
            </Button>
          )}
          {info && (
            <Button type="button" variant="ghost" onClick={() => void remove()} disabled={!!busy}>
              Disconnect
            </Button>
          )}
        </div>
        <Note msg={msg} />
      </form>
      {info && (
        <p className="settings-muted">
          Every artist in Lidarr shows in{" "}
          <button type="button" className="mu-link" onClick={() => navigate("/music/library")}>
            Music → Library
          </button>{" "}
          with how much of it is downloaded. Cortex syncs every 15 minutes, and whenever you open the library.
        </p>
      )}
    </div>
  );
}

/** Settings → Connections → Lidarr. */
export function LidarrConnection() {
  const q = useMusicState();
  const s = q.data;
  return (
    <Grid>
      <Panel span={8} label="Lidarr" meta="Music downloads">
        {q.isError ? <p className="mu-error">{errorText(q.error)}</p> : !s ? <p className="settings-muted">Loading…</p> : !s.allowed ? <p className="settings-muted">The demo account can't connect Lidarr.</p> : <LidarrCard info={s.lidarr} />}
      </Panel>
      {s?.lidarr && (
        <Panel span={8} label="When adding an artist">
          <Defaults info={s.lidarr} />
        </Panel>
      )}
    </Grid>
  );
}
