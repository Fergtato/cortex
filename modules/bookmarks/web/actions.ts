import { useCallback } from "react";
import { useRouter, type ActionDef, type SaveLinkInput, type SaveLinkResult } from "@cortex/core";
import { BASE, useActions, usePrefs } from "./data";

/*
 * `bookmarks.save` (Capture): saves a link the way the add page does. The
 * server unfurls it; a link already saved comes back `existing` unchanged.
 * Local copies follow the person's auto-copy setting.
 */
function useSave() {
  const act = useActions();
  const { prefs } = usePrefs();
  const { navigate } = useRouter();
  return useCallback(
    async (input: SaveLinkInput): Promise<SaveLinkResult> => {
      const note = input.note.trim().slice(0, 20_000);
      const r = await act.create({ url: input.url, ...(note ? { note } : {}), copy: prefs.autoCopy });
      const it = r.item;
      return { id: it.id, title: it.title || it.host || "Bookmark", existing: r.existing, open: () => navigate(`${BASE}?open=${it.id}`) };
    },
    [act, prefs.autoCopy, navigate],
  );
}

export const BOOKMARKS_ACTIONS: ActionDef[] = [{ id: "bookmarks.save", useRun: useSave }];
