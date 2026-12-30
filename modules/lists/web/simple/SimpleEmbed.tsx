import { useDialog } from "@cortex/core";
import { Icon } from "hexium";
import type { ListItem } from "../../shared/types";
import type { SimpleList } from "../types";
import { useItemActions, useItems, useSectionActions, useSections, useToday } from "./api";
import { ItemCheck, ItemMeta, QuickAdd, useLabelMap } from "./parts";

/*
 * A compact simple list: open items by section, tick to complete, add at the
 * bottom. Used inside Notes pages and on Home dashboards.
 */

const byPos = (a: ListItem, b: ListItem) => a.position - b.position || a.createdAt.localeCompare(b.createdAt);

export function CompactItems({ items, plain, today, listNames }: { items: ListItem[]; plain?: boolean; today: string; listNames?: Map<string, string> }) {
  const actions = useItemActions();
  const labels = useLabelMap();
  return (
    <ul className="ls-items ls-items--compact">
      {items.map((it) => (
        <li key={it.id} className={`ls-item ls-item--compact${it.parentId ? " ls-item--sub" : ""}${it.done ? " is-done" : ""}`}>
          <ItemCheck item={it} plain={plain} onToggle={() => actions.complete(it.id, !it.done, today)} />
          <div className="ls-item__body">
            <span className="ls-item__title ls-item__title--static">{it.title || "Untitled"}</span>
            <ItemMeta item={it} today={today} labels={labels} listName={listNames?.get(it.listId)} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function SimpleEmbed({ list, limit }: { list: SimpleList; limit?: number }) {
  const today = useToday();
  const dialog = useDialog();
  const sectionActions = useSectionActions(list.id);
  const items = useItems({ list: list.id });
  const sections = (useSections(list.id).data ?? []).slice().sort((a, b) => a.position - b.position);
  const open = (items.data ?? []).filter((i) => !i.done);
  const kids = (id: string) => open.filter((i) => i.parentId === id).sort(byPos);
  const flat = (sid: string | null) => open.filter((i) => !i.parentId && i.sectionId === sid).sort(byPos).flatMap((i) => [i, ...kids(i.id)]);
  const groups = [
    { id: "none", name: "", items: flat(null) },
    ...sections.map((s) => ({ id: s.id, name: s.name, items: flat(s.id) })),
  ].filter((g) => g.items.length || (g.id !== "none" && limit === undefined));
  const addSection = async () => {
    const name = (await dialog.prompt("New section"))?.trim();
    if (name) await sectionActions.create({ name: name.slice(0, 200), position: (sections.at(-1)?.position ?? -1) + 1 });
  };
  let shown = 0;
  const plain = list.layout === "plain";

  return (
    <div className="ls-embed">
      {groups.map((g) => {
        if (limit !== undefined && shown >= limit) return null;
        const part = limit !== undefined ? g.items.slice(0, limit - shown) : g.items;
        shown += part.length;
        return (
          <div key={g.id} className="ls-embed__group">
            {g.name && <div className="ls-embed__section">{g.name}</div>}
            {part.length > 0 && <CompactItems items={part} plain={plain} today={today} />}
            {part.length === 0 && <p className="ls-embed__none">Nothing open. Type /{g.name.split(" ")[0].toLowerCase()} below to add here.</p>}
          </div>
        );
      })}
      {items.isSuccess && open.length === 0 && !sections.length && <p className="ls-empty ls-empty--small">All done.</p>}
      {limit !== undefined && open.length > shown && <p className="ls-hint">{open.length - shown} more</p>}
      <QuickAdd listId={list.id} today={today} />
      {limit === undefined && (
        <button type="button" className="ls-embed__addsec" onClick={() => void addSection()}>
          <Icon name="plus" size={12} /> Add section
        </button>
      )}
    </div>
  );
}
