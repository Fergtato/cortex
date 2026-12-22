import { useState } from "react";
import { useDialog, useRouter } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import type { CustomList, CustomListItem } from "../shared/types";
import { BASE, customListPath, entryToMedia, MediaGrid, Popover, Poster } from "./components";
import { libApi, useLibMutation, useLibrary, usePrefs } from "./data";
import { GridSizePref, SortSelect, StreamFilterSelect, useStreaming, type StreamFilter } from "./shelf";
import { Frame } from "./views";
import { useQueryParam } from "./browse";

/*
 * Custom lists: a page of every list (poster mosaic, count) and a page per
 * list. Titles join a list from any poster's ⋯ menu or the title page.
 */

const LIST_SORTS = [
  { value: "added", label: "Date added" },
  { value: "title", label: "Title A–Z" },
  { value: "release", label: "Release date" },
];
const CMP: Record<string, (a: CustomListItem, b: CustomListItem) => number> = {
  added: (a, b) => b.addedAt.localeCompare(a.addedAt),
  title: (a, b) => a.title.localeCompare(b.title),
  release: (a, b) => (b.releaseDate || "").localeCompare(a.releaseDate || ""),
};

function useListActions() {
  const dialog = useDialog();
  const { navigate } = useRouter();
  const create = useLibMutation((name: string) => libApi.createList(name));
  const rename = useLibMutation((a: { id: string; name: string }) => libApi.renameList(a.id, a.name));
  const describe = useLibMutation((a: { id: string; description: string }) => libApi.describeList(a.id, a.description));
  const del = useLibMutation((id: string) => libApi.deleteList(id));
  return {
    create: async () => {
      const name = (await dialog.prompt("New list"))?.trim();
      if (name) create.mutate(name, { onSuccess: (r) => navigate(customListPath((r as { id: string }).id)) });
    },
    rename: async (l: CustomList) => {
      const name = (await dialog.prompt("Rename list", l.name))?.trim();
      if (name && name !== l.name) rename.mutate({ id: l.id, name });
    },
    describe: async (l: CustomList) => {
      const text = await dialog.prompt("Description", l.description);
      if (text !== null && text !== undefined) describe.mutate({ id: l.id, description: text.trim().slice(0, 500) });
    },
    remove: async (l: CustomList, after?: () => void) => {
      if (await dialog.confirm(`Delete the list "${l.name}"? The titles stay in your library.`, { confirmLabel: "Delete", danger: true })) del.mutate(l.id, { onSuccess: after });
    },
  };
}

/* ----------------------------------------------------------- all lists */

export function ListsPage() {
  const lib = useLibrary();
  const actions = useListActions();
  const lists = lib.data?.lists ?? [];
  return (
    <Frame
      crumbs={["Watchlist", "Lists"]}
      title="Lists"
      subtitle={lib.data ? `${lists.length} ${lists.length === 1 ? "list" : "lists"}` : undefined}
      actions={
        <Button size="sm" variant="secondary" icon="plus" onClick={actions.create}>
          New list
        </Button>
      }
    >
      {!lib.data ? (
        <div className="wl-lists">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="wl-listcard is-skeleton" aria-hidden>
              <span className="wl-skel wl-listcard__mosaic" />
              <span className="wl-skel wl-skel--line" />
            </div>
          ))}
        </div>
      ) : lists.length ? (
        <div className="wl-lists">
          {lists.map((l) => (
            <ListCard key={l.id} list={l} actions={actions} />
          ))}
          <button type="button" className="wl-listcard wl-listcard--new" onClick={actions.create}>
            <span className="wl-listcard__mosaic">
              <Icon name="plus" size={20} />
            </span>
            <span className="wl-listcard__name">New list</span>
          </button>
        </div>
      ) : (
        <div className="wl-blank">
          <Icon name="list" size={20} />
          <strong>No lists yet</strong>
          <p>Group titles your own way: a film club, a director's work, what to watch over the holidays. Add titles from any poster's ⋯ menu.</p>
          <Button variant="primary" icon="plus" onClick={actions.create}>
            New list
          </Button>
        </div>
      )}
    </Frame>
  );
}

function ListCard({ list, actions }: { list: CustomList; actions: ReturnType<typeof useListActions> }) {
  const { navigate } = useRouter();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const covers = list.items.slice(0, 4);
  return (
    <div className={`wl-listcard${menu ? " is-open" : ""}`}>
      <button type="button" className="wl-listcard__hit" onClick={() => navigate(customListPath(list.id))} aria-label={`${list.name}, ${list.items.length} titles`}>
        <span className={`wl-listcard__mosaic n${covers.length}`}>
          {covers.length ? covers.map((i) => <Poster key={`${i.mediaType}:${i.tmdbId}`} path={i.posterPath} title={i.title} size="w185" />) : <Icon name="film" size={20} />}
        </span>
        <span className="wl-listcard__name">{list.name}</span>
        <span className="wl-listcard__meta">
          {list.items.length} {list.items.length === 1 ? "title" : "titles"}
          {list.description && <span className="wl-listcard__desc"> · {list.description}</span>}
        </span>
      </button>
      <button type="button" className="wl-card__btn wl-listcard__more" aria-label={`Options for ${list.name}`} aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}>
        <Icon name="more" size={14} strokeWidth={2.5} />
      </button>
      {menu && (
        <Popover anchor={menu} onClose={() => setMenu(null)}>
          <button type="button" className="wl-pop__item" onClick={() => (setMenu(null), actions.rename(list))}>
            <Icon name="pencil" size={14} />
            <span>Rename</span>
          </button>
          <button type="button" className="wl-pop__item" onClick={() => (setMenu(null), actions.describe(list))}>
            <Icon name="note" size={14} />
            <span>{list.description ? "Edit description" : "Add description"}</span>
          </button>
          <div className="wl-pop__sep" />
          <button type="button" className="wl-pop__item wl-pop__item--danger" onClick={() => (setMenu(null), actions.remove(list))}>
            <Icon name="trash" size={14} />
            <span>Delete list</span>
          </button>
        </Popover>
      )}
    </div>
  );
}

/* ------------------------------------------------------------- one list */

export function ListPage({ id }: { id: string }) {
  const { navigate } = useRouter();
  const { prefs } = usePrefs();
  const lib = useLibrary();
  const actions = useListActions();
  const list = lib.data?.lists.find((l) => l.id === id);
  const fallback = LIST_SORTS.some((s) => s.value === prefs.defaultSort) ? prefs.defaultSort! : "added";
  const [sort, setSort] = useQueryParam("sort", fallback);
  const [stream, setStream] = useQueryParam("stream", "all");
  const items = list ? [...list.items].sort(CMP[sort] ?? CMP.added).map(entryToMedia) : [];
  const streaming = useStreaming(items, stream as StreamFilter);
  const crumbs = ["Watchlist", { label: "Lists", to: `${BASE}/lists` }];
  if (!lib.data) return <Frame crumbs={crumbs}>{null}</Frame>;
  if (!list)
    return (
      <Frame crumbs={[...crumbs, "Not found"]} title="List not found" subtitle="It may have been deleted.">
        <div>
          <Button variant="secondary" icon="list" onClick={() => navigate(`${BASE}/lists`)}>
            All lists
          </Button>
        </div>
      </Frame>
    );
  return (
    <Frame
      crumbs={[...crumbs, list.name]}
      title={list.name}
      subtitle={[`${list.items.length} ${list.items.length === 1 ? "title" : "titles"}`, list.description].filter(Boolean).join(" · ")}
      actions={
        <>
          <Button size="sm" variant="ghost" icon="pencil" onClick={() => actions.rename(list)}>
            Rename
          </Button>
          <Button size="sm" variant="ghost" icon="note" onClick={() => actions.describe(list)}>
            Description
          </Button>
          <Button size="sm" variant="ghost" icon="trash" onClick={() => actions.remove(list, () => navigate(`${BASE}/lists`))}>
            Delete
          </Button>
        </>
      }
    >
      <section className="wl-section">
      {list.items.length > 0 && (
        <div className="wl-shelfbar">
          <SortSelect value={sort} options={LIST_SORTS} onChange={setSort} />
          <StreamFilterSelect value={stream as StreamFilter} onChange={setStream} region={streaming.region} />
          <span className="wl-shelfbar__end">
            <GridSizePref />
          </span>
        </div>
      )}
      <MediaGrid
        items={streaming.items}
        corner={streaming.corner}
        loading={streaming.loading}
        keepWatched
        empty={
          list.items.length ? (
            stream === "on" ? `Nothing in this list is streaming in ${streaming.region}.` : `Everything in this list is streaming in ${streaming.region}.`
          ) : (
            <div className="wl-blank">
              <Icon name="list" size={20} />
              <strong>This list is empty</strong>
              <p>Use the ⋯ button on any poster, or Lists on a title's page, to add to it.</p>
            </div>
          )
        }
      />
      </section>
    </Frame>
  );
}
