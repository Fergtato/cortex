import Database from "better-sqlite3";
import { join } from "node:path";
import { newSecret } from "../src/api/tokens";

/* Test-only direct database access (the server keeps running; SQLite WAL allows it). */

export const openDb = (dataDir: string) => {
  const db = new Database(join(dataDir, "cortex.db"));
  db.pragma("busy_timeout = 5000");
  return db;
};

export interface TokenOverrides {
  scopes?: Record<string, "read" | "write">;
  allow_delete?: number;
  rate_per_min?: number;
  expires_at?: string | null;
  disabled?: number;
  name?: string;
}

/** Inserts a token for the account with that email and returns the secret and its id. */
export function insertToken(dataDir: string, email: string, o: TokenOverrides = {}): { token: string; id: string } {
  const db = openDb(dataDir);
  try {
    const user = db.prepare("SELECT id FROM user WHERE email = ?").get(email) as { id: string };
    const s = newSecret();
    const id = "t" + Math.random().toString(36).slice(2, 12);
    db.prepare(
      "INSERT INTO api_tokens (id, user_id, name, hash, hint, scopes, allow_delete, rate_per_min, expires_at, disabled, created_at, request_count) VALUES (?,?,?,?,?,?,?,?,?,?,?,0)",
    ).run(id, user.id, o.name ?? "Test", s.hash, s.hint, JSON.stringify(o.scopes ?? {}), o.allow_delete ?? 0, o.rate_per_min ?? 60, o.expires_at ?? null, o.disabled ?? 0, new Date().toISOString());
    return { token: s.token, id };
  } finally {
    db.close();
  }
}

export function sql(dataDir: string, query: string, ...args: unknown[]) {
  const db = openDb(dataDir);
  try {
    const st = db.prepare(query);
    return st.reader ? st.all(...args) : st.run(...args);
  } finally {
    db.close();
  }
}
