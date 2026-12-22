import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { uses12Hour, api, PageFrame, useDialog } from "@cortex/core";
import { dateLocale, Badge, Button, Grid, Input, Panel, Segmented } from "@cortex/ui";
import { authClient } from "../auth";

interface AdminUser {
  id: string;
  name: string;
  email: string;
  role?: string | null;
  createdAt: string | Date;
}

/** Admin only: invite-style account creation (public sign-up is closed on self-host). */
export function UserSettingsPanel() {
  const qc = useQueryClient();
  const dialog = useDialog();
  const me = authClient.useSession().data?.user.id;
  const users = useQuery({
    queryKey: ["admin", "users"],
    queryFn: async () => {
      const r = await authClient.admin.listUsers({ query: { limit: 200, sortBy: "createdAt" } });
      if (r.error) throw new Error(r.error.message);
      return r.data.users as AdminUser[];
    },
  });

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<"user" | "admin">("user");
  const [error, setError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: async () => {
      const r = await authClient.admin.createUser({ name: name || email.split("@")[0], email, password, role });
      if (r.error) throw new Error(r.error.message);
    },
    onSuccess: () => {
      setName("");
      setEmail("");
      setPassword("");
      setError(null);
      void qc.invalidateQueries({ queryKey: ["admin", "users"] });
    },
    onError: (e) => setError(e.message),
  });

  const remove = async (u: AdminUser) => {
    const ok = await dialog.confirm(`Delete ${u.email}? Their account is removed and they are signed out.`, {
      confirmLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    const r = await authClient.admin.removeUser({ userId: u.id });
    if (r.error) setError(r.error.message ?? "Could not delete user");
    void qc.invalidateQueries({ queryKey: ["admin", "users"] });
  };

  return (
    <PageFrame crumbs={["Settings", "Users"]} title="Users" subtitle="Sign-up is closed. Create accounts here and share the password with the person.">
      <Grid>
        <Panel span={8} label="Accounts" meta={users.data ? `${users.data.length}` : undefined} flush>
          <ul className="settings-list">
            {users.data?.map((u) => (
              <li key={u.id}>
                <span className="settings-list__label">
                  {u.name} <span className="settings-muted">{u.email}</span>
                </span>
                {u.role === "admin" && <Badge tone="accent">Admin</Badge>}
                {u.id === me ? (
                  <Badge>You</Badge>
                ) : (
                  <Button size="sm" variant="ghost" icon="x" aria-label={`Delete ${u.email}`} onClick={() => remove(u)} />
                )}
              </li>
            ))}
            {users.isError && <li className="settings-error">{String(users.error)}</li>}
          </ul>
        </Panel>
        <Panel span={4} label="Add person">
          <form
            className="settings-stack"
            onSubmit={(e) => {
              e.preventDefault();
              create.mutate();
            }}
          >
            <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} />
            <Input label="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            <Input label="Password" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} hint="They can change it in Settings, Account" />
            <Segmented size="sm" aria-label="Role" options={["user", "admin"]} value={role} onChange={(v) => setRole(v as "user" | "admin")} />
            {error && <p className="settings-error">{error}</p>}
            <div>
              <Button type="submit" variant="primary" disabled={create.isPending}>
                Create account
              </Button>
            </div>
          </form>
        </Panel>
        <DemoPanel />
      </Grid>
    </PageFrame>
  );
}

interface DemoAccount {
  email: string;
  exists: boolean;
  snapshotAt: string | null;
  lastReset: string | null;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(dateLocale(), { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", hour12: uses12Hour() }) : "Never");

/** Demo accounts (DEMO_EMAILS): save the data they reset to each night, or reset now. Hidden when none are set. */
function DemoPanel() {
  const qc = useQueryClient();
  const dialog = useDialog();
  const demo = useQuery({ queryKey: ["admin", "demo"], queryFn: () => api<{ accounts: DemoAccount[]; resetHour: number }>("/demo") });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const act = useMutation({
    mutationFn: ({ email, what }: { email: string; what: "snapshot" | "reset" }) => api(`/demo/${what}`, { method: "POST", json: { email } }),
    onSuccess: (_r, v) => {
      setMsg({ ok: true, text: v.what === "snapshot" ? "Snapshot saved." : "Demo account reset." });
      void qc.invalidateQueries({ queryKey: ["admin", "demo"] });
    },
    onError: (e) => setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) }),
  });
  if (!demo.data?.accounts.length) return null;
  return (
    <Panel span={12} label="Demo accounts" meta={`Resets daily at ${String(demo.data.resetHour).padStart(2, "0")}:00`}>
      <div className="settings-stack">
        <p className="settings-muted">
          Shared logins for visitors: no connections, proxy or AI, a 50 MB file limit, and account details locked. Every night the account goes back to its snapshot.
        </p>
        {demo.data.accounts.map((a) => (
          <div key={a.email} className="settings-row settings-demo">
            <strong>{a.email}</strong>
            {!a.exists && <Badge tone="negative">No account yet</Badge>}
            <span className="settings-muted">Snapshot: {when(a.snapshotAt)}</span>
            <span className="settings-muted">Last reset: {when(a.lastReset)}</span>
            <Button
              variant="secondary"
              size="sm"
              disabled={!a.exists || act.isPending}
              onClick={async () => {
                if (a.snapshotAt && !(await dialog.confirm("Replace the snapshot? The demo account will reset to how it looks right now.", { confirmLabel: "Replace" }))) return;
                act.mutate({ email: a.email, what: "snapshot" });
              }}
            >
              Save snapshot
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!a.snapshotAt || act.isPending}
              onClick={async () => {
                if (await dialog.confirm("Reset the demo account now? Anything visitors changed since the snapshot is removed.", { confirmLabel: "Reset", danger: true })) act.mutate({ email: a.email, what: "reset" });
              }}
            >
              Reset now
            </Button>
          </div>
        ))}
        {msg && <p className={msg.ok ? "settings-ok" : "settings-error"}>{msg.text}</p>}
      </div>
    </Panel>
  );
}
