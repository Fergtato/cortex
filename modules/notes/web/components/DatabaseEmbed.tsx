import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { useEmbed } from "@cortex/core";

/*
 * A list shown inside a page. The list itself (either type) is the Lists
 * app's "lists.list" embed, found through the registry, so Notes never
 * imports Lists. Node name and attributes are unchanged from when lists
 * lived in Notes, so existing pages keep working.
 */
function EmbedView({ node, updateAttributes, deleteNode, selected }: NodeViewProps) {
  const embed = useEmbed("lists.list");
  return (
    <NodeViewWrapper
      className={`db-embed nx-embed${selected ? " is-selected" : ""}`}
      contentEditable={false}
      // Keep all interaction inside the embed: don't let ProseMirror handle
      // these events (which would steal focus from inputs and hijack typing).
      onMouseDown={(e: ReactMouseEvent) => e.stopPropagation()}
      onKeyDown={(e: ReactKeyboardEvent) => e.stopPropagation()}
    >
      {embed ? (
        <embed.Component attrs={node.attrs} update={(patch) => updateAttributes(patch)} remove={() => deleteNode()} />
      ) : (
        <div className="db-embed-empty">
          <span className="db-embed-msg">Lists isn't installed</span>
        </div>
      )}
    </NodeViewWrapper>
  );
}

/** Block node that displays a list inline within a page. */
export const DatabaseEmbed = Node.create({
  name: "databaseEmbed",
  group: "block",
  atom: true,
  // Selectable so arrow keys, Backspace and the block handle can reach it;
  // clicks inside never select it (see stopEvent below).
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      dbId: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-db-id"),
        renderHTML: (attrs) => ({ "data-db-id": attrs.dbId }),
      },
      // Which of an advanced list's views this embed shows (view config itself
      // lives on the view, shared everywhere).
      viewId: {
        default: null,
        parseHTML: (el) => el.getAttribute("data-view-id"),
        renderHTML: (attrs) => (attrs.viewId ? { "data-view-id": attrs.viewId } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-database-embed]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-database-embed": "" })];
  },

  addNodeView() {
    // Everything inside belongs to the list: ProseMirror never sees it.
    return ReactNodeViewRenderer(EmbedView, { stopEvent: () => true });
  },
});
