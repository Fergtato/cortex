import { Extension } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import Suggestion from "@tiptap/suggestion";
import { availableBlocks, runFromSlash, type BlockDef, type BlockHost } from "./blocks";
import { fuzzyScore, suggestMenu } from "./suggestMenu";

/*
 * "/" command menu: type a slash at the start of a line or after a space to
 * insert any block. Grouped when browsing; ranked by a fuzzy match on the
 * title and keywords when filtering. The popup is the shared plain-DOM menu
 * (suggestMenu.ts).
 */

/** @deprecated name kept for callers; the host contract is BlockHost. */
export type SlashActions = BlockHost;

interface SlashOptions {
  /** Accessor so the menu always sees the host's current callbacks. */
  host: () => BlockHost;
}

export const SlashMenuKey = new PluginKey("slashCommands");

const GROUP_ORDER = ["Basic blocks", "Pages", "Media", "Advanced", "AI"];

export function filterBlocks(blocks: BlockDef[], query: string): BlockDef[] {
  const q = query.trim();
  if (!q) return [...blocks].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
  return blocks
    .map((b) => ({ b, s: Math.max(fuzzyScore(b.title, q) * 2, fuzzyScore(b.keywords, q), b.kbd && b.kbd === q ? 2000 : -1) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.b);
}

export const SlashCommands = Extension.create<SlashOptions>({
  name: "slashCommands",

  addOptions() {
    return { host: () => ({}) as BlockHost };
  },

  addProseMirrorPlugins() {
    const getHost = this.options.host;
    return [
      Suggestion<BlockDef>({
        editor: this.editor,
        pluginKey: SlashMenuKey,
        char: "/",
        // Block names have spaces ("to-do list"); the menu closes itself
        // once a spaced query matches nothing.
        allowSpaces: true,
        // Not inside code, where a slash is just a slash.
        allow: ({ state, range }) => !state.doc.resolve(range.from).parent.type.spec.code,
        items: ({ query, editor }) => {
          const list = filterBlocks(availableBlocks(editor, getHost()), query);
          return query.trim() ? list.map((b) => ({ ...b, group: undefined as unknown as BlockDef["group"] })) : list;
        },
        command: ({ editor, range, props }) => runFromSlash(editor, range, props, getHost()),
        render: suggestMenu<BlockDef>({
          className: "nx-menu--slash",
          label: "Insert block",
          row: (b) => ({ key: b.id, title: b.title, hint: b.hint, icon: b.icon, kbd: b.kbd, group: b.group }),
          empty: () => "No matching blocks",
          closeOnSpaceMiss: true,
        }),
      }),
    ];
  },
});
