import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { EXCLUDED } from "../src/backups";
import { insertToken, openDb, sql } from "./db";
import { createUser, req, signUp, startServer, type TestServer } from "./harness";

const A = "owner@example.test";
const B = "other@example.test";
let s: TestServer;
let a: string;
let b: string;
before(async () => {
  s = await startServer();
  a = await signUp(s.base, A, "owner-pass-123456");
  await createUser(s.base, a, B, "other-pass-123456");
  const r = await fetch(`${s.base}/api/auth/sign-in/email`, { method: "POST", headers: { origin: s.base, "content-type": "application/json" }, body: JSON.stringify({ email: B, password: "other-pass-123456" }) });
  b = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
});
after(() => s.stop());

const call = (cookie: string, method: string, path: string, body?: unknown) => req(s.base, method, `/api${path}`, { cookie, body });
const project = async (cookie: string, name: string) => (await call(cookie, "POST", "/projects/projects", { name })).json;
const names = async (cookie: string) => (await call(cookie, "GET", "/projects/all")).json.projects.map((p: any) => p.name).sort();
const download = async (cookie: string, id: string) => Buffer.from(await (await fetch(`${s.base}/api/backups/${id}/file`, { headers: { cookie } })).arrayBuffer());
const upload = (cookie: string, file: Buffer) => fetch(`${s.base}/api/backups/upload`, { method: "POST", headers: { cookie, origin: s.base, "content-type": "application/octet-stream" }, body: new Uint8Array(file) });

test("every table that holds a secret is left out", () => {
  const db = openDb(s.dataDir);
  try {
    for (const { name } of db.prepare("select name from sqlite_master where type = 'table'").all() as { name: string }[]) {
      const cols = (db.prepare(`pragma table_info(${name})`).all() as { name: string }[]).map((c) => c.name);
      // hook_secret is encrypted and only works on this server; the backup never leaves out a flow.
      const secret = cols.filter((c) => /secret|token|api_key|password|^hash$/.test(c) && c !== "hook_secret");
      if (cols.includes("user_id") && secret.length) assert.ok(EXCLUDED.has(name), `${name} has ${secret}: add it to EXCLUDED`);
    }
  } finally {
    db.close();
  }
});

test("make, change, restore: only this person's data goes back, and the restore can be undone", async () => {
  await project(a, "Shed");
  await project(b, "Theirs");
  const made = await call(a, "POST", "/backups");
  assert.equal(made.status, 201, made.text);
  const shed = (await call(a, "GET", "/projects/all")).json.projects[0];
  await call(a, "DELETE", `/projects/projects/${shed.id}`);
  await project(a, "Later");
  await project(b, "Theirs too");
  const token = insertToken(s.dataDir, A, { scopes: { projects: "read" } }).token;

  assert.equal((await call(b, "POST", `/backups/${made.json.id}/restore`)).status, 404, "someone else's backup");
  const r = await call(a, "POST", `/backups/${made.json.id}/restore`);
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(await names(a), ["Shed"]);
  assert.deepEqual(await names(b), ["Theirs", "Theirs too"]);
  assert.equal((await req(s.base, "GET", "/api/v1/projects", { token })).status, 200, "tokens still work");

  const before = (await call(a, "GET", "/backups")).json.items.find((x: any) => x.kind === "before");
  assert.equal((await call(a, "POST", `/backups/${before.id}/restore`)).status, 200);
  assert.deepEqual(await names(a), ["Later"], "undone");
});

test("a restore keeps what was hidden from AI since", async () => {
  const p = await project(a, "Secret");
  const made = await call(a, "POST", "/backups");
  await call(a, "PUT", "/private", { app: "projects", id: p.id, hidden: true });
  await call(a, "POST", `/backups/${made.json.id}/restore`);
  assert.deepEqual((await call(a, "GET", "/private")).json.items, [{ app: "projects", id: p.id }]);
});

test("a downloaded file goes back in, but not a changed one or another person's", async () => {
  const made = (await call(a, "POST", "/backups")).json;
  const file = await download(a, made.id);
  await call(a, "DELETE", `/backups/${made.id}`);
  assert.equal((await call(a, "POST", `/backups/${made.id}/restore`)).status, 404);
  const up = await upload(a, file);
  assert.equal(up.status, 201);
  assert.equal((await call(a, "POST", `/backups/${((await up.json()) as any).id}/restore`)).status, 200);
  assert.equal((await upload(b, file)).status, 400);
  const bad = Buffer.from(file);
  bad[bad.length - 9] ^= 1;
  assert.equal((await upload(a, bad)).status, 400);
  assert.equal((await upload(a, Buffer.from("{}"))).status, 400);
});

test("the schedule keeps the newest few", async () => {
  assert.equal((await call(a, "PUT", "/backups/schedule", { every: "hourly", keep: 3 })).status, 400);
  const r = await call(a, "PUT", "/backups/schedule", { every: "daily", keep: 2 });
  assert.equal(r.json.schedule.every, "daily");
  const uid = (sql(s.dataDir, "select id from user where email = ?", A) as { id: string }[])[0].id;
  for (const d of ["01", "02", "03"]) sql(s.dataDir, "insert into backups (id, user_id, kind, size, items, created_at) values (?,?,?,?,?,?)", `x${d}`, uid, "auto", 1, 1, `2026-01-${d}T00:00:00.000Z`);
  const autos = (await call(a, "PUT", "/backups/schedule", { every: "daily", keep: 2 })).json.items.filter((x: any) => x.kind === "auto").map((x: any) => x.id);
  assert.deepEqual(autos, ["x03", "x02"]);
});
