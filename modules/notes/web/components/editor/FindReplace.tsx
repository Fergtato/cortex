import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { Editor } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { EIcon } from "./icons";

/*
 * Find and replace in the open page (Ctrl/⌘+F in the editor). Matches are
 * decorations, so nothing is stored; the current one is selected and
 * scrolled to. Matching is literal, case-insensitive unless "Aa" is on.
 */

interface Match {
  from: number;
  to: number;
}
interface FindState {
  query: string;
  caseSensitive: boolean;
  index: number;
  matches: Match[];
  decos: DecorationSet;
}

export const findKey = new PluginKey<FindState>("nxFind");

function search(doc: PMNode, query: string, caseSensitive: boolean): Match[] {
  if (!query) return [];
  const needle = caseSensitive ? query : query.toLowerCase();
  const out: Match[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = "";
    node.forEach((child) => {
      text += child.isText ? child.text! : "￼";
    });
    const hay = caseSensitive ? text : text.toLowerCase();
    let i = hay.indexOf(needle);
    while (i >= 0 && out.length < 5000) {
      out.push({ from: pos + 1 + i, to: pos + 1 + i + needle.length });
      i = hay.indexOf(needle, i + Math.max(1, needle.length));
    }
    return false;
  });
  return out;
}

function decorate(doc: PMNode, matches: Match[], index: number) {
  return DecorationSet.create(
    doc,
    matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === index ? "nx-find nx-find--current" : "nx-find" })),
  );
}

export function findPlugin() {
  return new Plugin<FindState>({
    key: findKey,
    state: {
      init: () => ({ query: "", caseSensitive: false, index: 0, matches: [], decos: DecorationSet.empty }),
      apply(tr, prev) {
        const meta = tr.getMeta(findKey) as Partial<FindState> | undefined;
        if (!meta && !tr.docChanged) return prev;
        const query = meta?.query ?? prev.query;
        const caseSensitive = meta?.caseSensitive ?? prev.caseSensitive;
        const matches = search(tr.doc, query, caseSensitive);
        let index = meta?.index ?? prev.index;
        if (index >= matches.length) index = matches.length ? matches.length - 1 : 0;
        if (index < 0) index = 0;
        return { query, caseSensitive, index, matches, decos: decorate(tr.doc, matches, index) };
      },
    },
    props: {
      decorations: (state) => findKey.getState(state)?.decos,
    },
  });
}

export function FindPanel({ editor, onClose, replaceFirst }: { editor: Editor; onClose: () => void; replaceFirst?: boolean }) {
  const initial = (() => {
    const { from, to } = editor.state.selection;
    const sel = from !== to ? editor.state.doc.textBetween(from, to, " ") : "";
    return sel && sel.length < 80 && !sel.includes("\n") ? sel : findKey.getState(editor.state)?.query ?? "";
  })();
  const [query, setQuery] = useState(initial);
  const [replace, setReplace] = useState("");
  const [showReplace, setShowReplace] = useState(!!replaceFirst);
  const [, force] = useState(0);
  const findRef = useRef<HTMLInputElement>(null);
  const st = findKey.getState(editor.state);
  const caseSensitive = st?.caseSensitive ?? false;
  const count = st?.matches.length ?? 0;
  const index = st?.index ?? 0;

  const setMeta = (meta: Partial<FindState>, select = false) => {
    const tr = editor.state.tr.setMeta(findKey, meta).setMeta("addToHistory", false);
    editor.view.dispatch(tr);
    if (select) reveal();
    force((n) => n + 1);
  };
  const reveal = () => {
    const s = findKey.getState(editor.state);
    const m = s?.matches[s.index];
    if (!m) return;
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, m.from, m.to)).scrollIntoView());
  };

  useEffect(() => {
    findRef.current?.focus();
    findRef.current?.select();
    setMeta({ query: initial, index: 0 }, !!initial);
    const rerender = () => force((n) => n + 1);
    editor.on("transaction", rerender);
    return () => {
      editor.off("transaction", rerender);
      if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(findKey, { query: "" }).setMeta("addToHistory", false));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = (d: 1 | -1) => {
    if (!count) return;
    setMeta({ index: (index + d + count) % count }, true);
  };
  const replaceOne = () => {
    const s = findKey.getState(editor.state);
    const m = s?.matches[s.index];
    if (!m) return;
    const tr = editor.state.tr;
    if (replace) tr.insertText(replace, m.from, m.to);
    else tr.delete(m.from, m.to);
    editor.view.dispatch(tr);
    reveal();
  };
  const replaceAll = () => {
    const s = findKey.getState(editor.state);
    if (!s?.matches.length) return;
    const tr = editor.state.tr;
    for (let i = s.matches.length - 1; i >= 0; i--) {
      const m = s.matches[i];
      if (replace) tr.insertText(replace, m.from, m.to);
      else tr.delete(m.from, m.to);
    }
    editor.view.dispatch(tr);
  };
  const close = () => {
    onClose();
    editor.commands.focus();
  };
  const onKey = (e: ReactKeyboardEvent, which: "find" | "replace") => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (which === "replace") (e.metaKey || e.ctrlKey ? replaceAll : replaceOne)();
      else go(e.shiftKey ? -1 : 1);
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
      e.preventDefault();
      findRef.current?.select();
    }
  };

  return (
    <div className="nx-find-panel" role="search" aria-label="Find in page">
      <div className="nx-find-panel__row">
        <button type="button" className="nx-icon-btn" aria-label={showReplace ? "Hide replace" : "Show replace"} aria-expanded={showReplace} title="Replace" onClick={() => setShowReplace(!showReplace)}>
          <EIcon name={showReplace ? "chevron-down" : "chevron-right"} size={14} />
        </button>
        <input ref={findRef} className="nx-input" placeholder="Find" value={query} aria-label="Find" onChange={(e) => (setQuery(e.target.value), setMeta({ query: e.target.value, index: 0 }, !!e.target.value))} onKeyDown={(e) => onKey(e, "find")} />
        <span className="nx-find-panel__count" aria-live="polite">{query ? (count ? `${index + 1} of ${count}` : "No results") : ""}</span>
        <button type="button" className="nx-icon-btn" title="Match case" aria-label="Match case" aria-pressed={caseSensitive} onClick={() => setMeta({ caseSensitive: !caseSensitive, index: 0 })}>
          <EIcon name="case" size={16} />
        </button>
        <button type="button" className="nx-icon-btn" title="Previous (Shift+Enter)" aria-label="Previous match" disabled={!count} onClick={() => go(-1)}>
          <EIcon name="chevron-up" size={16} />
        </button>
        <button type="button" className="nx-icon-btn" title="Next (Enter)" aria-label="Next match" disabled={!count} onClick={() => go(1)}>
          <EIcon name="chevron-down" size={16} />
        </button>
        <button type="button" className="nx-icon-btn" title="Close (Esc)" aria-label="Close find" onClick={close}>
          <EIcon name="x" size={16} />
        </button>
      </div>
      {showReplace && (
        <div className="nx-find-panel__row nx-find-panel__row--replace">
          <input className="nx-input" placeholder="Replace with" value={replace} aria-label="Replace with" onChange={(e) => setReplace(e.target.value)} onKeyDown={(e) => onKey(e, "replace")} />
          <button type="button" className="nx-btn" disabled={!count} onClick={replaceOne}>
            Replace
          </button>
          <button type="button" className="nx-btn" disabled={!count} onClick={replaceAll}>
            All
          </button>
        </div>
      )}
    </div>
  );
}
