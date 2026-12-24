import { useState } from "react";
import { PageFrame, signOutChecks, useDialog } from "@cortex/core";
import { Button, Grid, Input, Panel } from "@cortex/ui";
import { authClient } from "../auth";
import { useIsDemo } from "../AuthGate";
import { TwoFactorPanel } from "./TwoFactorPanel";

export function AccountSettings() {
  const session = authClient.useSession();
  const user = session.data?.user;
  const demo = useIsDemo();
  const dialog = useDialog();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const changePassword = async () => {
    const r = await authClient.changePassword({
      currentPassword: current,
      newPassword: next,
      revokeOtherSessions: true,
    });
    if (r.error)
      setMsg({
        ok: false,
        text: r.error.message ?? "Could not change password",
      });
    else {
      setMsg({
        ok: true,
        text: "Password changed. Other sessions were signed out.",
      });
      setCurrent("");
      setNext("");
    }
  };

  // Things kept only on this device (unsent captures) are lost on sign out: ask first.
  const signOut = async () => {
    const warnings = signOutChecks();
    for (const w of warnings) {
      if (!(await dialog.confirm(w.message, { confirmLabel: "Sign out", danger: true }))) return;
    }
    warnings.forEach((w) => w.clear());
    await authClient.signOut();
    window.location.assign("/");
  };

  return (
    <PageFrame
      crumbs={["Settings", "Account"]}
      title="Account"
      actions={
        <Button variant="secondary" onClick={() => void signOut()}>
          Sign out
        </Button>
      }
    >
      <Grid>
        <Panel span={6} label="Profile">
          <dl className="settings-dl">
            <dt>Name</dt>
            <dd>{user?.name}</dd>
            <dt>Email</dt>
            <dd>{user?.email}</dd>
            <dt>Role</dt>
            <dd>{(user as { role?: string } | undefined)?.role ?? "user"}</dd>
          </dl>
        </Panel>
        <Panel span={6} label="Change password">
          {demo ? (
            <p className="settings-muted">The demo account's password can't be changed.</p>
          ) : (
            <div className="settings-stack">
              <Input label="Current" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
              <Input
                label="New"
                type="password"
                value={next}
                onChange={(e) => setNext(e.target.value)}
                autoComplete="new-password"
                hint="At least 8 characters"
              />
              {msg && <p className={msg.ok ? "settings-ok" : "settings-error"}>{msg.text}</p>}
              <div>
                <Button variant="primary" disabled={!current || next.length < 8} onClick={changePassword}>
                  Change password
                </Button>
              </div>
            </div>
          )}
        </Panel>
        <TwoFactorPanel enabled={!!(user as { twoFactorEnabled?: boolean } | undefined)?.twoFactorEnabled} locked={demo} />
      </Grid>
    </PageFrame>
  );
}
