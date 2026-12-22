import type { Editor } from "@tiptap/react";
import { SELECT_COLORS } from "@cortex/icons/colors";
import { EIcon } from "./icons";

/*
 * Text colour and highlight, from the shared palette. Values are CSS
 * variables, so a colour follows the theme (light or dark) instead of being
 * a fixed hex. Older pages with hex colours still show them.
 */

const label = (c: string) => c[0].toUpperCase() + c.slice(1);
export const TEXT_COLORS = SELECT_COLORS.map((c) => ({ name: c, label: label(c), value: `var(--sel-${c})` }));
export const HIGHLIGHTS = SELECT_COLORS.map((c) => ({ name: c, label: label(c), value: `var(--nx-hl-${c})` }));

export function ColorPicker({ editor, onDone }: { editor: Editor; onDone: () => void }) {
  const textNow = (editor.getAttributes("textStyle").color as string | undefined) ?? null;
  const hlNow = editor.isActive("highlight") ? ((editor.getAttributes("highlight").color as string | undefined) ?? "var(--nx-hl-yellow)") : null;
  const setText = (v: string | null) => {
    if (v) editor.chain().focus().setColor(v).run();
    else editor.chain().focus().unsetColor().run();
    onDone();
  };
  const setHl = (v: string | null) => {
    if (v) editor.chain().focus().setHighlight({ color: v }).run();
    else editor.chain().focus().unsetHighlight().run();
    onDone();
  };
  return (
    <div className="nx-colors">
      <div className="nx-colors__head">Text</div>
      <div className="nx-colors__row" role="group" aria-label="Text colour">
        <button type="button" className="nx-swatch nx-swatch--text" aria-pressed={!textNow} title="Default" aria-label="Default text colour" onClick={() => setText(null)}>
          A
        </button>
        {TEXT_COLORS.map((c) => (
          <button key={c.name} type="button" className="nx-swatch nx-swatch--text" style={{ color: c.value }} aria-pressed={textNow === c.value} title={c.label} aria-label={`${c.label} text`} onClick={() => setText(c.value)}>
            A
          </button>
        ))}
      </div>
      <div className="nx-colors__head">Highlight</div>
      <div className="nx-colors__row" role="group" aria-label="Highlight">
        <button type="button" className="nx-swatch nx-swatch--none" aria-pressed={!hlNow} title="No highlight" aria-label="No highlight" onClick={() => setHl(null)}>
          <EIcon name="x" size={12} />
        </button>
        {HIGHLIGHTS.map((c) => (
          <button key={c.name} type="button" className="nx-swatch" style={{ background: c.value }} aria-pressed={hlNow === c.value} title={c.label} aria-label={`${c.label} highlight`} onClick={() => setHl(c.value)} />
        ))}
      </div>
    </div>
  );
}
