import { useRef, useState } from "react";
import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { EIcon, type EIconName } from "./icons";
import { Menu, Popover } from "./Popover";

/*
 * Callout: a tinted box with an icon, for notes, tips and warnings. The kind
 * picks the icon and tint (theme tokens only); click the icon to change it.
 * Holds any blocks.
 */

export const CALLOUT_KINDS: { id: string; label: string; icon: EIconName }[] = [
  { id: "note", label: "Note", icon: "note" },
  { id: "info", label: "Info", icon: "info" },
  { id: "tip", label: "Tip", icon: "bulb" },
  { id: "success", label: "Success", icon: "success" },
  { id: "warning", label: "Warning", icon: "warning" },
  { id: "danger", label: "Danger", icon: "danger" },
];

const kindOf = (id: string) => CALLOUT_KINDS.find((k) => k.id === id) ?? CALLOUT_KINDS[0];

function CalloutView({ node, updateAttributes, editor }: NodeViewProps) {
  const kind = kindOf(node.attrs.kind);
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <NodeViewWrapper className="nx-callout" data-kind={kind.id}>
      <button
        ref={btn}
        type="button"
        className="nx-callout__icon"
        contentEditable={false}
        title={editor.isEditable ? "Change callout type" : kind.label}
        aria-label={`${kind.label} callout${editor.isEditable ? ", change type" : ""}`}
        disabled={!editor.isEditable}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((o) => !o)}
      >
        <EIcon name={kind.icon} size={18} />
      </button>
      <NodeViewContent className="nx-callout__body" />
      {open && (
        <Popover anchor={btn.current!} onClose={() => setOpen(false)} ignore={[btn.current]} label="Callout type">
          <Menu
            entries={CALLOUT_KINDS.map((k) => ({ key: k.id, label: k.label, lead: <span className="nx-callout-swatch" data-kind={k.id}><EIcon name={k.icon} size={14} /></span>, checked: k.id === kind.id, onSelect: () => updateAttributes({ kind: k.id }) }))}
            onClose={() => setOpen(false)}
          />
        </Popover>
      )}
    </NodeViewWrapper>
  );
}

export const Callout = Node.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,

  addAttributes() {
    return {
      kind: {
        default: "note",
        parseHTML: (el) => kindOf(el.getAttribute("data-kind") ?? "note").id,
        renderHTML: (attrs) => ({ "data-kind": attrs.kind }),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-callout]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { "data-callout": "" }), 0];
  },

  addKeyboardShortcuts() {
    return {
      // Backspace at the very start of an empty callout unwraps it.
      Backspace: ({ editor }) => {
        const { $from, empty } = editor.state.selection;
        if (!empty || $from.parentOffset !== 0) return false;
        for (let d = $from.depth; d > 0; d--) {
          if ($from.node(d).type.name === this.name) {
            if ($from.index(d) !== 0 || $from.node(d).childCount !== 1 || $from.parent.content.size !== 0) return false;
            return editor.commands.lift(this.name);
          }
        }
        return false;
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutView);
  },
});
