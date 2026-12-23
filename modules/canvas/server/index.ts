import { canvasApi } from "./api";
import { Hono, type Context } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { AiError, forUser, newId, rowsWhere, snippetOf, textMatch, trash, type AppEnv, type CortexServerModule, type ServerContext } from "@cortex/core/server";
import { emptyBoard, isAttached, LIMITS, type Board, type BoardData, type BoardSummary, type Item, type LinkPreview } from "../shared/types";
import { boardData } from "./schema";
import type { SearchHit } from "@cortex/core/server";
import { readPreview } from "./preview";
import { cleanMermaid, mermaidPrompt } from "./ai";

/*
 * Canvas: infinite whiteboards. Each board is one row; its content (items
 * and edges) is one JSON `data` column validated by zod. Saves carry the
 * `updatedAt` they were based on, so an edit from another tab or device is
 * never silently overwritten (409). Portable SQL only.
 */

const T = { boards: "canvas_boards" } as const;
const now = () => new Date().toISOString();
const num = (v: unknown) => Number(v ?? 0);

const migrations = {
  "0001_init": {
    async up(db: Kysely<any>) {
      await db.schema
        .createTable(T.boards)
        .addColumn("user_id", "text", (c) => c.notNull())
        .addColumn("id", "text", (c) => c.notNull())
        .addColumn("title", "text", (c) => c.notNull())
        .addColumn("data", "text", (c) => c.notNull())
        .addColumn("favourite", "integer", (c) => c.notNull().defaultTo(0))
        .addColumn("created_at", "text", (c) => c.notNull())
        .addColumn("updated_at", "text", (c) => c.notNull())
        .addPrimaryKeyConstraint(`${T.boards}_pk`, ["user_id", "id"])
        .execute();
      await db.schema.createIndex(`${T.boards}_updated_idx`).on(T.boards).columns(["user_id", "updated_at"]).execute();
    },
  },
};

function parseData(raw: string): BoardData {
  try {
    return { ...emptyBoard(), ...JSON.parse(raw) };
  } catch {
    return emptyBoard();
  }
}

const toBoard = (r: any): Board => ({ id: r.id, title: r.title, favourite: !!num(r.favourite), createdAt: r.created_at, updatedAt: r.updated_at, data: parseData(r.data) });

const PREVIEW_COLOR: Partial<Record<Item["kind"], string>> = { image: "image", video: "image", link: "link", mermaid: "mermaid" };

/** A board outline for thumbnails: boxes and straight lines between attached items. */
function summarise(r: any): BoardSummary {
  const d = parseData(r.data);
  const items = [...d.items].sort((a, b) => (a.kind === "frame" ? -1 : 0) - (b.kind === "frame" ? -1 : 0) || a.z - b.z);
  const byId = new Map(items.map((i) => [i.id, i]));
  const centre = (e: BoardData["edges"][number]["from"]) => {
    if (!isAttached(e)) return { x: e.x, y: e.y };
    const i = byId.get(e.item);
    return i ? { x: i.x + i.w / 2, y: i.y + i.h / 2 } : null;
  };
  return {
    id: r.id,
    title: r.title,
    favourite: !!num(r.favourite),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    items: d.items.length,
    preview: items.slice(0, 300).map((i) => ({
      kind: i.kind,
      x: Math.round(i.x),
      y: Math.round(i.y),
      w: Math.round(i.w),
      h: Math.round(i.h),
      color: PREVIEW_COLOR[i.kind] ?? ("color" in i ? i.color : "fill" in i && i.fill !== "none" ? i.fill : "stroke" in i && i.stroke !== "none" ? i.stroke : "muted"),
    })),
    lines: d.edges
      .slice(0, 300)
      .map((e) => [centre(e.from), centre(e.to)] as const)
      .filter((p): p is [{ x: number; y: number }, { x: number; y: number }] => !!p[0] && !!p[1])
      .map(([a, b]) => ({ x1: Math.round(a.x), y1: Math.round(a.y), x2: Math.round(b.x), y2: Math.round(b.y) })),
  };
}

function routes(ctx: ServerContext) {
  const app = new Hono<AppEnv>();
  const q = (c: Context<AppEnv>) => forUser(ctx.db, c.get("userId"));
  const bad = (c: Context, msg: string) => c.json({ error: msg }, 400);
  const TITLE = z.string().trim().min(1, "Give the board a name").max(200);

  /** Validates a board document; edges pointing at missing items are dropped rather than refused. */
  const validate = (body: unknown): { data: BoardData } | { error: string } => {
    const r = boardData.safeParse(body);
    if (!r.success) return { error: `Invalid board: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message ?? ""}`.trim() };
    const ids = new Set(r.data.items.map((i) => i.id));
    const ok = (e: BoardData["edges"][number]["from"]) => !isAttached(e) || ids.has(e.item);
    return { data: { ...(r.data as BoardData), edges: (r.data as BoardData).edges.filter((e) => ok(e.from) && ok(e.to)) } };
  };

  app.get("/boards", async (c) => {
    const rows = await q(c).selectFrom(T.boards).selectAll().orderBy("updated_at", "desc").execute();
    return c.json(rows.map(summarise));
  });

  app.get("/boards/:id", async (c) => {
    const row = await q(c).selectFrom(T.boards).selectAll().where("id", "=", c.req.param("id")).executeTakeFirst();
    return row ? c.json(toBoard(row)) : c.json({ error: "Board not found" }, 404);
  });

  app.post("/boards", async (c) => {
    const b = await c.req.json().catch(() => null);
    const title = TITLE.safeParse(b?.title ?? "Untitled board");
    if (!title.success) return bad(c, title.error.issues[0]?.message ?? "Invalid name");
    const v = b?.data ? validate(b.data) : { data: emptyBoard() };
    if ("error" in v) return bad(c, v.error);
    const id = newId();
    const t = now();
    await q(c).insertInto(T.boards, { id, title: title.data, data: JSON.stringify(v.data), favourite: 0, created_at: t, updated_at: t }).execute();
    return c.json({ id, updatedAt: t }, 201);
  });

  /** Saves the content. `baseUpdatedAt` must match unless `force`. */
  app.put("/boards/:id", async (c) => {
    const raw = await c.req.text();
    if (raw.length > LIMITS.bytes) return c.json({ error: "This board is too big to save. Remove some items." }, 413);
    let b: any;
    try {
      b = JSON.parse(raw);
    } catch {
      return bad(c, "Expected JSON");
    }
    const v = validate(b?.data);
    if ("error" in v) return bad(c, v.error);
    const u = q(c);
    const row: any = await u.selectFrom(T.boards).select(["updated_at"]).where("id", "=", c.req.param("id")).executeTakeFirst();
    if (!row) return c.json({ error: "Board not found" }, 404);
    if (!b.force && b.baseUpdatedAt !== row.updated_at) return c.json({ error: "This board changed somewhere else.", updatedAt: row.updated_at }, 409);
    // Strictly later than the last save, even within the same millisecond.
    let t = now();
    if (t <= row.updated_at) t = new Date(Date.parse(row.updated_at) + 1).toISOString();
    await u.updateTable(T.boards).set({ data: JSON.stringify(v.data), updated_at: t }).where("id", "=", c.req.param("id")).execute();
    return c.json({ updatedAt: t });
  });

  app.patch("/boards/:id", async (c) => {
    const b = z.object({ title: TITLE.optional(), favourite: z.boolean().optional() }).safeParse(await c.req.json().catch(() => null));
    if (!b.success) return bad(c, b.error.issues[0]?.message ?? "Invalid change");
    const set: Record<string, unknown> = {};
    if (b.data.title !== undefined) set.title = b.data.title;
    if (b.data.favourite !== undefined) set.favourite = b.data.favourite ? 1 : 0;
    if (Object.keys(set).length) await q(c).updateTable(T.boards).set(set).where("id", "=", c.req.param("id")).execute();
    return c.json({ ok: true });
  });

  app.delete("/boards/:id", async (c) => {
    const b = await rowsWhere(ctx.db, c.get("userId"), T.boards, "id", [c.req.param("id")]);
    if (b.length) trash({ module: "canvas", kind: "board", title: String(b[0].title || "Board"), rows: { [T.boards]: b } });
    await q(c).deleteFrom(T.boards).where("id", "=", c.req.param("id")).execute();
    return c.body(null, 204);
  });

  app.post("/boards/:id/duplicate", async (c) => {
    const u = q(c);
    const row: any = await u.selectFrom(T.boards).selectAll().where("id", "=", c.req.param("id")).executeTakeFirst();
    if (!row) return c.json({ error: "Board not found" }, 404);
    const id = newId();
    const t = now();
    await u.insertInto(T.boards, { id, title: `${row.title} copy`.slice(0, 200), data: row.data, favourite: 0, created_at: t, updated_at: t }).execute();
    return c.json({ id }, 201);
  });

  // ---- link cards
  app.get("/preview", async (c) => {
    const url = (c.req.query("url") ?? "").trim();
    if (!/^https?:\/\/\S+$/i.test(url) || url.length > 2000) return bad(c, "Paste a full link, starting with https://");
    const ua = "Mozilla/5.0 (compatible; Cortex link preview)";
    const out: LinkPreview = { url, title: new URL(url).hostname, description: "", image: "" };
    try {
      const res = await ctx.outbound(url, { "user-agent": ua, accept: "text/html,application/xhtml+xml,image/*;q=0.8" });
      const type = String(res.headers["content-type"] ?? "");
      const imgType = type.split(";")[0].trim().toLowerCase();
      if (res.status < 400 && /^image\/(jpeg|png|webp|gif|avif)$/.test(imgType)) {
        // A picture address (dragged or pasted from another tab): keep our own copy,
        // so it survives the site moving it or blocking hotlinks.
        out.isImage = true;
        out.image = `cortex-file:${await ctx.files.save(c.get("userId"), res.bytes(), `image.${imgType.split("/")[1]}`, imgType)}`;
      } else if (res.status < 400 && /html/i.test(type)) {
        const p = readPreview(res.text(), url);
        out.title = p.title;
        out.description = p.description;
        if (p.imageUrl) {
          try {
            const img = await ctx.outbound(p.imageUrl, { "user-agent": ua, accept: "image/*" });
            const it = String(img.headers["content-type"] ?? "").split(";")[0].trim();
            if (img.status < 400 && /^image\/(jpeg|png|webp|gif|avif)$/.test(it)) out.image = `cortex-file:${await ctx.files.save(c.get("userId"), img.bytes(), `link.${it.split("/")[1]}`, it)}`;
          } catch {
            /* no picture: the card shows the domain */
          }
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (/private/.test(msg)) return c.json({ error: "That address isn't allowed." }, 400);
      // Unreachable or slow: still make a plain card for the link.
    }
    return c.json(out);
  });

  // ---- pictures from other sites, for export (the page may only fetch its own origin)
  app.get("/image", async (c) => {
    const url = (c.req.query("url") ?? "").trim();
    if (!/^https?:\/\/\S+$/i.test(url) || url.length > 2000) return bad(c, "Not a picture address");
    try {
      const res = await ctx.outbound(url, { "user-agent": "Mozilla/5.0 (compatible; Cortex board export)", accept: "image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9" });
      const type = String(res.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
      // Raster types only: an SVG could carry script.
      if (res.status >= 400 || !/^image\/(jpeg|png|webp|gif|avif)$/.test(type)) return c.json({ error: "That isn't a picture." }, 404);
      return new Response(new Uint8Array(res.bytes()), {
        headers: { "content-type": type, "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" },
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      return c.json({ error: /private/.test(msg) ? "That address isn't allowed." : "Couldn't fetch that picture." }, /private/.test(msg) ? 400 : 502);
    }
  });

  // ---- Mermaid with the person's AI
  app.post("/ai/mermaid", async (c) => {
    const b = z.object({ prompt: z.string().trim().min(3, "Describe the diagram").max(4000), code: z.string().max(LIMITS.code).optional() }).safeParse(await c.req.json().catch(() => null));
    if (!b.success) return bad(c, b.error.issues[0]?.message ?? "Describe the diagram");
    try {
      const text = await ctx.ai.complete(c.get("userId"), mermaidPrompt(b.data.prompt, b.data.code ?? ""), c.req.raw.signal);
      return c.json({ code: cleanMermaid(text) });
    } catch (e) {
      if (e instanceof AiError) return c.json({ error: e.message }, e.status as 400);
      throw e;
    }
  });

  // ---- backup
  app.get("/backup", async (c) => {
    const rows = await q(c).selectFrom(T.boards).selectAll().execute();
    return c.json({ boards: rows.map(({ user_id: _u, ...rest }: any) => rest) });
  });

  app.post("/backup", async (c) => {
    const b = await c.req.json().catch(() => null);
    if (!b || (b.mode !== "merge" && b.mode !== "replace") || typeof b.data !== "object") return bad(c, "Expected { mode, data }");
    const rows = Array.isArray(b.data.boards) ? b.data.boards : [];
    let count = 0;
    await ctx.db.transaction().execute(async (trx) => {
      const u = forUser(trx, c.get("userId"));
      if (b.mode === "replace") await u.deleteFrom(T.boards).execute();
      for (const r of rows) {
        if (!r || typeof r.id !== "string" || typeof r.title !== "string" || typeof r.data !== "string") continue;
        const t = now();
        await u.deleteFrom(T.boards).where("id", "=", r.id).execute();
        await u.insertInto(T.boards, { id: r.id, title: r.title.slice(0, 200), data: r.data, favourite: num(r.favourite) ? 1 : 0, created_at: r.created_at ?? t, updated_at: r.updated_at ?? t }).execute();
        count++;
      }
    });
    return c.json({ ok: true, counts: { boards: count } });
  });

  return app;
}

/** Global search: board titles, then text on the board (notes, text, labels). */
async function search(ctx: ServerContext, userId: string, q: string, limit: number): Promise<SearchHit[]> {
  const rows = (await forUser(ctx.db, userId).selectFrom(T.boards).select(["id", "title", "data"]).where((eb) => eb.or([textMatch("title", q), textMatch("data", q)])).orderBy("updated_at", "desc").limit(60).execute()) as { id: string; title: string; data: string }[];
  const ql = q.toLowerCase();
  const hits: SearchHit[] = [];
  for (const r of rows) {
    const title = r.title || "Untitled board";
    if (title.toLowerCase().includes(ql)) {
      hits.push({ source: "canvas", id: r.id, title, href: `/canvas/b/${r.id}`, icon: "canvas", score: 2 });
      continue;
    }
    let items: Record<string, unknown>[] = [];
    try {
      items = (JSON.parse(r.data) as BoardData).items as unknown as Record<string, unknown>[];
    } catch {
      continue;
    }
    const text = items.flatMap((it) => [it.text, it.label, it.title]).find((t): t is string => typeof t === "string" && t.toLowerCase().includes(ql));
    if (text) hits.push({ source: "canvas", id: r.id, title, snippet: snippetOf(text, q), href: `/canvas/b/${r.id}`, icon: "canvas", score: 1 });
  }
  return hits.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, limit);
}

export const canvasServer: CortexServerModule = { id: "canvas", migrations, routes, search, api: canvasApi };
