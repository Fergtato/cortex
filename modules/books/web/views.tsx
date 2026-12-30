import { useEffect, useMemo, useState, type ReactNode } from "react";
import { PageFrame, useDialog, useRouter, type Crumb, type ModuleViewProps } from "@cortex/core";
import { DateInput, Badge, Button, Grid, Icon, Input, Panel, Segmented, Sidebar, Stat } from "hexium";
import "./books.css";
import { coverUrl, readShare, STATUS_LABELS, STATUSES, type BookStatus, type BookSummary, type LibraryBook } from "../shared/types";
import { localToday, useBookActions, useCollections, useDetails, useLibrary, useLibraryMap, useSearch, useTrending } from "./data";
import { CollectionButton, CollectionPage, collectionPath, CollectionsPage, useNewCollection } from "./collections";
import { Shelves } from "./shelves";

export const BASE = "/books";

const NAV = [
  { id: "/", label: "Home", icon: "home" as const },
  { id: "/search", label: "Search", icon: "search" as const },
  { id: "/shelves", label: "My library", icon: "book" as const },
  { id: "/collections", label: "Collections", icon: "folder" as const },
];

const STATUS_ICON = { want: "bell", reading: "clock", read: "check", dropped: "x" } as const;
const iconFor = (s: BookStatus) => STATUS_ICON[s];

export function BooksSidebar({ subpath }: ModuleViewProps) {
  const { navigate, search } = useRouter();
  const books = useLibrary().data ?? [];
  const collections = useCollections().data ?? [];
  const create = useNewCollection();
  const status = new URLSearchParams(search).get("status");
  const active = /^\/collections\/./.test(subpath) ? subpath : subpath === "/library" && status ? `/library?status=${status}` : (NAV.find((n) => n.id !== "/" && subpath.startsWith(n.id))?.id ?? (subpath.startsWith("/w/") ? "" : "/"));
  const count = (s: BookStatus) => books.filter((b) => b.status === s).length;
  return (
    <Sidebar
      title="Books"
      sections={[
        { items: NAV },
        {
          label: "Library",
          items: STATUSES.filter((s) => s !== "dropped" || count(s) > 0).map((s) => ({ id: `/library?status=${s}`, label: STATUS_LABELS[s], count: count(s) })),
        },
        {
          label: "Collections",
          add: "New collection",
          onAdd: () => void create().then((c) => c && navigate(collectionPath(c.id))),
          items: collections.map((c) => ({ id: `/collections/${c.id}`, label: c.name, count: c.books.length })),
        },
      ]}
      active={active}
      onSelect={(id) => navigate(id === "/" ? BASE : BASE + id)}
    />
  );
}

export function BooksPage({ subpath }: ModuleViewProps) {
  if (subpath.startsWith("/w/")) return <BookPage id={subpath.split("/")[2]} />;
  if (/^\/collections\/./.test(subpath)) return <CollectionPage id={subpath.split("/")[2]} />;
  if (subpath.startsWith("/collections")) return <CollectionsPage />;
  if (subpath.startsWith("/search")) return <SearchPage />;
  if (subpath.startsWith("/library")) return <LibraryPage />;
  if (subpath.startsWith("/shelves")) return <Shelves />;
  return <Home />;
}

export function Frame({ crumbs, actions, children, title, subtitle }: { crumbs: Crumb[]; actions?: ReactNode; children: ReactNode; title?: ReactNode; subtitle?: ReactNode }) {
  return (
    <PageFrame crumbs={crumbs} actions={actions ?? <SearchBox />} title={title} subtitle={subtitle}>
      <div className="bk-page">{children}</div>
    </PageFrame>
  );
}

function SearchBox() {
  const { navigate, path, search } = useRouter();
  const current = path === `${BASE}/search` ? (new URLSearchParams(search).get("q") ?? "") : "";
  const [q, setQ] = useState(current);
  useEffect(() => setQ(current), [current]);
  return (
    <form
      className="bk-searchbox"
      onSubmit={(e) => {
        e.preventDefault();
        if (q.trim()) navigate(`${BASE}/search?q=${encodeURIComponent(q.trim())}`);
      }}
    >
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search books" aria-label="Search books" />
    </form>
  );
}

/* ------------------------------------------------------------ pieces */

export function Cover({ book, size = "M", className }: { book: Pick<BookSummary, "coverId" | "title" | "authors">; size?: "S" | "M" | "L"; className?: string }) {
  const src = coverUrl(book.coverId, size);
  const [failed, setFailed] = useState(false);
  return (
    <span className={`bk-cover${className ? ` ${className}` : ""}`}>
      {src && !failed ? (
        <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <span className="bk-cover__blank">
          <strong>{book.title}</strong>
          {book.authors[0] && <span>{book.authors[0]}</span>}
        </span>
      )}
    </span>
  );
}

function Progress({ b }: { b: LibraryBook }) {
  const share = readShare(b);
  if (share === null || b.status !== "reading") return null;
  return (
    <span className="bk-progress" role="img" aria-label={`${Math.round(share * 100)}% read`}>
      <span style={{ width: `${share * 100}%` }} />
    </span>
  );
}

/** A cover card: click for the book, hover for one-click status buttons (click the lit one again to remove). */
export function BookCard({ book }: { book: BookSummary }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const entry = useLibraryMap().get(book.key);
  const act = useBookActions();
  const quick = async (s: BookStatus) => {
    if (entry?.status !== s) return void act.setStatus(book.key, s);
    if (await dialog.confirm(`Remove "${book.title}" from your library?`, { confirmLabel: "Remove", danger: true })) void act.remove(book.key);
  };
  return (
    <div className={`bk-card${entry ? ` is-${entry.status}` : ""}`}>
      <button type="button" className="bk-card__hit" onClick={() => navigate(`${BASE}/w/${book.key}`)} aria-label={book.title}>
        <Cover book={book} />
        {entry && (
          <span className="bk-card__status">
            <Badge tone={entry.status === "read" ? "positive" : entry.status === "reading" ? "accent" : "neutral"}>{STATUS_LABELS[entry.status]}</Badge>
          </span>
        )}
        {entry && <Progress b={entry} />}
      </button>
      <div className="bk-card__actions" role="group" aria-label={`File ${book.title}`}>
        {(["want", "reading", "read"] as BookStatus[]).map((s) => (
          <button key={s} type="button" className={`bk-card__btn${entry?.status === s ? " is-on" : ""}`} aria-pressed={entry?.status === s} title={entry?.status === s ? `${STATUS_LABELS[s]} · click to remove` : STATUS_LABELS[s]} aria-label={STATUS_LABELS[s]} disabled={act.busy} onClick={() => void quick(s)}>
            <Icon name={iconFor(s)} size={14} strokeWidth={2} />
          </button>
        ))}
      </div>
      <div className="bk-card__meta">
        <span className="bk-card__title">{book.title}</span>
        <span className="bk-card__sub">
          {book.authors[0] ?? "Unknown author"}
          {book.year ? ` · ${book.year}` : ""}
        </span>
      </div>
    </div>
  );
}

export function BookGrid({ books, loading, empty }: { books: BookSummary[] | undefined; loading?: boolean; empty?: string }) {
  if (loading && !books) return <div className="bk-grid">{Array.from({ length: 12 }, (_, i) => <div key={i} className="bk-card bk-card--skeleton" />)}</div>;
  if (!books?.length) return empty ? <p className="bk-muted">{empty}</p> : null;
  return (
    <div className="bk-grid">
      {books.map((b) => (
        <BookCard key={b.key} book={b} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------- pages */

function Home() {
  const lib = useLibrary();
  const trending = useTrending();
  const { navigate } = useRouter();
  const reading = (lib.data ?? []).filter((b) => b.status === "reading");
  const year = String(new Date().getFullYear());
  const readThisYear = (lib.data ?? []).filter((b) => b.status === "read" && b.finishedAt?.startsWith(year));
  const pages = readThisYear.reduce((s, b) => s + (b.pages ?? 0), 0);
  return (
    <Frame crumbs={["Books"]}>
      <Grid>
        <Panel span={4} label="Read this year" meta={year}>
          <Stat value={String(readThisYear.length)} />
        </Panel>
        <Panel span={4} label="Pages this year" meta={year}>
          <Stat value={pages.toLocaleString()} />
        </Panel>
        <Panel span={4} label="Want to read">
          <Stat value={String((lib.data ?? []).filter((b) => b.status === "want").length)} />
        </Panel>
      </Grid>
      {reading.length > 0 && (
        <section className="bk-row">
          <h2 className="cx-label">Currently reading</h2>
          <ul className="bk-reading">
            {reading.map((b) => (
              <ReadingRow key={b.key} b={b} onOpen={() => navigate(`${BASE}/w/${b.key}`)} />
            ))}
          </ul>
        </section>
      )}
      <section className="bk-row">
        <h2 className="cx-label">Trending this week</h2>
        <BookGrid books={trending.data} loading={trending.isPending} empty={trending.isError ? "Couldn't reach Open Library." : "Nothing trending right now."} />
        <p className="bk-credit">Book data and covers from Open Library.</p>
      </section>
    </Frame>
  );
}

/** A book in progress with a pages box to update as you go. */
export function ReadingRow({ b, onOpen }: { b: LibraryBook; onOpen: () => void }) {
  const act = useBookActions();
  const [page, setPage] = useState(String(b.progress || ""));
  useEffect(() => setPage(String(b.progress || "")), [b.progress]);
  const share = readShare(b);
  const save = () => {
    const n = Math.max(0, Math.round(Number(page) || 0));
    if (n === b.progress) return;
    if (b.pages && n >= b.pages) void act.setStatus(b.key, "read");
    else void act.update(b.key, { progress: n });
  };
  return (
    <li className="bk-reading__row">
      <button type="button" className="bk-reading__open" onClick={onOpen}>
        <Cover book={b} size="S" className="bk-reading__cover" />
        <span className="bk-reading__text">
          <strong>{b.title}</strong>
          <span className="bk-muted">{b.authors.join(", ")}</span>
          {share !== null && (
            <span className="bk-progress bk-progress--inline">
              <span style={{ width: `${share * 100}%` }} />
            </span>
          )}
        </span>
      </button>
      <label className="bk-reading__pages">
        <span className="cx-label">Page</span>
        <input className="cx-input" inputMode="numeric" value={page} onChange={(e) => setPage(e.target.value.replace(/\D/g, ""))} onBlur={save} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} aria-label={`Page you're on in ${b.title}`} />
        {b.pages && <span className="bk-muted">of {b.pages}</span>}
      </label>
    </li>
  );
}

function SearchPage() {
  const { search } = useRouter();
  const q = new URLSearchParams(search).get("q") ?? "";
  const r = useSearch(q);
  return (
    <Frame crumbs={["Books", q ? `"${q}"` : "Search"]}>
      {!q ? (
        <p className="bk-muted">Search by title, author or ISBN with the box at the top.</p>
      ) : (
        <>
          <p className="bk-muted">{r.isPending ? "Searching Open Library…" : r.isError ? "Couldn't reach Open Library. Try again in a moment." : `${(r.data?.total ?? 0).toLocaleString()} results`}</p>
          <BookGrid books={r.data?.results} loading={r.isPending} empty="No books match." />
        </>
      )}
    </Frame>
  );
}

function LibraryPage() {
  const { search, navigate } = useRouter();
  const status = (new URLSearchParams(search).get("status") as BookStatus) || "want";
  const [sort, setSort] = useState<"added" | "title" | "author">("added");
  const lib = useLibrary();
  const books = useMemo(() => {
    const list = (lib.data ?? []).filter((b) => b.status === status);
    if (sort === "title") return list.sort((a, b) => a.title.localeCompare(b.title));
    if (sort === "author") return list.sort((a, b) => (a.authors[0] ?? "").localeCompare(b.authors[0] ?? ""));
    return list.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  }, [status, sort, lib.data]);
  return (
    <Frame
      crumbs={["Books", STATUS_LABELS[status] ?? "Library"]}
      actions={
        <Segmented
          size="sm"
          fold="always" aria-label="Sort"
          value={sort}
          onChange={(v) => setSort(v as typeof sort)}
          options={[
            { value: "added", label: "Recent" },
            { value: "title", label: "Title" },
            { value: "author", label: "Author" },
          ]}
        />
      }
    >
      <BookGrid books={books} empty={status === "want" ? "Nothing on your list yet. Search for a book and press the bell to save it." : "No books here yet."} />
      {status === "read" && books.length > 0 && (
        <Button size="sm" variant="ghost" icon="book" onClick={() => navigate(`${BASE}/shelves`)}>
          See them on your shelves
        </Button>
      )}
    </Frame>
  );
}

function BookPage({ id }: { id: string }) {
  const d = useDetails(id);
  const entry = useLibraryMap().get(id);
  const act = useBookActions();
  const dialog = useDialog();
  const { navigate } = useRouter();
  const book = d.data ?? entry;
  if (!book) return <Frame crumbs={["Books", "…"]}>{d.isError ? <p className="bk-muted">Couldn't load this book from Open Library.</p> : <p className="bk-muted">Loading…</p>}</Frame>;
  const desc = d.data?.description ?? "";
  // Open Library subjects include catalogue codes ("nyt:…=2018-04-29"); show the readable ones.
  const subjects = (d.data?.subjects ?? []).filter((x) => !/[:=]/.test(x) && x.length <= 40).slice(0, 10);
  return (
    <Frame crumbs={["Books", book.title]}>
      <section className="bk-detail">
        <Cover book={book} size="L" className="bk-detail__cover" />
        <div className="bk-detail__info">
          <h1 className="bk-detail__title">{book.title}</h1>
          <p className="bk-detail__authors">{book.authors.join(", ") || "Unknown author"}</p>
          <div className="bk-facts">
            {book.year && <span>First published {book.year}</span>}
            {book.pages && <span>{book.pages} pages</span>}
          </div>
          <div className="bk-actions">
            <Segmented
              aria-label="Status"
              value={entry?.status ?? "none"}
              onChange={async (v) => {
                if (v === "none") {
                  if (entry && (await dialog.confirm(`Remove "${book.title}" from your library?`, { confirmLabel: "Remove", danger: true }))) void act.remove(id);
                  return;
                }
                void act.setStatus(id, v as BookStatus);
              }}
              options={[{ value: "none", label: "Not saved" }, ...STATUSES.filter((s) => s !== "dropped" || entry).map((s) => ({ value: s, label: STATUS_LABELS[s] }))]}
            />
            <CollectionButton book={book} />
          </div>
          {entry && <Tracking b={entry} />}
          {desc && <p className="bk-detail__desc">{desc}</p>}
          {subjects.length > 0 && (
            <div className="bk-subjects" aria-label="Subjects">
              {subjects.map((s) => (
                <button key={s} type="button" className="bk-subject" onClick={() => navigate(`${BASE}/search?q=${encodeURIComponent(`subject:"${s}"`)}`)}>
                  {s}
                </button>
              ))}
            </div>
          )}
          <a className="cx-btn cx-btn--ghost cx-btn--sm bk-ol-link" href={`https://openlibrary.org/works/${id}`} target="_blank" rel="noreferrer">
            <Icon name="arrow-up-right" size={14} /> Open Library
          </a>
        </div>
      </section>
    </Frame>
  );
}

/** Rating, pages and dates for a book in your library. */
function Tracking({ b }: { b: LibraryBook }) {
  const act = useBookActions();
  const date = (label: string, value: string | null, key: "startedAt" | "finishedAt") => (
    <label className="bk-field">
      <span className="cx-label">{label}</span>
      <DateInput className="cx-input" value={value ?? ""} max={localToday()} onChange={(v) => void act.update(b.key, { [key]: v || null })} />
    </label>
  );
  return (
    <div className="bk-tracking">
      <div className="bk-field">
        <span className="cx-label">Your rating</span>
        <span className="bk-stars" role="radiogroup" aria-label="Your rating">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" role="radio" aria-checked={b.rating === n} aria-label={`${n} star${n === 1 ? "" : "s"}`} className={`bk-star${(b.rating ?? 0) >= n ? " is-on" : ""}`} onClick={() => void act.update(b.key, { rating: b.rating === n ? null : n })}>
              <Icon name="star" size={16} />
            </button>
          ))}
        </span>
      </div>
      {b.status === "reading" && (
        <label className="bk-field">
          <span className="cx-label">Page</span>
          <input className="cx-input" inputMode="numeric" defaultValue={b.progress || ""} key={b.progress} onBlur={(e) => void act.update(b.key, { progress: Math.max(0, Number(e.target.value.replace(/\D/g, "")) || 0) })} />
        </label>
      )}
      <label className="bk-field">
        <span className="cx-label">Pages</span>
        <input className="cx-input" inputMode="numeric" defaultValue={b.pages ?? ""} key={b.pages ?? 0} onBlur={(e) => void act.update(b.key, { pages: Number(e.target.value.replace(/\D/g, "")) || null })} />
      </label>
      {(b.status === "reading" || b.status === "read" || b.startedAt) && date("Started", b.startedAt, "startedAt")}
      {(b.status === "read" || b.finishedAt) && date("Finished", b.finishedAt, "finishedAt")}
    </div>
  );
}
