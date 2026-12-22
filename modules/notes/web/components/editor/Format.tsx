import { useRef, useState, type ReactNode } from "react";
import { BubbleMenu, type Editor } from "@tiptap/react";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { useAiStatus } from "@cortex/core";
import { EIcon, type EIconName } from "./icons";
import { Menu, Popover, kbd } from "./Popover";
import { ColorPicker } from "./ColorPicker";
import { TURN_TARGETS, currentTurn, turnInto } from "./blocks";
import type { LinkEditRequest } from "./LinkPopover";

/*
 * Text formatting, shared by the selection bubble and the toolbar: the
 * marks, the block type ("Turn into"), colour and link.
 */

export interface MarkDef {
  id: string;
  label: string;
  icon: EIconName;
  keys: string;
  active: (e: Editor) => boolean;
  run: (e: Editor) => void;
}

export const MARKS: MarkDef[] = [
  { id: "bold", label: "Bold", icon: "bold", keys: "Mod+B", active: (e) => e.isActive("bold"), run: (e) => e.chain().focus().toggleBold().run() },
  { id: "italic", label: "Italic", icon: "italic", keys: "Mod+I", active: (e) => e.isActive("italic"), run: (e) => e.chain().focus().toggleItalic().run() },
  { id: "underline", label: "Underline", icon: "underline", keys: "Mod+U", active: (e) => e.isActive("underline"), run: (e) => e.chain().focus().toggleUnderline().run() },
  { id: "strike", label: "Strikethrough", icon: "strike", keys: "Mod+Shift+S", active: (e) => e.isActive("strike"), run: (e) => e.chain().focus().toggleStrike().run() },
  { id: "code", label: "Inline code", icon: "code-inline", keys: "Mod+E", active: (e) => e.isActive("code"), run: (e) => e.chain().focus().toggleCode().run() },
];

/** A toolbar/bubble button that never takes focus from the editor. */
export function FBtn({ label, keys, icon, active, disabled, onClick, children, className, btnRef, expanded }: { label: string; keys?: string; icon?: EIconName; active?: boolean; disabled?: boolean; onClick: () => void; children?: ReactNode; className?: string; btnRef?: React.Ref<HTMLButtonElement>; expanded?: boolean }) {
  return (
    <button
      ref={btnRef}
      type="button"
      className={`nx-fbtn${className ? ` ${className}` : ""}`}
      title={keys ? `${label} (${kbd(keys)})` : label}
      aria-label={label}
      aria-pressed={active}
      aria-expanded={expanded}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
    >
      {icon && <EIcon name={icon} size={16} />}
      {children}
    </button>
  );
}

/** "Text ▾" — the block type of the selection, and a menu to change it. */
export function TurnIntoButton({ editor, compact }: { editor: Editor; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const now = currentTurn(editor);
  const def = TURN_TARGETS.find((t) => t.turn === now) ?? TURN_TARGETS[0];
  const turns = TURN_TARGETS.filter((t) => !t.needs || !!editor.schema.nodes[t.needs]);
  return (
    <>
      <FBtn btnRef={ref} label="Turn into" className="nx-fbtn--wide" active={open} expanded={open} onClick={() => setOpen(!open)}>
        {compact ? <EIcon name={def.icon} size={16} /> : <span className="nx-fbtn__text">{def.title}</span>}
        <EIcon name="chevron-down" size={12} />
      </FBtn>
      {open && (
        <Popover anchor={ref.current!} onClose={() => setOpen(false)} ignore={[ref.current]} label="Turn into">
          <Menu
            entries={[{ key: "h", heading: "Turn into" }, ...turns.map((t) => ({ key: t.id, label: t.title, icon: t.icon, checked: t.turn === now, onSelect: () => turnInto(editor, t.turn!) }))]}
            onClose={() => setOpen(false)}
          />
        </Popover>
      )}
    </>
  );
}

export function ColorButton({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const color = editor.getAttributes("textStyle").color as string | undefined;
  const hl = editor.isActive("highlight") ? (editor.getAttributes("highlight").color as string | undefined) : undefined;
  return (
    <>
      <FBtn btnRef={ref} label="Colour" active={open} expanded={open} onClick={() => setOpen(!open)} className="nx-fbtn--color">
        <span className="nx-fbtn__a" style={{ color: color ?? undefined, background: hl ?? undefined }}>
          A
        </span>
        <EIcon name="chevron-down" size={12} />
      </FBtn>
      {open && (
        <Popover anchor={ref.current!} onClose={() => setOpen(false)} ignore={[ref.current]} label="Colour">
          <ColorPicker editor={editor} onDone={() => setOpen(false)} />
        </Popover>
      )}
    </>
  );
}

/** Where a link edit should apply: the selection, or the caret. */
export function linkRequest(editor: Editor): LinkEditRequest {
  const { from, to } = editor.state.selection;
  return { from, to };
}

/**
 * The bubble over a text selection: block type, marks, link, colour and
 * (with an AI connected) Ask AI. Its BubbleMenu stays mounted: tippy moves
 * the element to <body>, so React must never unmount it; the host wraps it
 * in its own element. Visibility is decided in shouldShow from refs.
 */
export function FormatBubble({ editor, hidden, onAsk, onLink }: { editor: Editor; hidden: boolean; onAsk: () => void; onLink: (r: LinkEditRequest) => void }) {
  const status = useAiStatus();
  const ai = !!status.data?.available;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const [, force] = useState(0);
  return (
    <BubbleMenu
      editor={editor}
      pluginKey="formatBubble"
      updateDelay={120}
      tippyOptions={{ placement: "top", duration: [120, 80], maxWidth: "none", offset: [0, 8], zIndex: 80, onShow: () => force((n) => n + 1) }}
      shouldShow={({ editor: e, state, from, to }) => {
        if (hiddenRef.current || !e.isEditable || from === to) return false;
        const sel = state.selection;
        if (sel instanceof NodeSelection || !(sel instanceof TextSelection)) return false;
        if (e.isActive("codeBlock")) return false;
        return state.doc.textBetween(from, to).trim().length > 0;
      }}
    >
      <div className="nx-bubble" role="toolbar" aria-label="Format text">
        <TurnIntoButton editor={editor} />
        <span className="nx-sep" />
        {MARKS.map((m) => (
          <FBtn key={m.id} label={m.label} keys={m.keys} icon={m.icon} active={m.active(editor)} onClick={() => (m.run(editor), force((n) => n + 1))} />
        ))}
        <FBtn label="Link" keys="Mod+K" icon="link" active={editor.isActive("link")} onClick={() => onLink(linkRequest(editor))} />
        <ColorButton editor={editor} />
        {ai && (
          <>
            <span className="nx-sep" />
            <FBtn label="Ask AI" icon="sparkle" className="nx-fbtn--ai" onClick={onAsk}>
              <span className="nx-fbtn__text">Ask AI</span>
            </FBtn>
          </>
        )}
      </div>
    </BubbleMenu>
  );
}
