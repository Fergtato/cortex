import { useMemo } from "react";
import { useAction, useShared, type AddItemsInput, type AddItemsResult, type AppendToPageInput, type AppendToPageResult, type ProjectGroup, type SaveLinkInput, type SaveLinkResult, type SimpleListSummary, type StartListInput } from "@cortex/core";
import type { IconName } from "hexium";
import type { Sent } from "./file";
import { firstLink, listLines } from "./text";

/*
 * Where a capture can go: Lists, Notes, a project's list or page, and
 * Bookmarks when it holds a link. Each one exists only while its app's
 * action (or share) does, so turning an app off removes it from Send to.
 * `run` resolves null when the person backs out of a picker.
 */

export interface PickOption {
  value: string;
  label: string;
  icon?: IconName;
  hint?: string;
}
/** Asks the person to choose, inside the capture sheet (null = back). */
export type Pick = (title: string, options: PickOption[]) => Promise<string | null>;

export interface Destination {
  id: "list" | "note" | "project" | "bookmark";
  label: string;
  icon: IconName;
  run(text: string): Promise<Sent | null>;
}

interface PageSummary {
  id: string;
  title: string;
}

const NEW = "__new__";
const START = "__start__";
const LAST_PAGE = "cortex.capture.lastPage";
const SUGGESTED_LIST = "Captured";

const lastPage = () => {
  try {
    return localStorage.getItem(LAST_PAGE);
  } catch {
    return null;
  }
};
const rememberPage = (id: string) => {
  try {
    localStorage.setItem(LAST_PAGE, id);
  } catch {
    /* storage unavailable: no "last used" */
  }
};

const byTitle = (a: { title: string }, b: { title: string }) => (a.title || "Untitled").localeCompare(b.title || "Untitled");

export function useDestinations(text: string, pick: Pick): Destination[] {
  const addItems = useAction<AddItemsInput, AddItemsResult | null>("lists.addItems");
  const append = useAction<AppendToPageInput, AppendToPageResult>("notes.appendToPage");
  const saveLink = useAction<SaveLinkInput, SaveLinkResult>("bookmarks.save");
  const startList = useAction<StartListInput, { listId: string }>("projects.startList");
  const pages = useShared<PageSummary[]>("notes.pages");
  const groups = useShared<ProjectGroup[]>("projects.groups");
  const simple = useShared<SimpleListSummary[]>("lists.simple");
  const link = firstLink(text);

  return useMemo(() => {
    const out: Destination[] = [];
    const toList = async (t: string, listId?: string): Promise<Sent | null> => {
      const ok = listLines(t);
      if (!ok.ok) throw new Error(ok.error);
      const r = await addItems!({ items: ok.items, suggestedName: SUGGESTED_LIST, icon: "list-todo", quickAdd: true, ...(listId ? { listId } : {}) });
      return r ? { label: r.listName || "your list", open: r.open } : null;
    };
    const toPage = async (t: string, pageId: string | null): Promise<Sent> => {
      const r = await append!({ pageId, text: t });
      rememberPage(r.pageId);
      return { label: r.title, open: r.open };
    };
    const titleOf = (id: string) => pages?.find((p) => p.id === id)?.title || "Untitled";

    if (addItems) out.push({ id: "list", label: "List", icon: "checklist", run: (t) => toList(t) });

    if (append) {
      out.push({
        id: "note",
        label: "Note",
        icon: "note",
        async run(t) {
          const last = lastPage();
          const all = [...(pages ?? [])].sort(byTitle);
          const recent = last ? all.find((p) => p.id === last) : undefined;
          const choice = await pick("Add to a page", [
            { value: NEW, label: "New page", icon: "plus", hint: "The first line is its title" },
            ...(recent ? [{ value: recent.id, label: recent.title || "Untitled", icon: "clock" as IconName, hint: "Last used" }] : []),
            ...all.filter((p) => p.id !== recent?.id).map((p) => ({ value: p.id, label: p.title || "Untitled", icon: "note" as IconName })),
          ]);
          if (!choice) return null;
          return toPage(t, choice === NEW ? null : choice);
        },
      });
    }

    if (groups?.length && (addItems || append)) {
      out.push({
        id: "project",
        label: "Project",
        icon: "package",
        async run(t) {
          for (;;) {
            const pid = await pick("Add to a project", groups.map((g) => ({ value: g.id, label: g.name, icon: "package" as IconName })));
            if (!pid) return null;
            const g = groups.find((x) => x.id === pid)!;
            const opts: PickOption[] = [];
            if (addItems) {
              const mine = g.listIds.map((id) => simple?.find((l) => l.id === id)).filter((l) => !!l);
              for (const l of mine) opts.push({ value: `l:${l.id}`, label: l.name, icon: "checklist" });
              if (!mine.length && startList) opts.push({ value: START, label: "Start a to-do list", icon: "plus" });
            }
            if (append) for (const id of g.pageIds) opts.push({ value: `p:${id}`, label: titleOf(id), icon: "note" });
            const where = await pick(g.name, opts);
            if (!where) continue; // back to the projects
            if (where === START) {
              const { listId } = await startList!({ projectId: g.id });
              return toList(t, listId);
            }
            return where.startsWith("l:") ? toList(t, where.slice(2)) : toPage(t, where.slice(2));
          }
        },
      });
    }

    if (saveLink && link) {
      out.unshift({
        id: "bookmark",
        label: "Bookmark",
        icon: "bookmark",
        async run() {
          const r = await saveLink({ url: link.url, note: link.rest });
          return { label: "Bookmarks", open: r.open };
        },
      });
    }
    return out;
  }, [addItems, append, saveLink, startList, pages, groups, simple, link?.url, link?.rest, pick]);
}
