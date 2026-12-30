import { Extension, type Editor } from "@tiptap/core";
import type { OwnLink } from "./ownLinks";
import { Plugin } from "@tiptap/pm/state";
import { storeImageFile, uploadFile } from "@cortex/core";
import { markdownToHtml } from "../../lib/markdown";
import { findPlugin } from "./FindReplace";
import type { LinkEditRequest } from "./LinkPopover";

/*
 * Editor-wide behaviour that isn't a node:
 *  - Ctrl/⌘+K edits the link at the selection (and keeps the shell's global
 *    search from opening), Ctrl/⌘+F opens find, Ctrl/⌘+H find and replace;
 *  - Ctrl/⌘-click opens a link (a plain click puts the caret in it);
 *  - dropping or pasting files uploads them: images, videos, other files;
 *  - pasting plain text that looks like Markdown converts it to blocks.
 */

export interface BehaviorHost {
  /** Another app's page by its address on this site, or null when it has no known name. */
  ownLink: (path: string) => OwnLink | null;
  editLink: (r: LinkEditRequest) => void;
  openFind: (replace: boolean) => void;
}

const MD_HINT = /^(#{1,6}\s|[-*+]\s+\S|\d+[.)]\s+\S|>\s|```|\|.*\|\s*$|- \[[ xX]\]\s)/m;
const MD_INLINE = /\*\*[^*\n]+\*\*|\[[^\]\n]+\]\((https?:\/\/|mailto:|\/)[^)\s]+\)|`[^`\n]+`/;

/** True when pasted plain text is probably Markdown worth converting. */
export function looksLikeMarkdown(text: string): boolean {
  if (text.length > 200_000) return false;
  const multi = text.includes("\n");
  return MD_HINT.test(text) || (multi && MD_INLINE.test(text)) || (!multi && /\*\*[^*\n]+\*\*|\[[^\]\n]+\]\(https?:\/\/[^)\s]+\)/.test(text));
}

async function insertFiles(editor: Editor, files: File[], at: number | null) {
  for (const file of files) {
    let node: { type: string; attrs: Record<string, unknown> } | null = null;
    try {
      if (file.type.startsWith("image/") && file.type !== "image/svg+xml") node = { type: "resizableImage", attrs: { src: await storeImageFile(file) } };
      else if (/^video\/(mp4|webm)$/.test(file.type)) node = { type: "videoEmbed", attrs: { src: await uploadFile(file, file.name || "video") } };
      else node = { type: "fileBlock", attrs: { src: await uploadFile(file, file.name || "file"), name: file.name || "file", size: file.size, type: file.type || "" } };
    } catch (e) {
      console.error("[notes] upload failed:", e);
      continue;
    }
    if (editor.isDestroyed) return;
    const pos = at === null ? editor.state.selection.to : Math.min(at, editor.state.doc.content.size);
    editor.chain().focus().insertContentAt(pos, node).run();
    at = null; // later files follow the caret
  }
}

export const Behaviors = Extension.create<{ host: () => BehaviorHost }>({
  name: "nxBehaviors",

  addOptions() {
    return { host: () => ({ ownLink: () => null, editLink: () => {}, openFind: () => {} }) };
  },

  addKeyboardShortcuts() {
    return {
      "Mod-f": () => (this.options.host().openFind(false), true),
      "Mod-h": () => (this.options.host().openFind(true), true),
    };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const host = this.options.host;
    return [
      findPlugin(),
      new Plugin({
        props: {
          handleKeyDown: (view, event) => {
            if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
              // The shell opens global search on Ctrl/⌘+K; inside the editor it's a link.
              event.preventDefault();
              event.stopPropagation();
              const { from, to } = view.state.selection;
              host().editLink({ from, to });
              return true;
            }
            return false;
          },
          handleClick: (_view, _pos, event) => {
            const a = (event.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
            if (!a || a.closest("[data-node-view-wrapper]")) return false;
            if (event.metaKey || event.ctrlKey || !editor.isEditable) {
              const href = a.getAttribute("href") ?? "";
              if (/^(https?:|mailto:|tel:|\/)/i.test(href)) window.open(href, "_blank", "noopener,noreferrer");
              event.preventDefault();
              return true;
            }
            return false;
          },
          handleDrop: (view, event, _slice, moved) => {
            const files = Array.from(event.dataTransfer?.files ?? []);
            if (moved || !files.length || !editor.isEditable) return false;
            event.preventDefault();
            const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
            void insertFiles(editor, files, hit?.pos ?? null);
            return true;
          },
          handlePaste: (view, event) => {
            const data = event.clipboardData;
            if (!data || !editor.isEditable) return false;
            const files = Array.from(data.files ?? []);
            const html = data.getData("text/html");
            if (files.length && !html) {
              event.preventDefault();
              void insertFiles(editor, files, null);
              return true;
            }
            const text = data.getData("text/plain");
            // An address on this site becomes a link with the page's name (over selected text, it links the text).
            const own = text.trim();
            if (own.startsWith(`${location.origin}/`) && !/\s/.test(own) && editor.state.selection.empty && !view.state.selection.$from.parent.type.spec.code) {
              const to = this.options.host().ownLink(own.slice(location.origin.length));
              if (to) {
                event.preventDefault();
                editor.chain().focus().insertContent([{ type: "pageMention", attrs: { pageId: null, ...to } }, { type: "text", text: " " }]).run();
                return true;
              }
            }
            if (html || !text || view.state.selection.$from.parent.type.spec.code) return false;
            if (!looksLikeMarkdown(text)) return false;
            event.preventDefault();
            editor.chain().focus().insertContent(markdownToHtml(text), { parseOptions: { preserveWhitespace: false } }).scrollIntoView().run();
            return true;
          },
        },
      }),
    ];
  },
});
