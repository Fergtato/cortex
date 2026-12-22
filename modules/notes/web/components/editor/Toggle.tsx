import { Node, mergeAttributes } from "@tiptap/core";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type NodeViewProps,
} from "@tiptap/react";
import { EIcon } from "./icons";

function ToggleView({ node, updateAttributes }: NodeViewProps) {
  const open = node.attrs.open as boolean;
  const bordered = node.attrs.bordered as boolean;
  const empty = node.childCount < 2 || (node.childCount === 2 && node.child(1).content.size === 0);
  return (
    <NodeViewWrapper className="pt-toggle nx-toggle" data-open={open ? "true" : "false"} data-bordered={bordered ? "true" : "false"} data-empty={empty ? "true" : undefined}>
      <button
        type="button"
        className="pt-toggle-arrow nx-toggle__arrow"
        contentEditable={false}
        title={open ? "Collapse" : "Expand"}
        aria-label={open ? "Collapse" : "Expand"}
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => updateAttributes({ open: !open })}
      >
        <EIcon name="chevron-right" size={14} />
      </button>
      <NodeViewContent className="pt-toggle-body" />
      <button
        type="button"
        className={`pt-toggle-border-btn nx-toggle__border${bordered ? " active" : ""}`}
        contentEditable={false}
        title={bordered ? "Remove border" : "Add border"}
        aria-label="Border"
        aria-pressed={bordered}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => updateAttributes({ bordered: !bordered })}
      >
        <EIcon name="border" size={13} />
      </button>
    </NodeViewWrapper>
  );
}

/**
 * A toggle list: the first child block is the always-visible title; the rest
 * are shown/hidden by the arrow. Collapsing is done purely in CSS off the
 * `data-open` attribute, so it needs only one content hole.
 */
export const Toggle = Node.create({
  name: "toggle",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (el) => el.getAttribute("data-open") !== "false",
        renderHTML: (attrs) => ({ "data-open": attrs.open ? "true" : "false" }),
      },
      bordered: {
        default: false,
        parseHTML: (el) => el.getAttribute("data-bordered") === "true",
        renderHTML: (attrs) => ({ "data-bordered": attrs.bordered ? "true" : "false" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-toggle]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-toggle": "" }), 0];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ToggleView);
  },
});
