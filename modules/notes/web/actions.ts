import { pageMarkdown } from "./lib/exportPage";
import { useCallback, useContext, useMemo } from "react";
import { useRouter, type ActionDef, type AppendToPageInput, type AppendToPageResult, type ShareDef } from "@cortex/core";
import { StoreContext } from "./context";

/*
 * What other apps (Projects) can do with and see of Notes, without importing
 * it: make a top-level page, delete one, and read page titles. Pages save on
 * the store's usual debounce; `/notes/id/<id>` opens one straight away.
 */

function useCreatePage() {
  const store = useContext(StoreContext);
  return useCallback(
    async (input: { title: string }): Promise<{ id: string }> => {
      if (!store?.loaded) throw new Error("Notes hasn't loaded yet. Try again in a moment.");
      return { id: store.createPage(null, input.title.trim().slice(0, 200) || "Untitled") };
    },
    [store],
  );
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const paragraphs = (lines: string[]) => lines.map((l) => `<p>${esc(l)}</p>`).join("");

/**
 * `notes.appendToPage` (Capture): adds lines as paragraphs at the bottom of
 * a page, or makes a new top-level page (first line the title). Resolves
 * once the server has it, not just the store.
 */
function useAppendToPage() {
  const store = useContext(StoreContext);
  const { navigate } = useRouter();
  return useCallback(
    async (input: AppendToPageInput): Promise<AppendToPageResult> => {
      if (!store?.loaded) throw new Error("Notes hasn't loaded yet. Try again in a moment.");
      const lines = input.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (!lines.length) throw new Error("Write something first");
      let id: string;
      let title: string;
      let undo: () => void;
      if (input.pageId === null) {
        title = lines[0].slice(0, 200);
        id = store.createPage(null, title, { content: paragraphs(lines.slice(1)) });
        const made = id;
        undo = () => store.deletePage(made);
      } else {
        const page = store.pages[input.pageId];
        if (!page) throw new Error("That page isn't there any more.");
        id = page.id;
        title = page.title || "Untitled";
        // Drop the editor's trailing empty paragraphs so the text follows the last line.
        const before = page.content || "";
        const changed = before.replace(/(<p>(<br>)?<\/p>\s*)+$/, "") + paragraphs(lines);
        store.updatePage(id, { content: changed });
        undo = () => store.restoreContent(page.id, changed, before);
      }
      try {
        await store.flush();
      } catch (e) {
        // Take the change back, so trying again doesn't add the text twice.
        undo();
        throw e;
      }
      return { pageId: id, title, open: () => navigate(`/notes/id/${id}`) };
    },
    [store, navigate],
  );
}

function useRemovePage() {
  const store = useContext(StoreContext);
  return useCallback(
    async (input: { id: string }): Promise<void> => {
      if (store?.loaded && store.pages[input.id]) store.deletePage(input.id);
    },
    [store],
  );
}

export interface PageSummary {
  id: string;
  title: string;
  icon: string;
  /** Top-level pages only can be linked to a project; nested ones follow their parent. */
  topLevel: boolean;
}

function usePages(): PageSummary[] | undefined {
  const store = useContext(StoreContext);
  const pages = store?.loaded ? store.pages : null;
  return useMemo(() => (pages ? Object.values(pages).map((p) => ({ id: p.id, title: p.title || "Untitled", icon: p.icon ?? "", topLevel: !p.parentId })) : undefined), [pages]);
}

/** `notes.markdown`: a page as Markdown (Projects' export). Empty when it's gone. */
function useMarkdown() {
  const store = useContext(StoreContext);
  return useCallback(
    async (input: { id: string; level?: number }): Promise<string> => {
      const page = store?.pages[input.id];
      return page ? pageMarkdown(page, input.level) : "";
    },
    [store],
  );
}

export const NOTES_ACTIONS: ActionDef[] = [
  { id: "notes.markdown", useRun: useMarkdown },
  { id: "notes.createPage", useRun: useCreatePage },
  { id: "notes.removePage", useRun: useRemovePage },
  { id: "notes.appendToPage", useRun: useAppendToPage },
];

export const NOTES_SHARES: ShareDef[] = [{ id: "notes.pages", useValue: usePages }];
