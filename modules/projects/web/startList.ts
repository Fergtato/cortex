import { useCallback } from "react";
import { useAction, type PlaceListInput, type StartListInput } from "@cortex/core";
import type { Project } from "../shared/types";
import { useProjectActions, useProjectsQuery } from "./data";

/**
 * Makes a list in a project (a Lists simple list, through `lists.create`)
 * and links it. Used by the project page and by the `projects.startList`
 * action. Undefined when Lists is off.
 */
export function useStartList(): ((p: Project, name?: string) => Promise<{ listId: string }>) | undefined {
  const create = useAction<{ name: string; icon?: string }, { id: string }>("lists.create");
  const { placeList } = useProjectActions();
  const run = useCallback(
    async (p: Project, name?: string) => {
      const r = await create!({ name: name?.trim() || `${p.name} to do`, icon: "list-todo" });
      await placeList({ listId: r.id, projectId: p.id });
      return { listId: r.id };
    },
    [create, placeList],
  );
  return create ? run : undefined;
}

/** `projects.startList`. */
export function useStartListAction() {
  const start = useStartList();
  const data = useProjectsQuery().data;
  return useCallback(
    async (input: StartListInput): Promise<{ listId: string }> => {
      if (!start) throw new Error("Turn on the Lists app to keep a list in a project.");
      const p = data?.projects.find((x) => x.id === input.projectId);
      if (!p) throw new Error("That project doesn't exist.");
      return start(p, input.name);
    },
    [start, data],
  );
}

/** `projects.placeList`: Lists' sidebar drags lists in, out and between projects. */
export function usePlaceList() {
  const { placeList } = useProjectActions();
  return useCallback((input: PlaceListInput) => placeList(input), [placeList]);
}
