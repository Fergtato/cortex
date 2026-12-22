import { useEffect, useRef, useState } from "react";
import CodeBlockBase from "@tiptap/extension-code-block";
import { NodeViewContent, NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { EIcon } from "./icons";
import { LANGUAGES, highlightPlugin, normalizeLanguage } from "./highlight";

/*
 * Code blocks with a language picker, a copy button and highlighting
 * (highlight.ts). Tab indents inside code; Enter three times or ↓ at the end
 * leaves the block (Tiptap's own).
 */

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the old way (plain-http LANs have no clipboard API) */
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

function CodeView({ node, updateAttributes, editor }: NodeViewProps) {
  const lang = normalizeLanguage(node.attrs.language);
  const [copied, setCopied] = useState<"" | "ok" | "fail">("");
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = async () => {
    const ok = await copyText(node.textContent);
    setCopied(ok ? "ok" : "fail");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(""), 1600);
  };
  return (
    <NodeViewWrapper className="nx-code" data-language={lang || undefined}>
      <div className="nx-code__bar" contentEditable={false}>
        {editor.isEditable ? (
          <label className="nx-code__lang">
            <span className="cx-sr">Language</span>
            <select value={lang} onChange={(e) => updateAttributes({ language: e.target.value || null })}>
              {LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
            <EIcon name="chevron-down" size={12} />
          </label>
        ) : (
          <span className="nx-code__lang">{LANGUAGES.find((l) => l.id === lang)?.label}</span>
        )}
        <button type="button" className="nx-code__copy" onMouseDown={(e) => e.preventDefault()} onClick={() => void copy()} aria-live="polite">
          <EIcon name={copied === "ok" ? "check" : "copy"} size={14} />
          {copied === "ok" ? "Copied" : copied === "fail" ? "Couldn't copy" : "Copy"}
        </button>
      </div>
      <pre spellCheck={false}>
        <NodeViewContent as="code" className={lang ? `language-${lang}` : undefined} />
      </pre>
    </NodeViewWrapper>
  );
}

export const CodeBlock = CodeBlockBase.extend({
  addAttributes() {
    return {
      language: {
        default: null,
        parseHTML: (el) => {
          const code = el.querySelector("code") ?? el;
          const cls = [...code.classList].find((c) => c.startsWith("language-"));
          return normalizeLanguage(cls?.slice(9) ?? el.getAttribute("data-language")) || null;
        },
        rendered: false,
      },
    };
  },

  renderHTML({ node }) {
    const lang = node.attrs.language as string | null;
    return ["pre", lang ? { "data-language": lang } : {}, ["code", lang ? { class: `language-${lang}` } : {}, 0]];
  },

  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      Tab: ({ editor }) => (editor.isActive("codeBlock") ? editor.commands.insertContent("  ") : false),
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(CodeView);
  },

  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), highlightPlugin()];
  },
});
