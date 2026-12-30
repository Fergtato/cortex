/*
 * Books: types shared by the server and the web app. Book data comes from
 * Open Library (works, authors, covers); only the server talks to it.
 */

export type BookStatus = "want" | "reading" | "read" | "dropped";

export const STATUSES: BookStatus[] = ["want", "reading", "read", "dropped"];

export const STATUS_LABELS: Record<BookStatus, string> = {
  want: "Want to read",
  reading: "Reading",
  read: "Read",
  dropped: "Stopped",
};

/** One work as search and lists show it. `key` is Open Library's work id ("OL893415W"). */
export interface BookSummary {
  key: string;
  title: string;
  authors: string[];
  coverId: number | null;
  year: number | null;
  /** Typical page count across editions. */
  pages: number | null;
}

export interface BookDetails extends BookSummary {
  description: string;
  subjects: string[];
}

export interface LibraryBook extends BookSummary {
  status: BookStatus;
  /** 1–5 stars. */
  rating: number | null;
  /** Pages read so far. */
  progress: number;
  startedAt: string | null;
  finishedAt: string | null;
  addedAt: string;
  updatedAt: string;
}

/** A set of books of the person's own making; they needn't be in the library. */
export interface BookCollection {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  /** In the order they were added. */
  books: BookSummary[];
}

export const WORK_KEY = /^OL\d{1,12}W$/;

/** Cover image from Open Library's cover service (loaded by the browser). */
export function coverUrl(id: number | null, size: "S" | "M" | "L" = "M"): string | null {
  return id ? `https://covers.openlibrary.org/b/id/${id}-${size}.jpg` : null;
}

/** Share of the book read, 0–1 (null when the length is unknown). */
export function readShare(b: Pick<LibraryBook, "progress" | "pages" | "status">): number | null {
  if (b.status === "read") return 1;
  if (!b.pages) return null;
  return Math.max(0, Math.min(1, b.progress / b.pages));
}
