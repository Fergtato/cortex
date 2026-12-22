import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { InputRule, Mark, Node, mergeAttributes, nodeInputRule, type Editor } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { EIcon } from "./icons";
import { Popover } from "./Popover";

/*
 * Smaller editor pieces: underline, a live table of contents, and LaTeX
 * equations (KaTeX, loaded on first use as its own chunk).
 */

/* ------------------------------------------------------------ underline */

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    nxUnderline: { toggleUnderline: () => ReturnType };
  }
}

export const Underline = Mark.create({
  name: "underline",
  parseHTML() {
    return [{ tag: "u" }, { style: "text-decoration", consuming: false, getAttrs: (v) => (typeof v === "string" && v.includes("underline") ? {} : false) }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["u", mergeAttributes(HTMLAttributes), 0];
  },
  addCommands() {
    return { toggleUnderline: () => ({ commands }) => commands.toggleMark(this.name) };
  },
  addKeyboardShortcuts() {
    return { "Mod-u": () => this.editor.commands.toggleUnderline() };
  },
});

/* ---------------------------------------------------- table of contents */

interface Heading {
  pos: number;
  level: number;
  text: string;
}

function headingsOf(editor: Editor): Heading[] {
  const out: Heading[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading") {
      out.push({ pos, level: node.attrs.level, text: node.textContent });
      return false;
    }
    return true;
  });
  return out;
}

function TocView({ editor, selected }: NodeViewProps) {
  const [items, setItems] = useState<Heading[]>(() => headingsOf(editor));
  useEffect(() => {
    let t = 0;
    const update = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => setItems(headingsOf(editor)), 150);
    };
    editor.on("update", update);
    return () => {
      window.clearTimeout(t);
      editor.off("update", update);
    };
  }, [editor]);
  const min = Math.min(...items.map((h) => h.level), 3);
  const go = (h: Heading) => {
    const dom = editor.view.nodeDOM(h.pos);
    if (dom instanceof HTMLElement) dom.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    const pos = Math.min(h.pos + 1 + h.text.length, editor.state.doc.content.size);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)));
    editor.view.focus();
  };
  return (
    <NodeViewWrapper className={`nx-toc${selected ? " is-selected" : ""}`} contentEditable={false}>
      <div className="nx-toc__head">
        <EIcon name="toc" size={14} />
        Contents
      </div>
      {items.length === 0 ? (
        <p className="nx-toc__empty">Add headings to this page and they appear here.</p>
      ) : (
        <ol className="nx-toc__list">
          {items.map((h) => (
            <li key={h.pos} style={{ paddingLeft: `${(h.level - min) * 16}px` }}>
              <button type="button" className="nx-toc__item" data-level={h.level} data-nx-own="" onClick={() => go(h)}>
                {h.text || "Untitled heading"}
              </button>
            </li>
          ))}
        </ol>
      )}
    </NodeViewWrapper>
  );
}

export const TableOfContents = Node.create({
  name: "tableOfContents",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  parseHTML() {
    return [{ tag: "div[data-toc]" }];
  },
  renderHTML() {
    return ["div", { "data-toc": "" }];
  },
  addNodeView() {
    return ReactNodeViewRenderer(TocView, { stopEvent: ({ event }) => !!(event.target as Element | null)?.closest?.("[data-nx-own]") });
  },
});

/* ------------------------------------------------------------- equations */

type Katex = typeof import("katex").default;
let katexPromise: Promise<Katex> | null = null;
function loadKatex(): Promise<Katex> {
  katexPromise ??= import("./katex").then((m) => m.default);
  return katexPromise;
}

function useKatexHtml(latex: string, display: boolean): { html: string; error: string } {
  const [out, setOut] = useState({ html: "", error: "" });
  useEffect(() => {
    let live = true;
    if (!latex.trim()) {
      setOut({ html: "", error: "" });
      return;
    }
    loadKatex()
      .then((k) => {
        if (!live) return;
        try {
          // trust: false keeps \href, \includegraphics and friends out.
          setOut({ html: k.renderToString(latex, { displayMode: display, throwOnError: true, trust: false, strict: "ignore", maxSize: 50, maxExpand: 500 }), error: "" });
        } catch (e) {
          setOut({ html: "", error: e instanceof Error ? e.message.replace(/^KaTeX parse error: /, "") : "Can't read this equation" });
        }
      })
      .catch(() => live && setOut({ html: "", error: "Couldn't load the equation renderer" }));
    return () => {
      live = false;
    };
  }, [latex, display]);
  return out;
}

function MathEditor({ value, onChange, onDone, multiline }: { value: string; onChange: (v: string) => void; onDone: () => void; multiline: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    e.stopPropagation();
    if (e.key === "Escape" || (e.key === "Enter" && (!multiline || e.metaKey || e.ctrlKey || !e.shiftKey))) {
      e.preventDefault();
      onDone();
    }
  };
  return (
    <div className="nx-math-edit">
      <textarea ref={ref} className="nx-math-edit__input" value={value} rows={multiline ? 3 : 1} spellCheck={false} placeholder="E = mc^2" onChange={(e) => onChange(e.target.value)} onKeyDown={onKey} />
      <div className="nx-math-edit__foot">
        <span>LaTeX · {multiline ? "Shift+Enter for a new line" : "Enter to finish"}</span>
        <button type="button" className="nx-btn nx-btn--primary" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}

function MathView({ node, updateAttributes, editor, selected, getPos }: NodeViewProps) {
  const block = node.type.name === "mathBlock";
  const latex = (node.attrs.latex as string) ?? "";
  const [editing, setEditing] = useState(() => editor.isEditable && !latex);
  const anchor = useRef<HTMLElement>(null);
  const { html, error } = useKatexHtml(latex, block);
  const done = () => {
    setEditing(false);
    const pos = typeof getPos === "function" ? getPos() : undefined;
    if (pos !== undefined) {
      const after = pos + node.nodeSize;
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(Math.min(after, editor.state.doc.content.size)))));
    }
    editor.view.focus();
  };
  const Tag = block ? "div" : "span";
  return (
    <NodeViewWrapper as={Tag} className={`nx-math ${block ? "nx-math--block" : "nx-math--inline"}${selected ? " is-selected" : ""}${!latex ? " is-empty" : ""}`} contentEditable={false}>
      <Tag
        ref={anchor as never}
        className="nx-math__out"
        role={editor.isEditable ? "button" : undefined}
        tabIndex={-1}
        title={editor.isEditable ? "Edit equation" : undefined}
        data-nx-own=""
        onClick={() => editor.isEditable && setEditing(true)}
        {...(html ? { dangerouslySetInnerHTML: { __html: html } } : {})}
      >
        {html ? undefined : error ? <span className="nx-math__err">{error}</span> : <span className="nx-math__ph">{block ? "Add an equation" : "Equation"}</span>}
      </Tag>
      {editing && anchor.current && (
        <Popover anchor={anchor.current} onClose={done} takeFocus label="Edit equation">
          <MathEditor value={latex} multiline={block} onChange={(v) => updateAttributes({ latex: v })} onDone={done} />
        </Popover>
      )}
    </NodeViewWrapper>
  );
}

const mathAttrs = {
  latex: {
    default: "",
    parseHTML: (el: HTMLElement) => el.getAttribute("data-latex") ?? el.textContent ?? "",
    renderHTML: (a: Record<string, unknown>) => ({ "data-latex": a.latex }),
  },
};

export const MathBlock = Node.create({
  name: "mathBlock",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => mathAttrs,
  parseHTML: () => [{ tag: "div[data-math-block]" }],
  renderHTML: ({ node, HTMLAttributes }) => ["div", { "data-math-block": "", ...HTMLAttributes }, node.attrs.latex],
  renderText: ({ node }) => `$$${node.attrs.latex}$$`,
  addInputRules() {
    return [nodeInputRule({ find: /^\$\$\s$/, type: this.type })];
  },
  addNodeView: () => ReactNodeViewRenderer(MathView, { stopEvent: ({ event }) => !!(event.target as Element | null)?.closest?.("[data-nx-own]") }),
});

export const MathInline = Node.create({
  name: "mathInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => mathAttrs,
  parseHTML: () => [{ tag: "span[data-math]" }],
  renderHTML: ({ node, HTMLAttributes }) => ["span", { "data-math": "", ...HTMLAttributes }, node.attrs.latex],
  renderText: ({ node }) => `$${node.attrs.latex}$`,
  addInputRules() {
    // $x^2$ typed inline (not $$, and not a price like "$5 and $6").
    return [
      new InputRule({
        find: /(^|\s)\$([^$\s](?:[^$]*[^$\s])?)\$$/,
        handler: ({ state, range, match }) => {
          state.tr.replaceWith(range.from + match[1].length, range.to, this.type.create({ latex: match[2] }));
        },
      }),
    ];
  },
  addNodeView: () => ReactNodeViewRenderer(MathView, { stopEvent: ({ event }) => !!(event.target as Element | null)?.closest?.("[data-nx-own]") }),
});
