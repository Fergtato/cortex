import { forUser, type ServerContext } from "@cortex/core/server";
import { refreshItem, T } from "./service";

/*
 * Reads the pages behind imported links (title, picture, kind) in the
 * background, so a dump of hundreds is saved at once and fills in as it
 * goes. The queue is the database: `read_state` "waiting" is cleared once a
 * link has been read, or couldn't be (it stays a plain card, and "Read the
 * link again" is there). Public addresses only, for everyone.
 */

const AT_ONCE = 3;

export function createReader(ctx: ServerContext) {
  const running = new Set<string>();

  async function pump(uid: string): Promise<void> {
    if (running.has(uid)) return;
    running.add(uid);
    try {
      for (;;) {
        const next = (await forUser(ctx.db, uid).selectFrom(T.items).select("id").where("read_state", "=", "waiting").orderBy("created_at").limit(AT_ONCE).execute()) as { id: string }[];
        if (!next.length) break;
        await ctx.asUser(uid, () => ctx.publicOnly(() => Promise.all(next.map((r) => readOne(uid, r.id)))));
      }
    } catch (e) {
      console.error("[bookmarks] reading links:", e);
    } finally {
      running.delete(uid);
    }
  }

  async function readOne(uid: string, id: string) {
    try {
      await refreshItem(ctx, uid, id);
    } catch {
      /* deleted meanwhile, or an address that isn't allowed: leave the plain card */
    }
    await forUser(ctx.db, uid).updateTable(T.items).set({ read_state: null }).where("id", "=", id).execute();
  }

  return {
    kick: (uid: string) => void pump(uid),
    /** Carries on with everyone's unread links (at boot, and as a safety net). */
    async resume() {
      const users = (await ctx.db.selectFrom(T.items).select("user_id").distinct().where("read_state", "=", "waiting").execute()) as any[];
      for (const u of users) void pump(u.user_id);
    },
  };
}

export type Reader = ReturnType<typeof createReader>;
