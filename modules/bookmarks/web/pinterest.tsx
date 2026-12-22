import { useEffect, useMemo, useState } from "react";
import { useDialog, useRouter, uses12Hour } from "@cortex/core";
import { Badge, Button, Checkbox, dateLocale, Grid, Icon, Input, Panel, Toggle } from "@cortex/ui";
import "./bookmarks.css";
import type { PinterestBoard, PinterestState } from "../shared/types";
import { ago } from "./components";
import { BASE, usePinterest, usePinterestActions, usePinterestBoards } from "./data";

/*
 * Settings → Connections → Pinterest: your own Pinterest app, signing in,
 * choosing boards and importing them into Bookmarks (a collection per
 * board). Run it again later to bring over new pins.
 */

const CALLBACK = "/api/bookmarks/pinterest/callback";
const n = (v: number) => v.toLocaleString(dateLocale());
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong.");
const when = (iso: string) => {
  const a = ago(iso);
  return a === "now" ? "just now" : /^\d+[mhd]$/.test(a) ? `${a} ago` : a;
};
const clock = (iso: string) => new Date(iso).toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit", hour12: uses12Hour() });

function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="bm-set__code">
      <code>{value}</code>
      {!!navigator.clipboard && (
        <button
          type="button"
          className="cx-btn cx-btn--ghost cx-btn--sm"
          onClick={() =>
            void navigator.clipboard.writeText(value).then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            })
          }
        >
          <Icon name={copied ? "check" : "copy"} size={14} />
          <span className="cx-btn__label">{copied ? "Copied" : "Copy"}</span>
        </button>
      )}
    </div>
  );
}

function AppPanel({ s }: { s: PinterestState }) {
  const act = usePinterestActions();
  const dialog = useDialog();
  const [editing, setEditing] = useState(!s.configured);
  const [id, setId] = useState(s.clientId);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const redirect = `${window.location.origin}${CALLBACK}`;
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await act.saveApp(id.trim(), secret.trim());
      setSecret("");
      setEditing(false);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!(await dialog.confirm("Remove the Pinterest app from Cortex? You'll be signed out. Imported pins and collections stay.", { confirmLabel: "Remove", danger: true }))) return;
    await act.removeApp();
    setId("");
    setEditing(true);
  };
  return (
    <Panel span={7} label="Your Pinterest app" meta={s.configured ? `App ${s.clientId}` : "Not set up"}>
      {!editing ? (
        <div className="settings-stack bm-set">
          <p className="settings-muted">Cortex signs in through your own Pinterest developer app. Its secret is stored encrypted and never leaves the server.</p>
          <div className="bm-pin__row">
            <Button size="sm" variant="ghost" icon="pencil" onClick={() => setEditing(true)}>
              Change app
            </Button>
            <Button size="sm" variant="ghost" icon="trash" onClick={() => void remove()}>
              Remove app
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="settings-stack bm-set"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <ol className="bm-pin__steps">
            <li>
              Create an app at{" "}
              <a href="https://developers.pinterest.com/apps/" target="_blank" rel="noopener noreferrer">
                developers.pinterest.com/apps
              </a>{" "}
              and ask for trial access. Pinterest reviews it and emails you.
            </li>
            <li>
              In the app's settings, add this redirect URI exactly:
              <CopyField value={redirect} />
              {window.location.protocol === "http:" && !/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) && <span className="settings-muted">Pinterest may refuse a plain http address. Open Cortex at its https address (or localhost) to connect.</span>}
            </li>
            <li>Paste the app ID and secret from the same page.</li>
          </ol>
          <div className="bm-pin__fields">
            <Input label="App ID" value={id} onChange={(e) => setId(e.target.value)} inputMode="numeric" autoComplete="off" />
            <Input label="App secret" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="new-password" placeholder={s.configured ? "Unchanged" : ""} />
          </div>
          {error && <p className="bm-pin__error" role="alert">{error}</p>}
          <div className="bm-pin__row">
            <Button size="sm" variant="primary" type="submit" disabled={busy || !id.trim() || (!s.configured && !secret.trim())}>
              {busy ? "Saving…" : "Save app"}
            </Button>
            {s.configured && (
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      )}
    </Panel>
  );
}

function AccountPanel({ s }: { s: PinterestState }) {
  const act = usePinterestActions();
  const dialog = useDialog();
  const [error, setError] = useState<string | null>(null);
  const connect = async () => {
    setError(null);
    try {
      await act.connect();
    } catch (e) {
      setError(errText(e));
    }
  };
  return (
    <Panel span={5} label="Account" meta={s.connected ? "Connected" : undefined}>
      <div className="settings-stack bm-set">
        {s.connected ? (
          <>
            <div className="bm-pin__who">
              <Badge tone="positive" dot>
                Signed in
              </Badge>
              {s.username && <span className="bm-pin__user">@{s.username}</span>}
              {s.accountType && <span className="settings-muted">{s.accountType === "BUSINESS" ? "business account" : "personal account"}</span>}
            </div>
            <p className="settings-muted">
              {n(s.callsToday)} API {s.callsToday === 1 ? "call" : "calls"} today. Trial apps get 1,000 a day; an import of a few thousand pins uses a few dozen.
            </p>
            <div>
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  if (await dialog.confirm("Sign out of Pinterest? Imported pins and collections stay, and so does your app.", { confirmLabel: "Sign out" })) await act.disconnect();
                }}
              >
                Sign out
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="settings-muted">{s.configured ? "Sign in to Pinterest to choose boards to import. Cortex asks to read your boards and pins, nothing else." : "Set up your Pinterest app first."}</p>
            <div>
              <Button size="sm" variant="primary" icon="link" disabled={!s.configured} onClick={() => void connect()}>
                Connect Pinterest
              </Button>
            </div>
          </>
        )}
        {error && <p className="bm-pin__error" role="alert">{error}</p>}
      </div>
    </Panel>
  );
}

function Progress({ s }: { s: PinterestState }) {
  const act = usePinterestActions();
  const { sync } = s;
  const share = sync.total ? Math.min(1, sync.seen / sync.total) : 0;
  return (
    <div className="bm-pin__progress">
      <div className="bm-pin__bar" role="progressbar" aria-valuemin={0} aria-valuemax={sync.total || 1} aria-valuenow={sync.seen} aria-label="Import progress">
        <span style={{ width: `${Math.max(2, share * 100)}%` }} />
      </div>
      <div className="bm-pin__row bm-pin__row--between">
        <span>
          {sync.status === "waiting"
            ? `Waiting for Pinterest's rate limit. Carries on ${sync.resumeAt ? `at ${clock(sync.resumeAt)}` : "soon"}.`
            : `Reading ${sync.board ? `“${sync.board}”` : "your boards"} · ${n(sync.seen)} of ${n(sync.total)} pins checked · ${n(sync.added)} new`}
        </span>
        <Button size="sm" variant="ghost" onClick={() => void act.cancel()}>
          Stop
        </Button>
      </div>
      <p className="settings-muted">You can leave this page; the import keeps going on the server.</p>
    </div>
  );
}

function BoardRow({ b, on, toggle, isNew }: { b: PinterestBoard; on: boolean; toggle: () => void; isNew: boolean }) {
  const { navigate } = useRouter();
  return (
    <li className={`bm-pin__board${on ? " is-on" : ""}`}>
      <Checkbox checked={on} onChange={toggle} label={<span className="bm-pin__sr">{b.name}</span>} />
      <span className="bm-pin__cover">{b.cover ? <img src={b.cover} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <Icon name="image" size={16} />}</span>
      <button type="button" className="bm-pin__name" onClick={toggle}>
        <span className="bm-pin__title">
          {b.name}
          {b.privacy === "SECRET" && <Badge>Secret</Badge>}
          {isNew && <Badge tone="accent">New</Badge>}
        </span>
        <span className="settings-muted">
          {n(b.pinCount)} {b.pinCount === 1 ? "pin" : "pins"}
          {b.imported > 0 && ` · ${n(b.imported)} imported`}
          {b.lastSyncedAt && ` · ${when(b.lastSyncedAt)}`}
        </span>
      </button>
      {b.collectionId && (
        <button type="button" className="bm-chip bm-chip--col" onClick={() => navigate(`${BASE}/c/${b.collectionId}`)} title="Open the collection">
          <Icon name="folder" size={12} />
          {b.collectionName}
        </button>
      )}
    </li>
  );
}

function ImportPanel({ s }: { s: PinterestState }) {
  const act = usePinterestActions();
  const boards = usePinterestBoards(s.connected);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const list = boards.data ?? [];
  const sel = picked ?? new Set(list.filter((b) => b.selected).map((b) => b.id));
  const running = s.sync.status === "running" || s.sync.status === "waiting";
  const chosen = list.filter((b) => sel.has(b.id));
  const pins = chosen.reduce((t, b) => t + b.pinCount, 0);
  const anyImported = list.some((b) => b.imported > 0);

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      await act.refreshBoards();
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  };
  // first visit after signing in: read the boards once
  useEffect(() => {
    if (s.connected && !s.boardsAt && !loading && !error) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.connected, s.boardsAt]);
  // a finished import changes counts and collections
  const [was, setWas] = useState(s.sync.status);
  useEffect(() => {
    if (was !== s.sync.status) {
      setWas(s.sync.status);
      if (s.sync.status === "idle" || s.sync.status === "failed") act.after();
    }
  }, [s.sync.status, was, act]);

  const start = async () => {
    setError(null);
    try {
      await act.refreshBoards().catch(() => {});
      await act.sync([...sel]);
      setPicked(null);
    } catch (e) {
      setError(errText(e));
    }
  };
  const toggle = (id: string) => {
    const next = new Set(sel);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const isNew = (b: PinterestBoard) => !!s.lastSyncAt && b.firstSeenAt > s.lastSyncAt && b.imported === 0;

  return (
    <Panel span={12} label="Import boards" meta={s.boardsAt ? `${list.length} ${list.length === 1 ? "board" : "boards"}` : undefined}>
      <div className="settings-stack bm-set">
        {running ? (
          <Progress s={s} />
        ) : (
          <>
            {s.sync.status === "failed" && s.sync.error && (
              <p className="bm-pin__error" role="alert">
                The last import stopped: {s.sync.error}
              </p>
            )}
            <p className="settings-muted">
              {s.lastSyncAt
                ? `Last import ${when(s.lastSyncAt)}: ${n(s.lastSyncAdded ?? 0)} new ${s.lastSyncAdded === 1 ? "pin" : "pins"}. Import again any time to bring over new pins; nothing comes in twice, and pins you delete in Bookmarks stay deleted.`
                : "Choose the boards to bring over. Each board becomes a collection, which you can rename, merge or sort later."}
            </p>
            <div className="bm-pin__row bm-pin__row--between">
              <div className="bm-pin__row">
                <Button size="sm" variant="ghost" onClick={() => setPicked(new Set(list.map((b) => b.id)))} disabled={!list.length}>
                  Select all
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())} disabled={!sel.size}>
                  Select none
                </Button>
                <Button size="sm" variant="ghost" icon="repeat" onClick={() => void refresh()} disabled={loading}>
                  {loading ? "Reading boards…" : "Refresh boards"}
                </Button>
              </div>
              <Button size="sm" variant="primary" icon="download" disabled={!sel.size} onClick={() => void start()}>
                {sel.size ? `${anyImported ? "Import new pins from" : "Import"} ${sel.size} ${sel.size === 1 ? "board" : "boards"} (${n(pins)} pins)` : "Choose boards"}
              </Button>
            </div>
          </>
        )}
        {error && <p className="bm-pin__error" role="alert">{error}</p>}
        {anyImported && <Daily s={s} onError={setError} />}
        {list.length > 0 ? (
          <ul className={`bm-pin__boards${running ? " is-busy" : ""}`}>
            {list.map((b) => (
              <BoardRow key={b.id} b={b} on={sel.has(b.id)} toggle={() => !running && toggle(b.id)} isNew={isNew(b)} />
            ))}
          </ul>
        ) : (
          s.boardsAt && !loading && <p className="settings-muted">No boards found on this Pinterest account.</p>
        )}
      </div>
    </Panel>
  );
}

/** The daily check for new pins: off, or the selected boards (and new boards) once a day. */
function Daily({ s, onError }: { s: PinterestState; onError: (m: string | null) => void }) {
  const act = usePinterestActions();
  const set = (on: boolean, newBoards: boolean) => {
    onError(null);
    act.daily(on, newBoards).catch((e) => onError(errText(e)));
  };
  const next = s.daily.nextAt ? new Date(s.daily.nextAt) : null;
  const nextText = next ? `${next.toLocaleDateString(dateLocale(), { weekday: "short", day: "numeric", month: "short" })}, ${clock(s.daily.nextAt!)}` : null;
  return (
    <div className="bm-pin__daily">
      <Toggle checked={s.daily.on} onChange={(v) => set(v, s.daily.newBoards)} label="Check for new pins every day" />
      {s.daily.on && (
        <>
          <Toggle checked={s.daily.newBoards} onChange={(v) => set(true, v)} label="Bring over new boards too" />
          <p className="settings-muted">
            Once a day Cortex reads the boards ticked below and brings over pins added since the last import, stopping at the first page with nothing new, so a check uses a few calls.
            {nextText ? ` Next check ${nextText}.` : ""}
          </p>
        </>
      )}
    </div>
  );
}

/** The connection page body (Settings → Connections → Pinterest). */
export function PinterestConnection() {
  const q = usePinterest();
  const { search, path, navigate } = useRouter();
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const outcome = params.get("pinterest");
  const reason = params.get("reason");
  const [notice] = useState(() =>
    outcome === "connected" ? { ok: true, text: "Signed in to Pinterest." } : outcome === "declined" ? { ok: false, text: "Pinterest sign-in was cancelled." } : outcome === "failed" ? { ok: false, text: reason || "Couldn't finish signing in to Pinterest." } : null,
  );
  useEffect(() => {
    if (outcome) navigate(path, { replace: true });
  }, [outcome, path, navigate]);
  const s = q.data;
  if (q.isError) return <p className="settings-muted">{errText(q.error)}</p>;
  if (!s) return <p className="settings-muted">Loading…</p>;
  return (
    <Grid>
      {notice && (
        <Panel span={12}>
          <p className={notice.ok ? "bm-pin__ok" : "bm-pin__error"} role="status">
            {notice.text}
          </p>
        </Panel>
      )}
      <AppPanel s={s} />
      <AccountPanel s={s} />
      {s.connected && <ImportPanel s={s} />}
      <Panel span={12} label="Pictures and downloads">
        <div className="settings-stack bm-set">
          <p className="settings-muted">
            Imported pins show their pictures from Pinterest's image servers. To keep your own copies, mark collections for download and turn on the download schedule in Settings → Bookmarks. Downloads come from the image servers, not the API, so they don't use up the daily limit.
          </p>
          <div>
            <Button size="sm" variant="secondary" iconRight="arrow-up-right" onClick={() => navigate("/settings/bookmarks/general")}>
              Bookmarks settings
            </Button>
          </div>
        </div>
      </Panel>
    </Grid>
  );
}
