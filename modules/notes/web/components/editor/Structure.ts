import { Extension } from "@tiptap/core";
import { NodeSelection, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { deleteBlock, duplicateBlock, moveBlock, selectedBlock } from "./blockOps";

/*
 * Moving around blocks that aren't text (images, embeds, dividers, tables):
 *  - the page always ends in an empty paragraph, so there's room to type
 *    after the last block;
 *  - typing while a whole block is selected writes in a new paragraph
 *    below it instead of replacing the block;
 *  - Ctrl/⌘+Shift+↑/↓ moves the current block, Ctrl/⌘+D duplicates it,
 *    Delete/Backspace remove a selected block (ProseMirror's own).
 * Arrow keys reach atoms as a node selection, and the gap cursor (StarterKit)
 * appears between two blocks that can't hold a caret.
 */

const trailingKey = new PluginKey("nxTrailing");

export const Structure = Extension.create({
  name: "nxStructure",

  addKeyboardShortcuts() {
    const withBlock = (fn: (b: NonNullable<ReturnType<typeof selectedBlock>>) => boolean) => () => {
      const b = selectedBlock(this.editor.state);
      return b ? fn(b) : false;
    };
    return {
      "Mod-Shift-ArrowUp": withBlock((b) => moveBlock(this.editor, b, -1)),
      "Mod-Shift-ArrowDown": withBlock((b) => moveBlock(this.editor, b, 1)),
      "Mod-d": withBlock((b) => duplicateBlock(this.editor, b)),
      // A selected block (image, embed, divider…) goes with one key.
      Delete: () => {
        const sel = this.editor.state.selection;
        if (sel instanceof NodeSelection && sel.node.isBlock) return deleteBlock(this.editor, { pos: sel.from, node: sel.node });
        return false;
      },
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: trailingKey,
        appendTransaction: (_trs, _old, state) => {
          if (state.doc.lastChild?.type.name === "paragraph") return null;
          return state.tr.insert(state.doc.content.size, state.schema.nodes.paragraph.create()).setMeta("addToHistory", false);
        },
      }),
      new Plugin({
        props: {
          handleTextInput: (view, _from, _to, text) => {
            const sel = view.state.selection;
            if (!(sel instanceof NodeSelection) || !sel.node.isBlock || sel.node.isTextblock) return false;
            const at = sel.to;
            const $at = view.state.doc.resolve(at);
            const tr = view.state.tr;
            if ($at.nodeAfter?.type.name === "paragraph" && $at.nodeAfter.childCount === 0) {
              tr.insertText(text, at + 1);
              tr.setSelection(TextSelection.create(tr.doc, at + 1 + text.length));
            } else {
              tr.insert(at, view.state.schema.nodes.paragraph.create(null, view.state.schema.text(text)));
              tr.setSelection(TextSelection.create(tr.doc, at + 1 + text.length));
            }
            view.dispatch(tr.scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});
