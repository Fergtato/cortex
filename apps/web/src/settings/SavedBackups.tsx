import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useDialog, uses12Hour } from "@cortex/core";
import { Button, dateLocale, Panel, Segmented } from "hexium";
import { useIsDemo } from "../AuthGate";

type Every = "off" | "daily" | "weekly" | "monthly";
interface Saved {
  id: string;
  kind: "auto" | "manual" | "before" | "uploaded";
  size: number;
  items: number;
  createdAt: string;
}
interface State {
  schedule: { every: Every; keep: number; lastError: string | null };
  items: Saved[];
}

const KIND = { auto: "Automatic", manual: "Made by hand", before: "Before a restore", uploaded: "Uploaded" };
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const when = (iso: string) => new Date(iso).toLocaleString(dateLocale(), { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: uses12Hour() });

/** Settings → Backup: copies kept on the server, on a schedule or by hand, to download or go back to. */
export function SavedBackups() {
  const demo = useIsDemo();
  const qc = useQueryClient();
  const dialog = useDialog();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const q = useQuery({ queryKey: ["backups"], queryFn: () => api<State>("/backups"), enabled: !demo });
  if (demo) return null;
  const s = q.data;

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError("");
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["backups"] });
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(null);
    }
  };
  const schedule = (patch: Partial<State["schedule"]>) =>
    s && run("schedule", async () => qc.setQueryData(["backups"], await api<State>("/backups/schedule", { method: "PUT", json: { every: patch.every ?? s.schedule.every, keep: patch.keep ?? s.schedule.keep } })));
  const restore = async (b: Saved) => {
    if (!(await dialog.confirm(`Go back to ${when(b.createdAt)}? Everything in your apps, and your settings, becomes what it was then. How things are now is saved first, so you can undo this.`, { confirmLabel: "Go back", danger: true }))) return;
    await run("restore", async () => {
      await api(`/backups/${b.id}/restore`, { method: "POST" });
      // Every app holds its data in memory: start again from the server's.
      window.location.reload();
      await new Promise(() => {});
    });
  };
  const upload = (f: File) =>
    run("upload", async () => {
      const r = await fetch("/api/backups/upload", { method: "POST", headers: { "content-type": "application/octet-stream" }, body: f });
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "The file didn't upload.");
    });

  return (
    <Panel span={12} label="Saved backups" meta="Kept on this server">
      <div className="settings-stack">
        <div className="backup-row">
          <span className="backup-row__label">Back up automatically</span>
          <Segmented
            size="sm"
            aria-label="Back up automatically"
            value={s?.schedule.every ?? "off"}
            onChange={(v) => void schedule({ every: v as Every })}
            options={[
              { value: "off", label: "Off" },
              { value: "daily", label: "Daily" },
              { value: "weekly", label: "Weekly" },
              { value: "monthly", label: "Monthly" },
            ]}
          />
          {s && s.schedule.every !== "off" && (
            <select className="cx-select backup-keep" aria-label="How many to keep" value={s.schedule.keep} onChange={(e) => void schedule({ keep: Number(e.target.value) })}>
              {[...new Set([3, 7, 14, 30, s.schedule.keep])].sort((a, b) => a - b).map((n) => (
                <option key={n} value={n}>
                  Keep the last {n}
                </option>
              ))}
            </select>
          )}
        </div>
        <p className="settings-muted">
          Holds everything in your apps and your settings, but not uploaded files, connection keys or API tokens. These copies are on the same disk as Cortex, so download one now and then to keep somewhere else.
        </p>
        {s?.schedule.lastError && <p className="settings-error">{s.schedule.lastError}</p>}
        <div className="backup-row">
          <Button size="sm" variant="secondary" icon="plus" disabled={!!busy || !s} onClick={() => void run("make", () => api("/backups", { method: "POST" }))}>
            {busy === "make" ? "Backing up…" : "Back up now"}
          </Button>
          <Button size="sm" variant="ghost" icon="arrow-up" disabled={!!busy || !s} onClick={() => file.current?.click()}>
            {busy === "upload" ? "Uploading…" : "Upload a saved backup"}
          </Button>
          <input
            ref={file}
            type="file"
            accept=".cortexbackup"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void upload(f);
            }}
          />
        </div>
        {error && (
          <p className="settings-error" role="alert">
            {error}
          </p>
        )}
        {q.isError && <p className="settings-error">Your backups didn't load. Reload the page to try again.</p>}
        {s && s.items.length === 0 && <p className="settings-muted">No backups yet.</p>}
        {!!s?.items.length && (
          <ul className="backup-list">
            {s.items.map((b) => (
              <li key={b.id}>
                <span className="backup-list__what">
                  <strong>{when(b.createdAt)}</strong>
                  <span className="settings-muted">
                    {KIND[b.kind]} · {size(b.size)}
                  </span>
                </span>
                <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void restore(b)}>
                  {busy === "restore" ? "Restoring…" : "Restore"}
                </Button>
                <Button size="sm" variant="ghost" icon="download" aria-label={`Download the backup from ${when(b.createdAt)}`} title="Download" onClick={() => (window.location.href = `/api/backups/${b.id}/file`)} />
                <Button
                  size="sm"
                  variant="ghost"
                  icon="trash"
                  aria-label={`Delete the backup from ${when(b.createdAt)}`}
                  title="Delete"
                  disabled={!!busy}
                  onClick={async () => {
                    if (await dialog.confirm(`Delete the backup from ${when(b.createdAt)}? This can't be undone.`, { confirmLabel: "Delete", danger: true })) await run("delete", () => api(`/backups/${b.id}`, { method: "DELETE" }));
                  }}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
