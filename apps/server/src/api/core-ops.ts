import { z } from "zod";
import { ApiError, csv, defineOp, type ApiOperation, type CortexServerModule, type SearchHit, type ServerContext } from "@cortex/core/server";

/** Operations that belong to no single app. */
export function coreOps(ctx: ServerContext, modules: CortexServerModule[]): ApiOperation[] {
  return [
    defineOp({
      id: "search",
      app: "search",
      access: "read",
      method: "GET",
      path: "/search",
      title: "Search everything",
      description: "Searches every app this token can read (titles and text). Use it before creating something that may already exist. Hits link to app paths in `href`.",
      input: z.object({ q: z.string().trim().min(2).max(100), apps: csv(z.string()).optional(), limit: z.coerce.number().int().min(1).max(20).default(8) }),
      async run({ q, apps, limit }, call) {
        const wanted = apps?.length ? apps.filter((a) => call.allowedApps.includes(a)) : call.allowedApps;
        const timeout = <T>(p: Promise<T>, ms: number, fallback: T) => Promise.race([p, new Promise<T>((r) => setTimeout(() => r(fallback), ms))]);
        const lists = await Promise.all(
          modules
            .filter((m) => m.search && wanted.includes(m.id))
            .map((m) =>
              timeout(
                m.search!(ctx, call.userId, q, limit).catch((err) => {
                  console.error(`[api search] ${m.id}:`, err);
                  return [] as SearchHit[];
                }),
                2500,
                [] as SearchHit[],
              ).then((hits) => hits.slice(0, limit)),
            ),
        );
        return { hits: lists.flat() };
      },
      summary: ({ q }, out) => `Searched "${q}" (${out.hits.length} found)`,
    }),
  ];
}

/** Operations used only by the server's own tests (NODE_ENV=test). */
export function testOps(): ApiOperation[] {
  return [
    defineOp({
      id: "test.echo",
      app: "test",
      access: "read",
      method: "GET",
      path: "/test/echo",
      title: "Echo",
      description: "Returns the text it was given.",
      input: z.object({ text: z.string().min(1) }),
      run: async ({ text }) => ({ text }),
      summary: ({ text }) => `Echoed ${text}`,
    }),
    defineOp({
      id: "test.boom",
      app: "test",
      access: "write",
      method: "POST",
      path: "/test/boom",
      title: "Boom",
      description: "Always fails.",
      input: z.object({}),
      run: async () => {
        throw new Error("kaboom");
      },
    }),
    defineOp({
      id: "test.delete_thing",
      app: "test",
      access: "delete",
      method: "DELETE",
      path: "/test/things/{id}",
      title: "Delete a thing",
      description: "Pretends to delete.",
      input: z.object({ id: z.string() }),
      run: async ({ id }) => ({ deleted: id }),
    }),
    defineOp({
      id: "test.not_found",
      app: "test",
      access: "read",
      method: "GET",
      path: "/test/missing",
      title: "Missing",
      description: "Always 404.",
      input: z.object({}),
      run: async () => {
        throw new ApiError("not_found", "Nothing here");
      },
    }),
  ];
}
