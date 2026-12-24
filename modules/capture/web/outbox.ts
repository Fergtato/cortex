/*
 * The device outbox: a capture is written here first, then sent. It leaves
 * only once the server has it, so a capture made with no signal waits on
 * the device. Each draft keeps the id it was given, and the server's add
 * returns the existing capture for a known id, so a retry after a lost
 * response never saves twice. Plain functions over a key-value store (no
 * React, no window) so it can be tested.
 */

export interface Draft {
  id: string;
  text: string;
  createdAt: string;
}

export interface KeyValue {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

export interface Outbox {
  /** Trims; throws on empty text. */
  add(text: string): Draft;
  /** Oldest first. */
  list(): Draft[];
  remove(id: string): void;
  clear(): void;
  /** Sends each draft in order; removes it once `send` resolves; stops at the first rejection and returns how many were sent. */
  flush(send: (d: Draft) => Promise<void>): Promise<number>;
}

export const outboxKey = (userId: string) => `cortex.capture.outbox.${userId}`;

const isDraft = (d: any): d is Draft => !!d && typeof d.id === "string" && typeof d.text === "string" && typeof d.createdAt === "string";

const running = new Map<string, Promise<number>>();

export function createOutbox(store: KeyValue, userId: string, makeId: () => string, now: () => string): Outbox {
  const key = outboxKey(userId);
  const read = (): Draft[] => {
    try {
      const v = JSON.parse(store.getItem(key) ?? "[]");
      return Array.isArray(v) ? v.filter(isDraft) : [];
    } catch {
      return [];
    }
  };
  const write = (all: Draft[]) => {
    if (all.length) store.setItem(key, JSON.stringify(all));
    else store.removeItem(key);
  };
  const remove = (id: string) => write(read().filter((d) => d.id !== id));

  return {
    add(text) {
      const t = text.trim();
      if (!t) throw new Error("Write something first");
      const d: Draft = { id: makeId(), text: t, createdAt: now() };
      write([...read(), d]);
      return d;
    },
    list: read,
    remove,
    clear: () => store.removeItem(key),
    flush(send) {
      const cur = running.get(key);
      if (cur) return cur;
      const run = (async () => {
        let sent = 0;
        try {
          for (const d of read()) {
            try {
              await send(d);
            } catch {
              break;
            }
            remove(d.id);
            sent++;
          }
        } finally {
          running.delete(key);
        }
        return sent;
      })();
      running.set(key, run);
      return run;
    },
  };
}
