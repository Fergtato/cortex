import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Editor } from "@tiptap/react";
import { getMarkRange } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { EIcon } from "./icons";
import { Popover } from "./Popover";
import { copyText } from "./CodeBlock";

/*
 * Links: with the caret in a link, a small card shows where it goes with
 * Open, Edit, Copy and Remove. Ctrl/⌘+K (or the toolbar / selection bubble)
 * edits or adds a link. Ctrl/⌘-click opens a link straight away.
 */

/** A safe href, or null: http(s), mailto, tel, or a path inside Cortex. */
export function cleanHref(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (s.startsWith("/") && !s.startsWith("//")) return s;
  if (/^(mailto|tel):/i.test(s)) return s;
  if (/^[^\s@/]+@[^\s@/]+\.[a-z]{2,}$/i.test(s)) return `mailto:${s}`;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
  } catch {
    return null;
  }
}

export interface LinkEditRequest {
  from: number;
  to: number;
}

/** The link around the caret: its range and href. */
function linkAtCaret(editor: Editor): { from: number; to: number; href: string } | null {
  const { state } = editor;
  const { selection } = state;
  const type = state.schema.marks.link;
  if (!type) return null;
  const $pos = selection.$from;
  const range = getMarkRange($pos, type) ?? (selection.empty ? null : getMarkRange(state.doc.resolve(selection.from + 1), type));
  if (!range) return null;
  const mark = state.doc.nodeAt(range.from)?.marks.find((m) => m.type === type);
  return mark ? { ...range, href: mark.attrs.href as string } : null;
}

function rangeRect(editor: Editor, from: number, to: number): DOMRect | null {
  const max = editor.state.doc.content.size;
  if (to > max) return null;
  try {
    const a = editor.view.coordsAtPos(from);
    const b = editor.view.coordsAtPos(to, -1);
    return new DOMRect(Math.min(a.left, b.left), Math.min(a.top, b.top), Math.max(2, Math.abs(b.right - a.left)), Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top));
  } catch {
    return null;
  }
}

export function LinkPopover({ editor, request, onRequestDone, onEdit }: { editor: Editor; request: LinkEditRequest | null; onRequestDone: () => void; onEdit: (r: LinkEditRequest) => void }) {
  const [, force] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);

  useEffect(() => {
    const rerender = () => force((n) => n + 1);
    editor.on("selectionUpdate", rerender);
    editor.on("transaction", rerender);
    editor.on("focus", rerender);
    editor.on("blur", rerender);
    return () => {
      editor.off("selectionUpdate", rerender);
      editor.off("transaction", rerender);
      editor.off("focus", rerender);
      editor.off("blur", rerender);
    };
  }, [editor]);

  if (request) return <LinkEditor editor={editor} request={request} onDone={onRequestDone} />;

  // The read-only card: caret (not a selection) inside a link, editor focused.
  const { selection } = editor.state;
  if (!editor.isEditable || !editor.isFocused || !selection.empty) return null;
  const link = linkAtCaret(editor);
  if (!link || dismissed === link.from) return null;
  return (
    <Popover anchor={() => rangeRect(editor, link.from, link.to)} onClose={() => setDismissed(link.from)} label="Link" className="nx-link-card">
      <LinkCard editor={editor} link={link} onEdit={() => onEdit({ from: link.from, to: link.to })} />
    </Popover>
  );
}

function LinkCard({ editor, link, onEdit }: { editor: Editor; link: { from: number; to: number; href: string }; onEdit: () => void }) {
  const [copied, setCopied] = useState(false);
  const internal = link.href.startsWith("/");
  let shown = link.href;
  try {
    if (!internal && !/^(mailto|tel):/.test(link.href)) {
      const u = new URL(link.href);
      shown = u.host + (u.pathname === "/" ? "" : u.pathname) + u.search;
    }
  } catch {
    /* show as is */
  }
  return (
    <div className="nx-linkcard">
      <EIcon name="link" size={14} className="nx-linkcard__glyph" />
      <a className="nx-linkcard__url" href={link.href} target={internal ? undefined : "_blank"} rel="noopener noreferrer nofollow" title={link.href}>
        {shown}
      </a>
      <span className="nx-linkcard__actions">
        <button type="button" className="nx-icon-btn" title="Edit link" aria-label="Edit link" onClick={onEdit}>
          <EIcon name="note" size={14} />
        </button>
        <button
          type="button"
          className="nx-icon-btn"
          title={copied ? "Copied" : "Copy link"}
          aria-label="Copy link"
          onClick={async () => {
            setCopied(await copyText(link.href));
            window.setTimeout(() => setCopied(false), 1400);
          }}
        >
          <EIcon name={copied ? "check" : "copy"} size={14} />
        </button>
        <button type="button" className="nx-icon-btn" title="Remove link" aria-label="Remove link" onClick={() => editor.chain().focus().setTextSelection({ from: link.from, to: link.to }).unsetLink().setTextSelection(link.to).run()}>
          <EIcon name="unlink" size={14} />
        </button>
      </span>
    </div>
  );
}

function LinkEditor({ editor, request, onDone }: { editor: Editor; request: LinkEditRequest; onDone: () => void }) {
  const [existing] = useState(() => {
    const { state } = editor;
    const type = state.schema.marks.link;
    const range = getMarkRange(state.doc.resolve(request.from), type) ?? getMarkRange(state.doc.resolve(Math.min(request.from + 1, state.doc.content.size)), type);
    const mark = range ? state.doc.nodeAt(range.from)?.marks.find((m) => m.type === type) : undefined;
    return range && mark && (request.from === request.to || (range.from <= request.from && range.to >= request.to)) ? { ...range, href: mark.attrs.href as string } : null;
  });
  const [url, setUrl] = useState(existing?.href ?? "");
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const needsText = !existing && request.from === request.to;

  const finish = () => {
    onDone();
    editor.commands.focus();
  };
  const apply = () => {
    // The document may have changed under the popover (collaborative edits
    // don't exist, but undo does): give up rather than touch a stale range.
    if (request.to > editor.state.doc.content.size) return finish();
    if (!url.trim()) {
      if (existing) editor.chain().focus().setTextSelection({ from: existing.from, to: existing.to }).unsetLink().setTextSelection(existing.to).run();
      return finish();
    }
    const href = cleanHref(url);
    if (!href) return setError("Use a web address, an email or a /path");
    if (existing) {
      editor.chain().focus().setTextSelection({ from: existing.from, to: existing.to }).setLink({ href }).setTextSelection(existing.to).run();
    } else if (needsText) {
      const label = text.trim() || url.trim();
      editor
        .chain()
        .focus()
        .insertContentAt(request.from, { type: "text", text: label, marks: [{ type: "link", attrs: { href } }] })
        .command(({ tr }) => {
          const end = request.from + label.length;
          tr.setSelection(TextSelection.create(tr.doc, end)).removeStoredMark(editor.schema.marks.link);
          return true;
        })
        .run();
    } else {
      editor.chain().focus().setTextSelection({ from: request.from, to: request.to }).setLink({ href }).setTextSelection(request.to).run();
    }
    finish();
  };
  const onKey = (e: ReactKeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      apply();
    }
  };

  return (
    <Popover anchor={() => rangeRect(editor, request.from, request.to)} onClose={finish} takeFocus label="Edit link">
      <div className="nx-linkedit">
        {needsText && (
          <input className="nx-input" placeholder="Text to show" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} />
        )}
        <div className="nx-linkedit__row">
          <input ref={input} data-autofocus className="nx-input" placeholder="Paste a link or a /notes path" value={url} onChange={(e) => (setUrl(e.target.value), setError(""))} onKeyDown={onKey} aria-label="Link address" />
          <button type="button" className="nx-btn nx-btn--primary" onClick={apply}>
            {existing ? "Save" : "Add"}
          </button>
        </div>
        {error ? <p className="nx-linkedit__error" role="alert">{error}</p> : existing ? (
          <button type="button" className="nx-linkedit__remove" onClick={() => (setUrl(""), editor.chain().focus().setTextSelection({ from: existing.from, to: existing.to }).unsetLink().setTextSelection(existing.to).run(), onDone())}>
            <EIcon name="unlink" size={13} />
            Remove link
          </button>
        ) : null}
      </div>
    </Popover>
  );
}
