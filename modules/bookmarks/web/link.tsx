import { StoredImg, useRouter, type EmbedProps } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import { KIND_ICON } from "./components";
import "./bookmarks.css";
import { BASE, useIndex } from "./data";

/*
 * A bookmark shown in another app (Projects' references): the
 * "bookmarks.card" embed, attrs `{ id }`. Live, so a renamed bookmark or a
 * new preview shows up; a deleted one says so and offers to unlink.
 */

export function BookmarkCardEmbed({ attrs, remove }: EmbedProps) {
  const { navigate } = useRouter();
  const index = useIndex();
  const id = typeof attrs.id === "string" ? attrs.id : "";
  const b = index.byId.get(id);
  if (!index.loaded) return <div className="bm-embed bm-embed--loading" />;
  if (!b)
    return (
      <div className="bm-embed bm-embed--gone">
        <span>This bookmark was deleted.</span>
        <Button size="sm" variant="ghost" onClick={remove}>
          Unlink
        </Button>
      </div>
    );
  return (
    <button type="button" className="bm-embed" onClick={() => navigate(`${BASE}/r/${b.id}`)} title={b.url || b.title}>
      <span className="bm-embed__pic">{b.image ? <StoredImg src={b.image} alt="" loading="lazy" /> : <Icon name={KIND_ICON[b.kind]} size={20} />}</span>
      <span className="bm-embed__text">
        <span className="bm-embed__title">{b.title || b.host || "Untitled"}</span>
        <span className="bm-embed__site">
          <Icon name={KIND_ICON[b.kind]} size={12} />
          {b.site || b.host || "Bookmark"}
        </span>
      </span>
    </button>
  );
}
