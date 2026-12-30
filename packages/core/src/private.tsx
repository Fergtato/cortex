import { createContext, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { useDialog } from "hexium";

/*
 * Hide from AI (the server's private.ts): what a person keeps away from API
 * tokens and MCP. Ticked on the thing itself, in its app's own menu.
 */

export type PrivateApp = "notes" | "lists" | "projects" | "calendar";
interface PrivateState {
  items: { app: PrivateApp; id: string }[];
  /** Those and everything that goes with them. */
  all: string[];
}

const KEY = ["private"];

export function usePrivateItems() {
  return useQuery({ queryKey: KEY, queryFn: () => api<PrivateState>("/private"), staleTime: 60_000 });
}

/** One thing's state and switch. `inherited`: hidden because of what it's in, so it can't be shown on its own. */
export function useHideFromAi(app: PrivateApp, id: string | null) {
  const data = usePrivateItems().data;
  const qc = useQueryClient();
  const dialog = useDialog();
  return useMemo(() => {
    const own = !!id && !!data?.items.some((x) => x.app === app && x.id === id);
    const hidden = !!id && !!data?.all.includes(id);
    return {
      /** False until it's known, and while there's nothing to hide yet. */
      ready: !!data && !!id,
      hidden,
      inherited: hidden && !own,
      label: hidden ? (own ? "Show to AI" : "Hidden from AI with its project or page") : "Hide from AI",
      toggle: async () => {
        if (!id || !data) return;
        if (hidden && !own) return void (await dialog.confirm("This is hidden because the project, page or list it belongs to is hidden. Show that one to AI instead.", { confirmLabel: "OK" }));
        try {
          qc.setQueryData(KEY, await api<PrivateState>("/private", { method: "PUT", json: { app, id, hidden: !own } }));
        } catch {
          await dialog.confirm("That didn't save. Try again.", { confirmLabel: "OK" });
        }
      },
    };
  }, [data, app, id, qc, dialog]);
}

/** Turns off AI helpers inside it (a hidden page's editor): `useAiStatus` says none is available. */
export const AiOff = createContext(false);
