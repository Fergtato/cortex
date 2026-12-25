import { statfs } from "node:fs/promises";
import type { Kysely } from "kysely";
import { forUser, type ServerContext } from "@cortex/core/server";
import { copyModes, DOWNLOAD_PACES, VIDEOS_PER_BATCH, type DownloadPace, type DownloadPlan, type StorageUse } from "../shared/types";
import { readGallery, setCopy, T } from "./service";

/*
 * The download schedule: collections marked "download" get local copies a
 * batch at a time (say 60 every 15 minutes), so thousands of pins arrive
 * over a day or two instead of all at once. A batch is queued only when the
 * last one has finished, and failures aren't retried on their own (Retry
 * failed). The copier (copies.ts) does the downloading, one at a time.
 */

const now = () => new Date().toISOString();
const DEFAULT: DownloadPace = "steady";
const paceOf = (batch: number, every: number): DownloadPace => DOWNLOAD_PACES.find((p) => p.batch === batch && p.everyMinutes === every)?.id ?? DEFAULT;

async function planRow(db: Kysely<any>, uid: string) {
  return ((await forUser(db, uid).selectFrom(T.downloads).selectAll().executeTakeFirst()) as any) ?? null;
}

/** Items in collections marked for download (a marked collection includes its sub-collections). */
async function candidates(db: Kysely<any>, uid: string): Promise<any[]> {
  const u = forUser(db, uid);
  const cats = (await u.selectFrom(T.categories).select(["id", "parent_id", "download"]).execute()) as any[];
  const marked = new Set(cats.filter((c) => Number(c.download)).map((c) => c.id));
  for (const c of cats) if (c.parent_id && marked.has(c.parent_id)) marked.add(c.id);
  if (!marked.size) return [];
  const links = (await u.selectFrom(T.itemCategories).select("item_id").where("category_id", "in", [...marked]).execute()) as any[];
  const ids = [...new Set(links.map((l) => l.item_id as string))];
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += 500) {
    out.push(...((await u.selectFrom(T.items).select(["id", "kind", "url", "image", "status", "copy_status", "created_at"]).where("id", "in", ids.slice(i, i + 500)).execute()) as any[]));
  }
  return out.filter((r) => r.status !== "archived");
}

export async function getPlan(db: Kysely<any>, uid: string, video: boolean): Promise<DownloadPlan> {
  const row = await planRow(db, uid);
  const items = await candidates(db, uid);
  const pace = row ? paceOf(Number(row.batch), Number(row.every_minutes)) : DEFAULT;
  const p = DOWNLOAD_PACES.find((x) => x.id === pace)!;
  const copyable = items.filter((r) => r.copy_status || copyModes({ kind: r.kind, url: r.url ?? "", image: r.image ?? null }, video).length);
  const enabled = !!Number(row?.enabled);
  const last = row?.last_run_at ?? null;
  return {
    enabled,
    pace,
    batch: p.batch,
    everyMinutes: p.everyMinutes,
    lastRunAt: last,
    nextRunAt: enabled ? (last ? new Date(Date.parse(last) + p.everyMinutes * 60_000).toISOString() : now()) : null,
    total: copyable.length,
    done: copyable.filter((r) => r.copy_status === "done").length,
    waiting: copyable.filter((r) => !r.copy_status).length,
    inFlight: copyable.filter((r) => r.copy_status === "queued" || r.copy_status === "saving").length,
    failed: copyable.filter((r) => r.copy_status === "failed").length,
  };
}

export async function setPlan(db: Kysely<any>, uid: string, enabled: boolean, pace: DownloadPace) {
  const p = DOWNLOAD_PACES.find((x) => x.id === pace) ?? DOWNLOAD_PACES[1];
  const cur = await planRow(db, uid);
  const fields = { enabled: enabled ? 1 : 0, batch: p.batch, every_minutes: p.everyMinutes, updated_at: now() };
  if (cur) await forUser(db, uid).updateTable(T.downloads).set(fields).execute();
  else await forUser(db, uid).insertInto(T.downloads, { ...fields, last_run_at: null }).execute();
}

/**
 * Queues the next batch: newest first, at most VIDEOS_PER_BATCH videos.
 * Nothing happens while the last batch is still going. Returns how many it queued.
 */
export async function runBatch(ctx: ServerContext, uid: string, video: boolean, kick: (uid: string) => void): Promise<number> {
  const items = await candidates(ctx.db, uid);
  if (items.some((r) => r.copy_status === "queued" || r.copy_status === "saving")) return 0;
  const row = await planRow(ctx.db, uid);
  const p = DOWNLOAD_PACES.find((x) => x.id === (row ? paceOf(Number(row.batch), Number(row.every_minutes)) : DEFAULT))!;
  const waiting = items.filter((r) => !r.copy_status).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  let videos = 0;
  let queued = 0;
  const t = Date.now();
  for (const r of waiting) {
    if (queued >= p.batch) break;
    const mode = copyModes({ kind: r.kind, url: r.url ?? "", image: r.image ?? null }, video)[0];
    if (!mode) continue;
    if (mode === "video" && videos >= VIDEOS_PER_BATCH) continue;
    if (mode === "video") videos++;
    // copy_at orders the copier's queue
    await setCopy(ctx.db, uid, r.id, { mode, status: "queued", file: null, error: null, progress: null, size: null, at: new Date(t + queued).toISOString() });
    queued++;
  }
  if (row) await forUser(ctx.db, uid).updateTable(T.downloads).set({ last_run_at: now() }).execute();
  if (queued) kick(uid);
  return queued;
}

/** The five-minute job: a batch for everyone whose next run is due. */
export async function runDue(ctx: ServerContext, video: (uid: string) => Promise<boolean>, kick: (uid: string) => void) {
  const rows = (await ctx.db.selectFrom(T.downloads).selectAll().where("enabled", "=", 1).execute()) as any[];
  for (const r of rows) {
    const due = !r.last_run_at || Date.parse(r.last_run_at) + Number(r.every_minutes) * 60_000 - 30_000 <= Date.now();
    if (!due) continue;
    await runBatch(ctx, r.user_id, await video(r.user_id), kick).catch((e) => console.error("[bookmarks] download batch:", e));
  }
}

/** Puts failed copies in marked collections back in line for the next batch. */
export async function retryFailed(db: Kysely<any>, uid: string): Promise<number> {
  const ids = (await candidates(db, uid)).filter((r) => r.copy_status === "failed").map((r) => r.id as string);
  for (let i = 0; i < ids.length; i += 400) {
    await forUser(db, uid)
      .updateTable(T.items)
      .set({ copy_mode: null, copy_status: null, copy_error: null, copy_progress: null })
      .where("id", "in", ids.slice(i, i + 400))
      .execute();
  }
  return ids.length;
}

/* ------------------------------------------------------------ storage */

const refId = (v: unknown) => (typeof v === "string" && v.startsWith("cortex-file:") ? v.slice(12) : null);

/** What Bookmarks keeps on disk for a person, from the files table (so it's exact, not estimated). */
export async function storage(ctx: ServerContext, uid: string): Promise<StorageUse> {
  const u = forUser(ctx.db, uid);
  const rows = (await u.selectFrom(T.items).select(["image", "gallery", "favicon", "copy_file", "copy_mode", "copy_status", "copy_size"]).execute()) as any[];
  const copyIds = new Set<string>();
  const previewIds = new Set<string>();
  let pages = 0;
  let copiesCount = 0;
  for (const r of rows) {
    const c = refId(r.copy_file);
    if (c) copyIds.add(c);
    if (r.copy_status === "done") copiesCount++;
    if (r.copy_mode === "page" && r.copy_status === "done") pages += Number(r.copy_size ?? 0);
    for (const v of [r.image, r.favicon, ...readGallery(r.gallery).map((g) => g.image)]) {
      const id = refId(v);
      if (id) previewIds.add(id);
    }
  }
  for (const id of copyIds) previewIds.delete(id);
  const sizeOf = async (ids: Set<string>) => {
    const list = [...ids];
    let total = 0;
    for (let i = 0; i < list.length; i += 500) {
      const r: any = await u
        .selectFrom("files")
        .select((eb) => eb.fn.sum<number>("size").as("n"))
        .where("id", "in", list.slice(i, i + 500))
        .executeTakeFirst();
      total += Number(r?.n ?? 0);
    }
    return total;
  };
  const [previews, copyFiles, all] = await Promise.all([sizeOf(previewIds), sizeOf(copyIds), u.selectFrom("files").select((eb) => eb.fn.sum<number>("size").as("n")).executeTakeFirst() as Promise<any>]);
  let diskFree: number | null = null;
  try {
    const s = await statfs(ctx.dataDir);
    diskFree = Number(s.bavail) * Number(s.bsize);
  } catch {
    /* not every platform can say */
  }
  const copies = copyFiles + pages;
  return { previews, copies, total: previews + copies, copiesCount, account: Number(all?.n ?? 0), diskFree };
}
