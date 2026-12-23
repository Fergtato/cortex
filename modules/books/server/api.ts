import { z } from "zod";
import { ApiError, defineOp, page, paged, ymd, type ApiCall, type ApiOperation } from "@cortex/core/server";
import { WORK_KEY, type BookDetails, type BookSummary, type LibraryBook } from "../shared/types";

/*
 * Books for API tokens, through the module's own routes. Open Library's
 * address is the operator's, never the caller's, so its lookups run under
 * the owner's own network rules (ctx.savedConnection).
 */

const STATUS = z.enum(["want", "reading", "read", "dropped"]);
const KEY = z.string().regex(WORK_KEY, "A work key such as OL123W");
const url = (key: string) => `/books/w/${key}`;

const catalogue = <T>(call: ApiCall, path: string) => call.ctx.savedConnection(() => call.module<T>("GET", path));

const summaryOut = (b: BookSummary) => ({ key: b.key, title: b.title, authors: b.authors, year: b.year, pages: b.pages, url: url(b.key) });

const bookOut = (b: LibraryBook) => ({
  ...summaryOut(b),
  status: b.status,
  rating: b.rating,
  pagesRead: b.progress,
  startedAt: b.startedAt,
  finishedAt: b.finishedAt,
  addedAt: b.addedAt,
});

const library = async (call: ApiCall) => (await call.module<{ books: LibraryBook[] }>("GET", "/library")).books;

async function mustBook(call: ApiCall, key: string): Promise<LibraryBook> {
  const b = (await library(call)).find((x) => x.key === key);
  if (!b) throw new ApiError("not_found", "That book isn't in the library");
  return b;
}

export const booksApi: ApiOperation[] = [
  defineOp({
    id: "books.search",
    app: "books",
    access: "read",
    method: "GET",
    path: "/books/search",
    title: "Search books",
    description: "Searches Open Library by title, author or ISBN. Each result's key files it.",
    input: z.object({ q: z.string().trim().min(1).max(200) }),
    async run(i, call) {
      const r = await catalogue<{ results: BookSummary[] }>(call, `/search?q=${encodeURIComponent(i.q)}`);
      return { items: r.results.map(summaryOut) };
    },
  }),
  defineOp({
    id: "books.get_work",
    app: "books",
    access: "read",
    method: "GET",
    path: "/books/works/{key}",
    title: "Read a book",
    description: "A book's details from Open Library (description, subjects, pages) and where it stands in the library.",
    input: z.object({ key: KEY }),
    async run(i, call) {
      const d = await catalogue<BookDetails>(call, `/works/${i.key}`);
      const mine = (await library(call)).find((x) => x.key === i.key);
      return { ...summaryOut(d), description: d.description, subjects: d.subjects, inLibrary: !!mine, library: mine ? bookOut(mine) : null };
    },
  }),
  defineOp({
    id: "books.list_library",
    app: "books",
    access: "read",
    method: "GET",
    path: "/books/library",
    title: "List the book library",
    description: "Books being tracked, most recently changed first. status: want, reading, read or dropped.",
    input: page.extend({ status: STATUS.optional() }),
    async run(i, call) {
      return paged((await library(call)).filter((b) => !i.status || b.status === i.status).map(bookOut), i);
    },
  }),
  defineOp({
    id: "books.add",
    app: "books",
    access: "write",
    method: "PUT",
    path: "/books/library/{key}",
    title: "File a book",
    description: "Adds a book (by its Open Library key) or changes its status. reading sets the start date, read the finish date, to today if unset.",
    input: z.object({ key: KEY, status: STATUS.default("want") }),
    async run(i, call) {
      const b = await call.ctx.savedConnection(() => call.module<LibraryBook>("PUT", `/library/${i.key}`, { status: i.status, today: call.today }));
      return bookOut(b);
    },
    summary: (_i, o) => `Filed "${o.title}" as ${o.status}`,
  }),
  defineOp({
    id: "books.update",
    app: "books",
    access: "write",
    method: "PATCH",
    path: "/books/library/{key}",
    title: "Update a book",
    description: "Change a book's status, rating (1–5, null to clear), pages read, or start and finish dates (YYYY-MM-DD).",
    input: z.object({
      key: KEY,
      status: STATUS.optional(),
      rating: z.number().int().min(1).max(5).nullable().optional(),
      pagesRead: z.number().int().min(0).max(100_000).optional(),
      started: ymd.nullable().optional(),
      finished: ymd.nullable().optional(),
    }),
    async run(i, call) {
      await mustBook(call, i.key);
      if (i.status) await call.module("PUT", `/library/${i.key}`, { status: i.status, today: call.today });
      const patch: Record<string, unknown> = {};
      if (i.rating !== undefined) patch.rating = i.rating;
      if (i.pagesRead !== undefined) patch.progress = i.pagesRead;
      if (i.started !== undefined) patch.startedAt = i.started;
      if (i.finished !== undefined) patch.finishedAt = i.finished;
      if (Object.keys(patch).length) await call.module("PATCH", `/library/${i.key}`, patch);
      return bookOut(await mustBook(call, i.key));
    },
    summary: (_i, o) => `Updated "${o.title}"`,
  }),
  defineOp({
    id: "books.remove",
    app: "books",
    access: "delete",
    method: "DELETE",
    path: "/books/library/{key}",
    title: "Remove a book",
    description: "Moves a book out of the library, into Trash.",
    input: z.object({ key: KEY }),
    async run(i, call) {
      const b = await mustBook(call, i.key);
      await call.module("DELETE", `/library/${i.key}`);
      return { deleted: true, title: b.title };
    },
    summary: (_i, o) => `Removed "${o.title}"`,
  }),
];
