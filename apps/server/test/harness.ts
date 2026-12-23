import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/*
 * Starts a real Cortex server from source (tsx) on a free port with a
 * throwaway data directory, so tests exercise the whole request chain.
 */

const SERVER_DIR = resolve(import.meta.dirname, "..");

/*
 * A free port below Linux's ephemeral range (32768+), so it can't be the one
 * a fake server in another test file gets from listen(0). Test files run in
 * parallel, so a clash is still possible: startServer retries on one.
 */
function freePort(): Promise<number> {
  const tryPort = (port: number) =>
    new Promise<boolean>((ok) => {
      const s = createServer();
      s.once("error", () => ok(false));
      s.listen(port, "127.0.0.1", () => s.close(() => ok(true)));
    });
  return (async () => {
    for (;;) {
      const port = 10_000 + Math.floor(Math.random() * 20_000);
      if (await tryPort(port)) return port;
    }
  })();
}

export interface TestServer {
  base: string;
  port: number;
  dataDir: string;
  /** Stops the server; its data directory is removed unless `keepData` (or it was passed in). */
  stop(opts?: { keepData?: boolean }): Promise<void>;
}

export async function startServer(env: Record<string, string> = {}, keepDataDir?: string): Promise<TestServer> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await startOnce(env, keepDataDir);
    } catch (e) {
      if (attempt >= 3 || !String((e as Error).message).includes("EADDRINUSE")) throw e;
    }
  }
}

async function startOnce(env: Record<string, string>, keepDataDir?: string): Promise<TestServer> {
  const port = await freePort();
  const dataDir = keepDataDir ?? mkdtempSync(join(tmpdir(), "cortex-test-"));
  const child: ChildProcess = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: SERVER_DIR,
    env: { ...process.env, NODE_ENV: "test", DATA_DIR: dataDir, PORT: String(port), CORTEX_URL: "", DEMO_EMAILS: "", TRUSTED_IP_HEADER: "", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout?.on("data", (d) => (log += d));
  child.stderr?.on("data", (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  for (;;) {
    if (child.exitCode !== null) throw new Error(`server exited:\n${log}`);
    try {
      if ((await fetch(base + "/api/health")).ok) break;
    } catch {}
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`server didn't start:\n${log}`);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return {
    base,
    port,
    dataDir,
    async stop(opts) {
      if (child.exitCode === null) {
        const gone = new Promise((r) => child.once("exit", r));
        child.kill();
        await gone;
      }
      if (!keepDataDir && !opts?.keepData) rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

/** Signs up (the first account becomes admin) and returns the session cookie. */
export async function signUp(base: string, email: string, password: string, name = email.split("@")[0]): Promise<string> {
  const res = await fetch(base + "/api/auth/sign-up/email", {
    method: "POST",
    headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify({ email, password, name }),
  });
  if (!res.ok) throw new Error(`sign-up ${res.status}: ${await res.text()}`);
  return cookieOf(res);
}

export async function signIn(base: string, email: string, password: string): Promise<string> {
  const res = await fetch(base + "/api/auth/sign-in/email", {
    method: "POST",
    headers: { origin: base, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`sign-in ${res.status}: ${await res.text()}`);
  return cookieOf(res);
}

/** Admin adds an account (Settings → Users). */
export async function createUser(base: string, adminCookie: string, email: string, password: string, role = "user"): Promise<void> {
  const res = await fetch(base + "/api/auth/admin/create-user", {
    method: "POST",
    headers: { origin: base, "content-type": "application/json", cookie: adminCookie },
    body: JSON.stringify({ email, password, name: email.split("@")[0], role }),
  });
  if (!res.ok) throw new Error(`create-user ${res.status}: ${await res.text()}`);
}

/** JSON request helper. */
export async function req(base: string, method: string, path: string, opts: { cookie?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.cookie) {
    headers.cookie = opts.cookie;
    headers.origin ??= base;
  }
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

/** A request with a chosen Host header (fetch won't set one). */
export function rawRequest(base: string, method: string, path: string, headers: Record<string, string>, body?: string): Promise<{ status: number; json: any }> {
  const { request } = require("node:http") as typeof import("node:http");
  const u = new URL(base);
  return new Promise((ok, fail) => {
    const r = request({ host: u.hostname, port: u.port, method, path, headers }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => {
        let json: any = null;
        try {
          json = JSON.parse(text);
        } catch {}
        ok({ status: res.statusCode ?? 0, json });
      });
    });
    r.on("error", fail);
    if (body) r.write(body);
    r.end();
  });
}
