import { lazy, Suspense, useState } from "react";
import { Badge, Button, Input, Panel } from "@cortex/ui";
import { authClient } from "../auth";

const QrCode = lazy(() => import("./QrCode"));

type Step = { kind: "idle" } | { kind: "password"; action: "enable" | "disable" | "codes" } | { kind: "scan"; uri: string; codes: string[] } | { kind: "codes"; codes: string[] };

/** Settings → Account: optional two-factor sign-in with an authenticator app, plus backup codes. */
export function TwoFactorPanel({ enabled, locked }: { enabled: boolean; locked?: boolean }) {
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setStep({ kind: "idle" });
    setPassword("");
    setCode("");
    setError(null);
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const withPassword = (action: "enable" | "disable" | "codes") =>
    run(async () => {
      if (action === "enable") {
        const r = await authClient.twoFactor.enable({ password });
        if (r.error || !r.data || !("totpURI" in r.data)) return setError(r.error?.message ?? "Couldn't start two-factor setup");
        setStep({ kind: "scan", uri: r.data.totpURI, codes: r.data.backupCodes });
      } else if (action === "disable") {
        const r = await authClient.twoFactor.disable({ password });
        if (r.error) return setError(r.error.message ?? "Couldn't turn two-factor off");
        await authClient.getSession();
        reset();
      } else {
        const r = await authClient.twoFactor.generateBackupCodes({ password });
        if (r.error || !r.data) return setError(r.error?.message ?? "Couldn't make new codes");
        setStep({ kind: "codes", codes: r.data.backupCodes });
      }
      setPassword("");
    });

  const confirm = (codes: string[]) =>
    run(async () => {
      const r = await authClient.twoFactor.verifyTotp({ code: code.replace(/\s+/g, "") });
      if (r.error) return setError(r.error.message ?? "That code didn't work");
      await authClient.getSession();
      setCode("");
      setStep({ kind: "codes", codes });
    });

  const secret = step.kind === "scan" ? new URL(step.uri).searchParams.get("secret") ?? "" : "";
  const copyCodes = (codes: string[]) => navigator.clipboard?.writeText(codes.join("\n"));
  const downloadCodes = (codes: string[]) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([`Cortex backup codes\nEach works once.\n\n${codes.join("\n")}\n`], { type: "text/plain" }));
    a.download = "cortex-backup-codes.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <Panel span={6} label="Two-factor sign-in" action={enabled ? <Badge tone="positive">On</Badge> : <Badge>Off</Badge>}>
      <div className="settings-stack">
        {locked ? (
          <p className="settings-muted">Not available on the demo account.</p>
        ) : step.kind === "idle" ? (
          <>
            <p className="settings-muted">
              {enabled ? "Signing in asks for a code from your authenticator app." : "Ask for a code from an authenticator app (1Password, Google Authenticator, Aegis…) after your password."}
            </p>
            <div className="settings-row">
              {enabled ? (
                <>
                  <Button variant="secondary" onClick={() => setStep({ kind: "password", action: "codes" })}>
                    New backup codes
                  </Button>
                  <Button variant="ghost" onClick={() => setStep({ kind: "password", action: "disable" })}>
                    Turn off
                  </Button>
                </>
              ) : (
                <Button variant="primary" onClick={() => setStep({ kind: "password", action: "enable" })}>
                  Set up
                </Button>
              )}
            </div>
          </>
        ) : step.kind === "password" ? (
          <form
            className="settings-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void withPassword(step.action);
            }}
          >
            <Input label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus invalid={!!error} />
            {error && <p className="settings-error">{error}</p>}
            <div className="settings-row">
              <Button type="submit" variant="primary" disabled={busy || !password}>
                Continue
              </Button>
              <Button variant="ghost" onClick={reset}>
                Cancel
              </Button>
            </div>
          </form>
        ) : step.kind === "scan" ? (
          <form
            className="settings-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void confirm(step.codes);
            }}
          >
            <p className="settings-muted">Scan this with your authenticator app, then enter the code it shows.</p>
            <Suspense fallback={<div className="settings-qr" style={{ width: 184, height: 184 }} />}>
              <QrCode text={step.uri} />
            </Suspense>
            <p className="settings-muted">
              Or enter this key: <code className="settings-secret">{secret}</code>
            </p>
            <Input label="Code" value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" autoFocus invalid={!!error} />
            {error && <p className="settings-error">{error}</p>}
            <div className="settings-row">
              <Button type="submit" variant="primary" disabled={busy || code.replace(/\s+/g, "").length < 6}>
                Turn on
              </Button>
              <Button variant="ghost" onClick={reset}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <>
            <p className="settings-muted">Backup codes. Each one signs you in once if you lose your phone. Keep them somewhere safe; they won't be shown again.</p>
            <ul className="settings-codes">
              {step.codes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <div className="settings-row">
              <Button variant="secondary" icon="download" onClick={() => downloadCodes(step.codes)}>
                Download
              </Button>
              {navigator.clipboard && (
                <Button variant="ghost" onClick={() => copyCodes(step.codes)}>
                  Copy
                </Button>
              )}
              <Button variant="primary" onClick={reset}>
                Done
              </Button>
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}
