import { useCallback } from "react";
import { useAction, type StartListInput } from "@cortex/core";
import type { Project } from "../shared/types";
import { useProjectActions, useProjectsQuery } from "./data";

const KINDS = {
  todo: { field: "todoListId", suffix: "to do", icon: "list-todo" },
  shopping: { field: "shoppingListId", suffix: "shopping", icon: "shopping-cart" },
} as const;

/**
 * Makes a project's to-do or shopping list (a Lists simple list, through
 * `lists.create`) and links it. Used by the project page and by the
 * `projects.startList` action. Undefined when Lists is off.
 */
export function useStartList(): ((p: Project, kind: StartListInput["kind"], icon?: string) => Promise<{ listId: string }>) | undefined {
  const create = useAction<{ name: string; icon?: string }, { id: string }>("lists.create");
  const act = useProjectActions();
  const run = useCallback(
    async (p: Project, kind: StartListInput["kind"], icon?: string) => {
      const k = KINDS[kind];
      if (p[k.field]) return { listId: p[k.field] };
      const r = await create!({ name: `${p.name} ${k.suffix}`, icon: icon ?? k.icon });
      await act.update(p.id, { [k.field]: r.id });
      return { listId: r.id };
    },
    [create, act],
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
      return start(p, input.kind);
    },
    [start, data],
  );
}
