import { useState } from "react";
import { api } from "@cortex/core";
import { Button, Input, Modal, Segmented, Toggle } from "@cortex/ui";
import { browserZone, EXPIRIES, RATES, useRefreshTokens, type Scopes, type TokenInfo, type TokensState } from "./data";

/* The new token modal, and the pieces TokenPage reuses: the permission grid and copy field. */

const LEVELS = [
  { value: "none", label: "None" },
  { value: "read", label: "Read" },
  { value: "write", label: "Read and write" },
];

export function ScopeGrid({ apps, scopes, onChange }: { apps: TokensState["apps"]; scopes: Scopes; onChange: (s: Scopes) => void }) {
  const all = (level: "read" | "write") => onChange(Object.fromEntries(apps.map((a) => [a.id, level])));
  return (
    <div className="api-scopes">
      <div className="api-scopes__head">
        <span className="api-label">Permissions</span>
        <span className="settings-row">
          <Button size="sm" variant="ghost" onClick={() => all("read")}>
            All read
          </Button>
          <Button size="sm" variant="ghost" onClick={() => all("write")}>
            All read and write
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onChange({})}>
            None
          </Button>
        </span>
      </div>
      <ul className="api-scopes__rows">
        {apps.map((a) => (
          <li key={a.id} className="api-scopes__row">
            <span className="api-scopes__name">
              {a.name}
              {a.note && <span className="api-scopes__note">{a.note}</span>}
            </span>
            <Segmented
              size="sm"
              aria-label={`${a.name} access`}
              options={LEVELS}
              value={scopes[a.id] ?? "none"}
              onChange={(v) => {
                const next = { ...scopes };
                if (v === "none") delete next[a.id];
                else next[a.id] = v as "read" | "write";
                onChange(next);
              }}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LimitFields({ rate, expiry, onRate, onExpiry, expiryLabel = "Expires after" }: { rate: number; expiry: string; onRate: (r: number) => void; onExpiry: (e: string) => void; expiryLabel?: string }) {
  return (
    <div className="api-limits">
      <label className="api-field">
        <span className="api-label">{expiryLabel}</span>
        <select className="cx-select" value={expiry} onChange={(e) => onExpiry(e.target.value)}>
          {EXPIRIES.map((x) => (
            <option key={x.value} value={x.value}>
              {x.label}
            </option>
          ))}
        </select>
      </label>
      <label className="api-field">
        <span className="api-label">Requests per minute</span>
        <select className="cx-select" value={rate} onChange={(e) => onRate(Number(e.target.value))}>
          {RATES.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

const canCopy = () => typeof navigator !== "undefined" && !!navigator.clipboard?.writeText;

export function CopyField({ text, label, multiline }: { text: string; label: string; multiline?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div className="api-copy">
      {multiline ? (
        <pre className="api-copy__text" aria-label={label}>
          {text}
        </pre>
      ) : (
        <code className="api-copy__text" aria-label={label}>
          {text}
        </code>
      )}
      {canCopy() && (
        <Button
          size="sm"
          variant="ghost"
          icon={done ? "check" : "copy"}
          onClick={() =>
            navigator.clipboard.writeText(text).then(
              () => {
                setDone(true);
                setTimeout(() => setDone(false), 1500);
              },
              () => {},
            )
          }
        >
          {done ? "Copied" : "Copy"}
        </Button>
      )}
    </div>
  );
}

export function NewToken({ state, onClose, onOpen }: { state: TokensState; onClose: () => void; onOpen: (id: string) => void }) {
  const refresh = useRefreshTokens();
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<Scopes>({});
  const [allowDelete, setAllowDelete] = useState(false);
  const [rate, setRate] = useState(60);
  const [expiry, setExpiry] = useState("90");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [made, setMade] = useState<{ token: string; info: TokenInfo } | null>(null);

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      if (!state.zoneSet) await api("/tokens/zone", { method: "PUT", json: { zone: browserZone() } }).catch(() => {});
      const days = EXPIRIES.find((x) => x.value === expiry)?.days ?? 90;
      const r = await api<{ token: string; info: TokenInfo }>("/tokens", { method: "POST", json: { name: name.trim(), scopes, allowDelete, ratePerMin: rate, expiresInDays: days } });
      setMade(r);
      void refresh();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Couldn't make the token.");
    }
    setBusy(false);
  };

  if (made) {
    return (
      <Modal
        open
        onClose={onClose}
        dismissable={false}
        title={`${made.info.name} is ready`}
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpen(made.info.id)}>
              Open token
            </Button>
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </>
        }
      >
        <div className="settings-stack">
          <CopyField text={made.token} label="Token" />
          <p className="settings-muted">This token won't be shown again. Store it in the agent's secure credential field, never in a chat.</p>
        </div>
      </Modal>
    );
  }

  const none = Object.keys(scopes).length === 0;
  return (
    <Modal
      open
      onClose={onClose}
      dismissable={false}
      title="New token"
      subtitle="One token per agent or app, so you can see and stop each one on its own."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy || !name.trim() || none} onClick={create}>
            Create
          </Button>
        </>
      }
    >
      <div className="settings-stack">
        <Input label="Name" placeholder="Jarvis (Muse)" value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
        <ScopeGrid apps={state.apps} scopes={scopes} onChange={setScopes} />
        <Toggle checked={allowDelete} onChange={setAllowDelete} label="Allow deleting" />
        <p className="settings-muted">Deleted things go to Trash.</p>
        <LimitFields rate={rate} expiry={expiry} onRate={setRate} onExpiry={setExpiry} />
        {error && <p className="settings-error">{error}</p>}
      </div>
    </Modal>
  );
}
