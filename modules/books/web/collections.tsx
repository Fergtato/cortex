import { useState } from "react";
import { useDialog, useRouter } from "@cortex/core";
import { Button, Icon, Menu, MenuItem, MenuSeparator, usePopover } from "hexium";
import type { BookSummary } from "../shared/types";
import { useCollectionActions, useCollections } from "./data";
import { BASE, BookCard, Cover, Frame } from "./views";

/*
 * Collections: books grouped your own way (a series, a book club, holiday
 * reading). A book joins one from its page and needn't be in the library.
 */

export const collectionPath = (id: string) => `${BASE}/collections/${id}`;

export function useNewCollection() {
  const dialog = useDialog();
  const act = useCollectionActions();
  return async () => {
    const name = (await dialog.prompt("New collection"))?.trim();
    return name ? act.create(name.slice(0, 120)) : null;
  };
}

const count = (n: number) => `${n} ${n === 1 ? "book" : "books"}`;

export function CollectionsPage() {
  const { navigate } = useRouter();
  const q = useCollections();
  const create = useNewCollection();
  const make = async () => {
    const c = await create();
    if (c) navigate(collectionPath(c.id));
  };
  const all = q.data ?? [];
  return (
    <Frame
      crumbs={["Books", "Collections"]}
      title="Collections"
      actions={
        <Button size="sm" variant="secondary" icon="plus" onClick={() => void make()}>
          New collection
        </Button>
      }
    >
      {q.isError ? (
        <p className="bk-muted">Couldn't load your collections. Try again in a moment.</p>
      ) : q.data && !all.length ? (
        <p className="bk-muted">Group books your own way: a series, a book club, holiday reading. Make a collection, then add books from their pages.</p>
      ) : (
        <div className="bk-sets">
          {all.map((c) => (
            <button key={c.id} type="button" className="bk-set" onClick={() => navigate(collectionPath(c.id))}>
              <span className="bk-set__covers" aria-hidden>
                {c.books.length ? c.books.slice(0, 3).map((b) => <Cover key={b.key} book={b} />) : <Icon name="book" size={20} />}
              </span>
              <span className="bk-card__title">{c.name}</span>
              <span className="bk-card__sub">{count(c.books.length)}</span>
            </button>
          ))}
        </div>
      )}
    </Frame>
  );
}

export function CollectionPage({ id }: { id: string }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const act = useCollectionActions();
  const q = useCollections();
  const c = q.data?.find((x) => x.id === id);
  const crumbs = ["Books", { label: "Collections", to: `${BASE}/collections` }];
  if (!c)
    return (
      <Frame crumbs={[...crumbs, q.data ? "Not found" : "…"]}>
        <p className="bk-muted">{q.data ? "This collection doesn't exist. It may have been deleted." : q.isError ? "Couldn't load this collection." : "Loading…"}</p>
      </Frame>
    );
  const rename = async () => {
    const name = (await dialog.prompt("Rename collection", c.name))?.trim();
    if (name && name !== c.name) await act.update(id, { name: name.slice(0, 120) });
  };
  const describe = async () => {
    const text = await dialog.prompt("Description", c.description);
    if (text !== null && text !== undefined) await act.update(id, { description: text.trim().slice(0, 500) });
  };
  const remove = async () => {
    if (!(await dialog.confirm(`Delete the collection "${c.name}"? Its books stay in your library.`, { confirmLabel: "Delete", danger: true }))) return;
    await act.remove(id);
    navigate(`${BASE}/collections`);
  };
  return (
    <Frame
      crumbs={[...crumbs, c.name]}
      title={c.name}
      subtitle={[count(c.books.length), c.description].filter(Boolean).join(" · ")}
      actions={
        <>
          <Button size="sm" variant="ghost" icon="pencil" onClick={() => void rename()}>
            Rename
          </Button>
          <Button size="sm" variant="ghost" icon="note" onClick={() => void describe()}>
            Description
          </Button>
          <Button size="sm" variant="ghost" icon="trash" onClick={() => void remove()}>
            Delete
          </Button>
        </>
      }
    >
      {c.books.length ? (
        <div className="bk-grid">
          {c.books.map((b) => (
            <div key={b.key} className="bk-inset">
              <BookCard book={b} />
              <button type="button" className="bk-inset__take" aria-label={`Take ${b.title} out of ${c.name}`} title="Take out of this collection" onClick={() => void act.take(id, b.key)}>
                <Icon name="x" size={12} /> Take out
              </button>
            </div>
          ))}
        </div>
      ) : (
        <div className="bk-row">
          <p className="bk-muted">No books yet. Open a book and choose Add to collection.</p>
          <div>
            <Button variant="secondary" icon="search" onClick={() => navigate(`${BASE}/search`)}>
              Find a book
            </Button>
          </div>
        </div>
      )}
    </Frame>
  );
}

/** On a book's page: ticks the collections it's in, and makes new ones. */
export function CollectionButton({ book }: { book: BookSummary }) {
  const pop = usePopover<HTMLSpanElement>();
  const all = useCollections().data ?? [];
  const act = useCollectionActions();
  const create = useNewCollection();
  const [error, setError] = useState("");
  const inside = all.filter((c) => c.books.some((b) => b.key === book.key));
  const attempt = async (fn: () => Promise<unknown>) => {
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "That didn't save.");
    }
  };
  return (
    <>
      {/* The wrapper is the anchor: Hexium's Button takes no ref. */}
      <span ref={pop.ref}>
        <Button variant="secondary" icon="folder" aria-haspopup="menu" aria-expanded={pop.open} onClick={pop.toggle}>
          {inside.length === 1 ? inside[0].name : inside.length ? `In ${inside.length} collections` : "Add to collection"}
        </Button>
      </span>
      <Menu open={pop.open} onClose={pop.close} anchor={pop.ref} aria-label="Collections">
        {all.map((c) => {
          const on = inside.includes(c);
          return (
            <MenuItem key={c.id} checked={on} onClick={() => void attempt(() => (on ? act.take(c.id, book.key) : act.add(c.id, book.key)))}>
              {c.name}
            </MenuItem>
          );
        })}
        {all.length > 0 && <MenuSeparator />}
        <MenuItem
          icon="plus"
          onClick={() => {
            pop.close();
            void attempt(async () => {
              const c = await create();
              if (c) await act.add(c.id, book.key);
            });
          }}
        >
          New collection
        </MenuItem>
      </Menu>
      {error && <span className="bk-muted" role="alert">{error}</span>}
    </>
  );
}
