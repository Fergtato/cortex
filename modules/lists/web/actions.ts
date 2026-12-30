import { useCallback, useContext, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type LogIssueInput, type LogIssueResult, api, useDialog, type ActionDef, type AddItemsInput, type AddItemsResult, type ShareDef, type SimpleListSummary } from "@cortex/core";
import { isoDay, type Label, type ListItem, type Section } from "../shared/types";
import { quickItem } from "./quickItem";
import { NavContext, StoreContext } from "./context";
import { listMarkdown } from "./lib/exportSimple";
import { isSimple } from "./types";

/*
 * `lists.addItems`: other apps hand over plain item titles (Recipes' shopping
 * list) and Lists asks where they go. Titles already open on that list are
 * skipped, so adding the same week twice doesn't double up.
 */
function useAddItems() {
  // Callers may hold this function from an earlier render (Capture makes a
  // project's list, then adds to it): read the store as it is now.
  const current = useContext(StoreContext);
  const latest = useRef(current);
  latest.current = current;
  const nav = useContext(NavContext);
  const dialog = useDialog();
  const qc = useQueryClient();
  return useCallback(
    async (input: AddItemsInput): Promise<AddItemsResult | null> => {
      const store = latest.current;
      if (!store?.loaded) throw new Error("Lists hasn't loaded yet. Try again in a moment.");
      const items = [...new Set(input.items.map((t) => t.trim()).filter(Boolean))].slice(0, 300);
      if (!items.length) return null;
      const simple = store.lists.filter(isSimple);
      const NEW = "__new__";
      const target = input.listId ? simple.find((l) => l.id === input.listId) : undefined;
      if (input.listId && !target) throw new Error("That list isn't there any more.");
      const want = input.suggestedName.toLowerCase();
      // A list already named like the suggestion goes first.
      const ordered = [...simple].sort((a, b) => Number(b.name.toLowerCase() === want) - Number(a.name.toLowerCase() === want));
      const pick = target ? target.id : await dialog.choose(`Add ${items.length} item${items.length === 1 ? "" : "s"} to`, [
        ...ordered.map((l) => ({ label: l.name || "Untitled list", value: l.id })),
        { label: `New list: ${input.suggestedName}`, value: NEW },
      ]);
      if (!pick) return null;
      let listId = pick;
      let listName = simple.find((l) => l.id === pick)?.name ?? input.suggestedName;
      if (pick === NEW) {
        listId = store.createSimple({ name: input.suggestedName, icon: input.icon ?? "list-todo" });
        listName = input.suggestedName;
        // The server checks the list exists before taking items.
        await store.flush();
      }
      const existing = pick === NEW ? [] : (await api<{ items: ListItem[] }>(`/lists/items?list=${listId}`)).items;
      const open = new Set(existing.filter((i) => !i.done).map((i) => i.title.trim().toLowerCase()));
      const today = isoDay(new Date());
      const labels = input.quickAdd ? (await api<{ labels: Label[] }>("/lists/labels")).labels : [];
      let added = 0;
      for (const line of items) {
        const fields = input.quickAdd ? quickItem(line, today, labels, input.dueDefault) : { title: line, ...(input.dueDefault ? { dueDate: input.dueDefault } : {}) };
        const key = fields.title.toLowerCase();
        if (open.has(key)) continue;
        await api("/lists/items", { method: "POST", json: { listId, ...fields } });
        open.add(key);
        added++;
      }
      void qc.invalidateQueries({ queryKey: ["lists"] });
      return { listId, listName, added, skipped: items.length - added, open: () => nav?.openDatabase(listId) };
    },
    [nav, dialog, qc],
  );
}

/** `lists.create`: a new simple list, saved before the id comes back (so items can go on it). */
function useCreate() {
  const store = useContext(StoreContext);
  return useCallback(
    async (input: { name: string; icon?: string }): Promise<{ id: string }> => {
      if (!store?.loaded) throw new Error("Lists hasn't loaded yet. Try again in a moment.");
      const id = store.createSimple({ name: input.name.trim().slice(0, 200) || "Untitled list", icon: input.icon ?? "list-todo" });
      await store.flush();
      return { id };
    },
    [store],
  );
}

/** `lists.remove`: deletes a list (it goes to Trash like any other). */
function useRemove() {
  const store = useContext(StoreContext);
  return useCallback(
    async (input: { id: string }): Promise<void> => {
      if (!store?.loaded || !store.getList(input.id)) return;
      store.deleteDatabase(input.id);
      await store.flush();
    },
    [store],
  );
}

/** `lists.markdown`: a list as Markdown (Projects' export). Empty when it's gone. */
function useMarkdown() {
  const store = useContext(StoreContext);
  return useCallback(
    async (input: { id: string; level?: number }): Promise<string> => {
      const list = store?.getList(input.id);
      return list ? listMarkdown(list, input.level) : "";
    },
    [store],
  );
}

export const ISSUE_LIST = "Cortex fixes";

/** `lists.logIssue`: files a fix or idea under its app's section, labelled by kind, with where it was seen. */
function useLogIssue() {
  const store = useContext(StoreContext);
  const nav = useContext(NavContext);
  const qc = useQueryClient();
  return useCallback(
    async (input: LogIssueInput): Promise<LogIssueResult> => {
      if (!store?.loaded) throw new Error("Lists hasn't loaded yet. Try again in a moment.");
      const simple = store.lists.filter(isSimple);
      const found = simple.find((l) => l.id === input.listId) ?? simple.find((l) => l.name === ISSUE_LIST);
      const listId = found?.id ?? store.createSimple({ name: ISSUE_LIST, icon: "list-todo" });
      if (!found) await store.flush();
      const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
      const [{ sections }, { labels }] = await Promise.all([api<{ sections: Section[] }>(`/lists/sections?list=${listId}`), api<{ labels: Label[] }>("/lists/labels")]);
      const section = sections.find((s) => same(s.name, input.app)) ?? (await api<{ section: Section }>("/lists/sections", { method: "POST", json: { listId, name: input.app } })).section;
      const label = labels.find((l) => same(l.name, input.kind)) ?? (await api<{ label: Label }>("/lists/labels", { method: "POST", json: { name: input.kind, color: input.kind === "Fix" ? "red" : "blue" } })).label;
      const description = [input.details?.trim(), `Page: ${input.page}\n${input.url}`].filter(Boolean).join("\n\n").slice(0, 20_000);
      await api("/lists/items", { method: "POST", json: { listId, sectionId: section.id, title: input.title.trim().slice(0, 500), description, labels: [label.id] } });
      void qc.invalidateQueries({ queryKey: ["lists"] });
      return { listId, listName: found?.name || ISSUE_LIST, open: () => nav?.openDatabase(listId) };
    },
    [store, nav, qc],
  );
}

export const LISTS_ACTIONS: ActionDef[] = [
  { id: "lists.logIssue", useRun: useLogIssue },
  { id: "lists.markdown", useRun: useMarkdown },
  { id: "lists.addItems", useRun: useAddItems },
  { id: "lists.create", useRun: useCreate },
  { id: "lists.remove", useRun: useRemove },
];

/** `lists.simple`: simple lists for other apps' pickers (Today's quick add). */
function useSimpleLists(): SimpleListSummary[] | undefined {
  const store = useContext(StoreContext);
  const lists = store?.loaded ? store.lists : null;
  return useMemo(() => (lists ? lists.filter(isSimple).map((l) => ({ id: l.id, name: l.name || "Untitled list", icon: l.icon ?? "list-todo" })) : undefined), [lists]);
}

/** `lists.all`: every list, simple or advanced (Projects links them). */
function useAllLists(): SimpleListSummary[] | undefined {
  const store = useContext(StoreContext);
  const lists = store?.loaded ? store.lists : null;
  return useMemo(() => (lists ? lists.map((l) => ({ id: l.id, name: l.name || "Untitled list", icon: l.icon ?? (isSimple(l) ? "list-todo" : "table") })) : undefined), [lists]);
}

export const LISTS_SHARES: ShareDef[] = [
  { id: "lists.simple", useValue: useSimpleLists },
  { id: "lists.all", useValue: useAllLists },
];
