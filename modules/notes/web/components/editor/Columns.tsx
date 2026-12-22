import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { EIcon } from "./icons";

const MIN = 2;
const MAX = 5;

function ColumnsView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const borders = node.attrs.borders as boolean;
  const count = node.childCount;

  const addColumn = () => {
    if (count >= MAX) return;
    const pos = getPos();
    if (pos == null) return;
    const end = pos + node.nodeSize - 1; // just inside the closing token
    editor
      .chain()
      .focus()
      .insertContentAt(end, { type: "column", content: [{ type: "paragraph" }] })
      .run();
  };

  // Removing the last column keeps its writing: its blocks move to the end
  // of the column before it.
  const removeColumn = () => {
    if (count <= MIN) return;
    const pos = getPos();
    if (pos == null) return;
    let childPos = pos + 1;
    for (let i = 0; i < count - 1; i++) childPos += node.child(i).nodeSize;
    const last = node.child(count - 1);
    const keep = last.textContent.trim().length > 0 || last.childCount > 1;
    editor
      .chain()
      .focus()
      .command(({ tr }) => {
        tr.delete(childPos, childPos + last.nodeSize);
        if (keep) tr.insert(childPos - 1, last.content); // inside the previous column's end
        return true;
      })
      .run();
  };

  const stop = (e: React.MouseEvent) => e.preventDefault();
  return (
    <NodeViewWrapper className="pt-columns nx-columns" data-borders={borders ? "true" : "false"}>
      <div className="nx-columns__bar" contentEditable={false} data-nx-own="">
        <button type="button" className="nx-icon-btn" title="Add column" aria-label="Add column" disabled={count >= MAX} onMouseDown={stop} onClick={addColumn}>
          <EIcon name="plus" size={14} />
        </button>
        <button type="button" className="nx-icon-btn" title="Remove last column (its text moves left)" aria-label="Remove last column" disabled={count <= MIN} onMouseDown={stop} onClick={removeColumn}>
          <EIcon name="minus" size={14} />
        </button>
        <button type="button" className="nx-icon-btn" title={borders ? "Hide dividers" : "Show dividers"} aria-label="Dividers" aria-pressed={borders} onMouseDown={stop} onClick={() => updateAttributes({ borders: !borders })}>
          <EIcon name="border" size={14} />
        </button>
        <span className="nx-columns__count">{count} columns</span>
      </div>
      <NodeViewContent className="pt-columns-row" />
    </NodeViewWrapper>
  );
}

export const Columns = Node.create({
  name: "columns",
  group: "block",
  content: "column{2,5}",
  isolating: true,

  addAttributes() {
    return {
      borders: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-borders") === "true",
        renderHTML: (attrs) => ({ "data-borders": attrs.borders ? "true" : "false" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-columns]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-columns": "" }), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ColumnsView);
  },
});

export const Column = Node.create({
  name: "column",
  content: "block+",
  isolating: true,

  parseHTML() {
    return [{ tag: "div[data-column]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-column": "", class: "pt-column" }), 0];
  },
});
