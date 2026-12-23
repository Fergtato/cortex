import { useCallback, useContext, useMemo } from "react";
import type { ActionDef, ShareDef } from "@cortex/core";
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

export const NOTES_ACTIONS: ActionDef[] = [
  { id: "notes.createPage", useRun: useCreatePage },
  { id: "notes.removePage", useRun: useRemovePage },
];

export const NOTES_SHARES: ShareDef[] = [{ id: "notes.pages", useValue: usePages }];
