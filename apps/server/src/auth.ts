import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { admin, twoFactor } from "better-auth/plugins";
import type { Kysely } from "kysely";
import { config } from "./config";
import type { Dialect } from "./db";
import { isDemoEmail } from "./security";

/** Account changes a shared demo login must not make (it would lock the next visitor out). */
const DEMO_LOCKED = [
  "/change-password",
  "/change-email",
  "/update-user",
  "/delete-user",
  "/set-password",
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/two-factor/enable",
  "/two-factor/disable",
  "/two-factor/generate-backup-codes",
];

/** Tighter limits where passwords and codes are guessed. Per visitor IP, per minute. */
const strict = (max: number) => ({ window: 60, max });
const RATE_RULES = {
  "/sign-in/email": strict(5),
  "/sign-up/email": strict(3),
  "/change-password": strict(5),
  "/two-factor/verify-totp": strict(5),
  "/two-factor/verify-backup-code": strict(5),
  "/two-factor/verify-otp": strict(5),
  "/two-factor/enable": strict(5),
  "/two-factor/disable": strict(5),
};

/** Number of accounts on this instance (Better Auth's `user` table). */
export async function countUsers(db: Kysely<any>): Promise<number> {
  const row = await db.selectFrom("user").select((eb) => eb.fn.countAll().as("n")).executeTakeFirst();
  return Number(row?.n ?? 0);
}

/**
 * Accounts and sessions. Self-host default: the first sign-up creates the
 * admin, after which public sign-up is closed and the admin adds people from
 * Settings (admin plugin `createUser`). `ALLOW_SIGNUP=true` opens it (hosted).
 */
export function createAuth(db: Kysely<any>, dialect: Dialect) {
  return betterAuth({
    database: { db, type: dialect },
    secret: config.secret,
    baseURL: config.publicUrl,
    basePath: "/api/auth",
    // With no public URL configured (LAN install), accept the origin the request was made to.
    trustedOrigins: config.publicUrl
      ? [config.publicUrl]
      : (request) => (request ? [new URL(request.url).origin] : []),
    emailAndPassword: { enabled: true, minPasswordLength: 8, maxPasswordLength: 128 },
    // Behind a proxy the limiter must key on the header the proxy controls (TRUSTED_IP_HEADER),
    // or every visitor shares the proxy's address, or spoofs x-forwarded-for.
    rateLimit: { enabled: true, storage: "memory", window: 60, max: 120, customRules: RATE_RULES },
    // migrateAuth() brings the schema up to date before the server listens, so
    // the startup check would only log a scary (false) mismatch on first boot.
    advanced: {
      database: { validateSchema: false },
      // Secure cookies only over HTTPS. Better Auth turns them on whenever NODE_ENV=production (the
      // Docker image), but browsers drop Secure cookies on plain http (except localhost), so a phone
      // opening http://192.168.x.x:8080 could sign in and immediately look signed out again.
      useSecureCookies: config.publicUrl?.startsWith("https://") ?? false,
      ...(config.trustedIpHeader ? { ipAddress: { ipAddressHeaders: [config.trustedIpHeader] } } : {}),
    },
    // Two-factor sign-in is optional per account (Settings → Account).
    plugins: [admin({ bannedUserMessage: "This account is turned off. Ask the admin." }), twoFactor({ issuer: "Cortex" })],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path === "/sign-up/email") {
          const users = await countUsers(db);
          // The first account becomes admin, so it can only be made from the local network, never
          // through the public tunnel (a fresh instance would otherwise go to whoever finds it first).
          if (users === 0 && ctx.headers?.get(config.trustedIpHeader ?? "cf-connecting-ip")) {
            throw new APIError("FORBIDDEN", { message: "Create the admin account from your local network first." });
          }
          if (users > 0 && !config.allowSignup) {
            throw new APIError("FORBIDDEN", { message: "Sign-up is closed. Ask the admin for an account." });
          }
          return;
        }
        if (config.demoEmails.size && DEMO_LOCKED.includes(ctx.path)) {
          const session = await getSessionFromCtx(ctx);
          if (session && isDemoEmail(session.user.email)) {
            throw new APIError("FORBIDDEN", { message: "This can't be changed on the demo account." });
          }
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if ((await countUsers(db)) === 0) return { data: { ...user, role: "admin" } };
            return { data: user };
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

export async function migrateAuth(auth: Auth): Promise<void> {
  const { runMigrations, toBeCreated, toBeAdded } = await getMigrations(auth.options);
  if (toBeCreated.length || toBeAdded.length) {
    console.log(`[migrate] auth: ${toBeCreated.map((t) => t.table).join(", ") || "columns"}`);
    await runMigrations();
  }
}
