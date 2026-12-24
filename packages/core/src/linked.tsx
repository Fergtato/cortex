import type { ReactNode } from "react";
import { useRouter } from "./router";
import { useShared } from "./widgets";

/*
 * Things that belong to a project. Projects shares `projects.groups`; Lists,
 * Notes and Canvas read it to draw a "Projects" section in their sidebars and
 * leave those items out of their main tree. Without Projects there are no
 * groups and every item stays where it was.
 */

export interface ProjectGroup {
  id: string;
  name: string;
  /** A `--sel-*` colour name, or "" for none. */
  colour: string;
  listIds: string[];
  pageIds: string[];
  boardIds: string[];
  /** The project's to-do and shopping lists ("" when none). */
  todoListId: string;
  shoppingListId: string;
}

export type ProjectField = "listIds" | "pageIds" | "boardIds";

/**
 * This app's items grouped by project. `exists` drops ids that are gone (a
 * list deleted in Lists stays out of the sidebar, though the project still
 * holds it); `hidden` is every id shown under a project, to leave out of the
 * main tree.
 */
export function useProjectGroups(field: ProjectField, exists: (id: string) => boolean): { groups: { id: string; name: string; colour: string; ids: string[] }[]; hidden: ReadonlySet<string> } {
  const all = useShared<ProjectGroup[]>("projects.groups");
  // Cheap (a handful of projects), and `exists` reads the caller's live data, so no memo.
  const groups = (all ?? []).map((g) => ({ id: g.id, name: g.name, colour: g.colour, ids: g[field].filter(exists) })).filter((g) => g.ids.length);
  return { groups, hidden: new Set(groups.flatMap((g) => g.ids)) };
}

/** A project's name over its items in another app's sidebar; it opens the project. */
export function ProjectGroupHead({ group, children }: { group: { id: string; name: string; colour: string }; children?: ReactNode }) {
  const { navigate } = useRouter();
  return (
    <div className="cx-side-project">
      <button type="button" className="cx-side-project__name" title={`Open ${group.name} in Projects`} onClick={() => navigate(`/projects/p/${group.id}`)}>
        <span className="cx-side-project__dot" style={{ background: group.colour ? `var(--sel-${group.colour})` : "var(--ink-300)" }} />
        <span className="cx-side-project__label">{group.name}</span>
      </button>
      {children}
    </div>
  );
}
