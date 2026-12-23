import { useCallback } from "react";
import type { ActionDef, ShareDef } from "@cortex/core";
import type { BoardSummary } from "../shared/types";
import { canvasApi, useBoards, useBoardsMutation } from "./data";

/*
 * What other apps (Projects) can do with and see of Canvas, without
 * importing it: make or delete a board, list boards, and and the
 * "canvas.thumb" embed (`link.tsx`, lazy).
 */

function useCreate() {
  const m = useBoardsMutation((title: string) => canvasApi.create(title.trim().slice(0, 200) || "Untitled board"));
  return useCallback(async (input: { title: string }) => ({ id: (await m.mutateAsync(input.title)).id }), [m]);
}

function useRemove() {
  const m = useBoardsMutation((id: string) => canvasApi.remove(id));
  return useCallback(async (input: { id: string }) => void (await m.mutateAsync(input.id)), [m]);
}

const useBoardList = (): BoardSummary[] | undefined => useBoards().data;

export const CANVAS_ACTIONS: ActionDef[] = [
  { id: "canvas.create", useRun: useCreate },
  { id: "canvas.remove", useRun: useRemove },
];

export const CANVAS_SHARES: ShareDef[] = [{ id: "canvas.boards", useValue: useBoardList }];

