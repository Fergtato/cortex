import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, UserIdContext, type InstanceInfo } from "@cortex/core";
import { LogoMark } from "@cortex/ui";
import { Button, Checkbox, Input, Panel } from "hexium";
import { authClient } from "./auth";

/**
 * Mounts the app only once there is a session. Before that it shows one of:
 * first-run setup (no users yet: this account becomes the admin), sign-in,
 * or sign-up (hosted mode only, `ALLOW_SIGNUP=true`).
 */
/** Whether the signed-in person is a shared demo account (DEMO_EMAILS on the server). */
export function useIsDemo(): boolean {
  const instance = useQuery({ queryKey: ["instance"], queryFn: () => api<InstanceInfo>("/instance") });
  return !!instance.data?.demo;
}

export function AuthGate({ children }: { children: ReactNode }) {
  const session = authClient.useSession();
  const instance = useQuery({ queryKey: ["instance"], queryFn: () => api<InstanceInfo>("/instance") });
  // Lives here, not in the sign-in form: a sign-in refetches the session, and the
  // form must not be unmounted (and the code step forgotten) while that happens.
  const [twoFactor, setTwoFactor] = useState(false);
  const loaded = useRef(false);
  if (!session.isPending) loaded.current = true;

  if (twoFactor && !session.data) return <TwoFactorStep onBack={() => setTwoFactor(false)} />;
  if ((session.isPending && !loaded.current) || instance.isPending) return <div className="auth-screen" />;
  if (instance.isError) {
    return (
      <AuthFrame title="Can't reach the server" subtitle={String(instance.error)}>
        <Button variant="secondary" onClick={() => instance.refetch()}>
          Try again
        </Button>
      </AuthFrame>
    );
  }
  if (session.data) return <UserIdContext.Provider value={session.data.user.id}>{children}</UserIdContext.Provider>;
  return <SignedOut info={instance.data} onTwoFactor={() => setTwoFactor(true)} />;
}

function AuthFrame({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <div className="auth-screen">
      <Panel className="auth-card">
        <div className="auth-brand">
          <span className="cx-rail__mark">
            <LogoMark />
          </span>
          <span className="auth-brand__name">Cortex</span>
        </div>
        <div className="cx-page-head">
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {children}
      </Panel>
    </div>
  );
}

function SignedOut({ info, onTwoFactor }: { info: InstanceInfo; onTwoFactor: () => void }) {
  const qc = useQueryClient();
  const canSignUp = info.needsSetup || info.allowSignup;
  const [mode, setMode] = useState<"in" | "up">(info.needsSetup ? "up" : "in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res =
      mode === "up"
        ? await authClient.signUp.email({ name: name || email.split("@")[0], email, password })
        : await authClient.signIn.email({ email, password });
    setBusy(false);
    if (res.error) setError(res.error.message ?? "Something went wrong");
    else if ((res.data as { twoFactorRedirect?: boolean } | null)?.twoFactorRedirect) onTwoFactor();
    else void qc.invalidateQueries({ queryKey: ["instance"] });
  };

  const setup = info.needsSetup;
  return (
    <AuthFrame
      title={setup ? "Set up Cortex" : mode === "up" ? "Create account" : "Sign in"}
      subtitle={setup ? "No accounts yet. This one becomes the admin." : undefined}
    >
      <form className="auth-form" onSubmit={submit}>
        {mode === "up" && (
          <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
        )}
        <Input
          label="Email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          autoFocus
        />
        <Input
          label="Password"
          type="password"
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={mode === "up" ? "new-password" : "current-password"}
          hint={mode === "up" ? "At least 8 characters" : undefined}
          invalid={!!error}
        />
        {error && <p className="auth-error">{error}</p>}
        <Button type="submit" variant="primary" className="auth-submit" aria-busy={busy || undefined} disabled={busy}>
          {setup ? "Create admin account" : mode === "up" ? "Create account" : "Sign in"}
        </Button>
        {canSignUp && !setup && (
          <Button variant="ghost" onClick={() => setMode(mode === "in" ? "up" : "in")}>
            {mode === "in" ? "Create an account" : "I already have an account"}
          </Button>
        )}
        {!canSignUp && mode === "in" && <p className="auth-note">No account? Ask the person who runs this Cortex.</p>}
      </form>
    </AuthFrame>
  );
}

/** Second sign-in step: a code from the authenticator app, or a backup code. */
function TwoFactorStep({ onBack }: { onBack: () => void }) {
  const qc = useQueryClient();
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState("");
  const [trust, setTrust] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const clean = code.trim();
    const res = backup
      ? await authClient.twoFactor.verifyBackupCode({ code: clean, trustDevice: trust })
      : await authClient.twoFactor.verifyTotp({ code: clean.replace(/\s+/g, ""), trustDevice: trust });
    setBusy(false);
    if (res.error) setError(res.error.message ?? "That code didn't work");
    else {
      await authClient.getSession();
      void qc.invalidateQueries({ queryKey: ["instance"] });
      window.location.reload();
    }
  };

  return (
    <AuthFrame title="Two-factor sign-in" subtitle={backup ? "Enter one of your backup codes." : "Enter the 6-digit code from your authenticator app."}>
      <form className="auth-form" onSubmit={submit}>
        <Input
          label={backup ? "Backup code" : "Code"}
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          inputMode={backup ? "text" : "numeric"}
          autoFocus
          invalid={!!error}
        />
        <Checkbox checked={trust} onChange={setTrust} label="Trust this device for 30 days" />
        {error && <p className="auth-error">{error}</p>}
        <Button type="submit" variant="primary" className="auth-submit" aria-busy={busy || undefined} disabled={busy || !code.trim()}>
          Verify
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            setBackup(!backup);
            setCode("");
            setError(null);
          }}
        >
          {backup ? "Use the authenticator app" : "Use a backup code"}
        </Button>
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
      </form>
    </AuthFrame>
  );
}
