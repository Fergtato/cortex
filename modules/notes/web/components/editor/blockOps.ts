import type { Editor } from "@tiptap/core";
import type { Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";

/*
 * Blocks as the person sees them: a list item, or a block sitting directly
 * in the page or in a container (column, tab, toggle, callout, quote). The
 * block handle, its menu and the move/duplicate shortcuts all act on these.
 */

export interface BlockRef {
  pos: number;
  node: PMNode;
}

const ITEMS = new Set(["listItem", "taskItem"]);
const CONTAINERS = new Set(["doc", "column", "tab", "toggle", "callout", "blockquote"]);

export function isItem(node: PMNode) {
  return ITEMS.has(node.type.name);
}

/** The innermost block around a resolved position. */
export function blockAround($pos: ResolvedPos): BlockRef | null {
  for (let d = $pos.depth; d >= 1; d--) {
    const node = $pos.node(d);
    if (ITEMS.has(node.type.name)) return { pos: $pos.before(d), node };
    const parent = $pos.node(d - 1);
    if (node.isBlock && CONTAINERS.has(parent.type.name)) return { pos: $pos.before(d), node };
  }
  // A position between blocks (gap cursor, or just before an atom).
  const after = $pos.nodeAfter;
  if (after?.isBlock) return { pos: $pos.pos, node: after };
  return null;
}

/** The block the selection is in (or the selected block). */
export function selectedBlock(state: EditorState): BlockRef | null {
  const sel = state.selection;
  if (sel instanceof NodeSelection && sel.node.isBlock) return { pos: sel.from, node: sel.node };
  return blockAround(sel.$from);
}

/** A fresh, still-valid view of a block after other edits (by position). */
export function blockAt(state: EditorState, pos: number): BlockRef | null {
  if (pos < 0 || pos >= state.doc.content.size) return null;
  const node = state.doc.nodeAt(pos);
  return node?.isBlock ? { pos, node } : null;
}

function reselect(tr: Transaction, pos: number, node: PMNode) {
  const at = Math.min(pos, tr.doc.content.size);
  if (node.isTextblock || node.firstChild?.isTextblock || isItem(node) || node.childCount) {
    const $inside = tr.doc.resolve(Math.min(at + 1, tr.doc.content.size));
    tr.setSelection(Selection.near($inside, 1));
  } else if (NodeSelection.isSelectable(node)) {
    tr.setSelection(NodeSelection.create(tr.doc, at));
  }
}

/** Swaps a block with its previous (-1) or next (+1) sibling. */
export function moveBlock(editor: Editor, block: BlockRef, dir: -1 | 1): boolean {
  const { state } = editor;
  const $pos = state.doc.resolve(block.pos);
  const parent = $pos.parent;
  const index = $pos.index();
  const sibling = dir < 0 ? (index > 0 ? parent.child(index - 1) : null) : index + 1 < parent.childCount ? parent.child(index + 1) : null;
  if (!sibling) return false;
  // The first block of a toggle is its title, and a list item's first child
  // must stay a paragraph: keep those in place.
  if (parent.type.name === "toggle" && (index === 0 || (dir < 0 && index === 1))) return false;
  const tr = state.tr;
  const size = block.node.nodeSize;
  if (dir < 0) {
    const target = block.pos - sibling.nodeSize;
    tr.delete(block.pos, block.pos + size).insert(target, block.node);
    reselect(tr, target, block.node);
  } else {
    tr.delete(block.pos, block.pos + size);
    const target = block.pos + sibling.nodeSize;
    tr.insert(target, block.node);
    reselect(tr, target, block.node);
  }
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

export function duplicateBlock(editor: Editor, block: BlockRef): boolean {
  const tr = editor.state.tr;
  const at = block.pos + block.node.nodeSize;
  tr.insert(at, block.node.copy(block.node.content));
  reselect(tr, at, block.node);
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

export function deleteBlock(editor: Editor, block: BlockRef): boolean {
  const { state } = editor;
  const tr = state.tr.delete(block.pos, block.pos + block.node.nodeSize);
  const at = Math.min(block.pos, tr.doc.content.size);
  tr.setSelection(Selection.near(tr.doc.resolve(at), -1));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

/** Selects a block as a whole (atoms) or puts the caret in it. */
export function focusBlock(editor: Editor, block: BlockRef, whole = true) {
  const { state } = editor;
  const tr = state.tr;
  if (whole && NodeSelection.isSelectable(block.node)) tr.setSelection(NodeSelection.create(state.doc, block.pos));
  else tr.setSelection(Selection.near(state.doc.resolve(block.pos + 1)));
  editor.view.dispatch(tr);
  editor.view.focus();
}

/**
 * Adds an empty paragraph (or list item, inside a list) right after a block
 * and puts the caret in it. Returns the new caret position.
 */
export function insertParagraphAfter(editor: Editor, block: BlockRef, before = false): number {
  const { state } = editor;
  const schema = state.schema;
  const at = before ? block.pos : block.pos + block.node.nodeSize;
  const fresh = isItem(block.node)
    ? block.node.type.create(block.node.type.name === "taskItem" ? { checked: false } : null, schema.nodes.paragraph.create())
    : schema.nodes.paragraph.create();
  const tr = state.tr.insert(at, fresh);
  const caret = at + (isItem(block.node) ? 2 : 1);
  tr.setSelection(TextSelection.create(tr.doc, caret));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return caret;
}

/** The text range of a block, for "Turn into". Null for atoms. */
export function textRangeOf(block: BlockRef): { from: number; to: number } | null {
  if (block.node.isAtom || block.node.isLeaf) return null;
  return { from: block.pos + 1, to: block.pos + block.node.nodeSize - 1 };
}
