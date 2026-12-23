import { forUser, type ServerContext } from "@cortex/core/server";
import { hostOf } from "../shared/types";
import { parse, readMeta, readable, serialize, textToHtml } from "./html";
import { EXT } from "./images";
import { getContent, itemRow, putContent, setCopy, T } from "./service";
import { decodeHtml, fetchImage, get, largerImage } from "./unfurl";
import { downloadVideo, findTools, VideoError } from "./ytdlp";

/*
 * Local copies run in the background, one at a time per person (two video
 * downloads at once across the server). The queue is the database: an item
 * with copy_status "queued" waits its turn, so a restart picks up where it
 * left off. Each job runs inside ctx.asUser (the person's demo limits) and
 * ctx.publicOnly: copies fetch public addresses only, for everyone, like
 * yt-dlp's proxy.
 */

const PAGE_IMAGES = 40;
const PAGE_IMAGE_BYTES = 40 * 1024 * 1024;
const VIDEO_SLOTS = 2;

export function createCopier(ctx: ServerContext) {
  const running = new Set<string>();
  let videoBusy = 0;
  const videoWaiters: (() => void)[] = [];
  const videoSlot = async () => {
    while (videoBusy >= VIDEO_SLOTS) await new Promise<void>((r) => videoWaiters.push(r));
    videoBusy++;
    return () => {
      videoBusy--;
      videoWaiters.shift()?.();
    };
  };

  /** Works through one person's queued copies, oldest first. */
  async function pump(uid: string): Promise<void> {
    if (running.has(uid)) return;
    running.add(uid);
    try {
      for (let guard = 0; guard < 1000; guard++) {
        const next: any = await forUser(ctx.db, uid).selectFrom(T.items).select(["id"]).where("copy_status", "=", "queued").orderBy("copy_at").executeTakeFirst();
        if (!next) break;
        // Public addresses only, for everyone: a page or picture address comes from a site, not the person.
        await ctx.asUser(uid, () => ctx.publicOnly(() => runOne(uid, next.id)));
      }
    } catch (e) {
      console.error("[bookmarks] copy queue:", e);
    } finally {
      running.delete(uid);
    }
  }

  async function runOne(uid: string, id: string): Promise<void> {
    const r = await itemRow(ctx.db, uid, id);
    if (!r || r.copy_status !== "queued") return;
    await setCopy(ctx.db, uid, id, { status: "saving", progress: null, error: null });
    try {
      let result: { file: string | null; size: number };
      if (r.copy_mode === "video") result = await saveVideo(uid, r);
      else if (r.copy_mode === "image") result = await saveImage(uid, r);
      else result = await savePage(uid, r);
      // the item may have been deleted while it saved
      if (await itemRow(ctx.db, uid, id)) {
        await setCopy(ctx.db, uid, id, { status: "done", file: result.file, size: result.size, progress: 1, error: null, at: new Date().toISOString() });
        await localisePreview(uid, r, result.file).catch(() => {});
      }
    } catch (e) {
      const msg = e instanceof VideoError || e instanceof CopyError ? e.message : /quota|demo/i.test(String((e as Error)?.message)) ? String((e as Error).message) : "Couldn't save a copy.";
      if (!(e instanceof VideoError || e instanceof CopyError)) console.error(`[bookmarks] copy ${id}:`, e);
      await setCopy(ctx.db, uid, id, { status: "failed", error: msg.slice(0, 300), progress: null }).catch(() => {});
    }
  }

  /**
   * Imported pins show a preview from Pinterest's servers; once there's a
   * local copy the preview becomes local too (the copied picture itself, or
   * the cover kept alongside a video), so the library survives the pin going.
   */
  async function localisePreview(uid: string, r: any, file: string | null) {
    if (!r.image || !/^https?:\/\//.test(r.image)) return;
    let ref: string | null = r.copy_mode === "image" && file ? file : null;
    if (!ref) {
      const got = await fetchImage(ctx, r.image, r.url || undefined);
      if (!got) return;
      ref = `cortex-file:${await ctx.files.save(uid, got.bytes, `preview.${EXT[got.info.type]}`, got.info.type)}`;
    }
    await forUser(ctx.db, uid).updateTable(T.items).set({ image: ref }).where("id", "=", r.id).execute();
  }

  async function saveVideo(uid: string, r: any) {
    const release = await videoSlot();
    try {
      let last = 0;
      const video = await downloadVideo(r.url, await ctx.publicProxy(), (share) => {
        const t = Date.now();
        if (share === null || t - last < 1000) return;
        last = t;
        void setCopy(ctx.db, uid, r.id, { progress: Math.round(share * 1000) / 1000 }).catch(() => {});
      });
      const name = `${String(r.title || "video").replace(/[^\w\- ]+/g, "").trim().slice(0, 80) || "video"}.${video.ext}`;
      const id = await ctx.files.save(uid, video.bytes, name, video.type);
      return { file: `cortex-file:${id}`, size: video.bytes.byteLength };
    } finally {
      release();
    }
  }

  async function saveImage(uid: string, r: any) {
    const candidates = [...(r.source_image ? largerImage(r.source_image) : []), ...(r.image && /^https?:\/\//.test(r.image) ? [r.image as string] : [])];
    for (const u of candidates) {
      const got = await fetchImage(ctx, u, r.url || undefined);
      if (!got) continue;
      const id = await ctx.files.save(uid, got.bytes, `${String(r.title || "image").replace(/[^\w\- ]+/g, "").trim().slice(0, 80) || "image"}.${EXT[got.info.type]}`, got.info.type);
      return { file: `cortex-file:${id}`, size: got.bytes.byteLength };
    }
    // the preview is already a stored copy of the picture
    if (r.image?.startsWith("cortex-file:")) return { file: r.image as string, size: 0 };
    throw new CopyError("Couldn't download the picture.");
  }

  async function savePage(uid: string, r: any) {
    if (!r.url) throw new CopyError("There's no page to save.");
    let res;
    try {
      res = await get(ctx, r.url, { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36", accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", "accept-language": "en;q=0.9,*;q=0.5" }, 20_000);
    } catch (e) {
      throw new CopyError(/allowed/.test(String((e as Error).message)) ? "That address isn't allowed." : "Couldn't reach the page.");
    }
    if (res.status >= 400) throw new CopyError(`The page answered ${res.status}.`);
    const type = String(res.headers["content-type"] ?? "").toLowerCase();
    if (!/html|xml/.test(type)) throw new CopyError("That link isn't a web page.");
    const html = decodeHtml(res.bytes(), type);
    const meta = readMeta(parse(html, 1_500_000), r.url);
    const page = readable(parse(html), r.url);
    let body: string;
    let text: string;
    let words: number;
    let size = 0;
    if (page) {
      // keep the pictures too, so the copy still reads right if the site goes away
      const refs = new Map<string, string>();
      let bytes = 0;
      for (const src of page.images.slice(0, PAGE_IMAGES)) {
        if (bytes > PAGE_IMAGE_BYTES) break;
        const got = await fetchImage(ctx, src, r.url);
        if (!got || (got.info.width && got.info.width < 32)) continue;
        try {
          refs.set(src, `cortex-file:${await ctx.files.save(uid, got.bytes, `page-image.${EXT[got.info.type]}`, got.info.type)}`);
          bytes += got.bytes.byteLength;
        } catch {
          break; // over quota: keep the text
        }
      }
      size = bytes;
      body = serialize(page.root, r.url, (u) => refs.get(u) ?? null);
      text = page.text;
      words = page.words;
    } else if (meta.ldBody) {
      body = textToHtml(meta.ldBody);
      text = meta.ldBody;
      words = text.split(/\s+/).length;
    } else {
      throw new CopyError(`There isn't enough text on ${hostOf(r.url) || "the page"} to keep a readable copy.`);
    }
    await putContent(ctx.db, uid, r.id, body, text, words);
    size += body.length;
    return { file: null, size };
  }

  return {
    /** Starts (or nudges) a person's queue. */
    kick: (uid: string) => void pump(uid),
    /** After a restart: unfinished copies go back in the queue. */
    async resume() {
      await ctx.db.updateTable(T.items).set({ copy_status: "queued" }).where("copy_status", "=", "saving").execute();
      const users = (await ctx.db.selectFrom(T.items).select("user_id").distinct().where("copy_status", "=", "queued").execute()) as any[];
      for (const u of users) void pump(u.user_id);
    },
    getContent: (uid: string, id: string) => getContent(ctx.db, uid, id),
    tools: findTools,
  };
}

export class CopyError extends Error {}
export type Copier = ReturnType<typeof createCopier>;
