import type { ReactNode } from "react";
import { PageFrame, useDialog, type Crumb } from "@cortex/core";
import { today, useCloset, useOutfitActions, usePrefs } from "./data";

export function Frame({ crumbs, actions, title, subtitle, children }: { crumbs: Crumb[]; actions?: ReactNode; title?: ReactNode; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <PageFrame crumbs={crumbs} actions={actions} title={title} subtitle={subtitle}>
      <div className="of-page">{children}</div>
    </PageFrame>
  );
}

/**
 * Logs a wear (today unless a date is given). Asks first if the same outfit
 * or pieces are already logged that day, and puts the pieces in the wash when
 * that preference is on.
 */
export function useWearNow() {
  const closet = useCloset();
  const act = useOutfitActions();
  const dialog = useDialog();
  const { prefs } = usePrefs();
  return async (input: { outfitId?: string; itemIds?: string[]; date?: string; note?: string; quiet?: boolean }) => {
    const date = input.date ?? today();
    const ids = input.outfitId ? (closet.outfitById.get(input.outfitId)?.itemIds ?? []) : (input.itemIds ?? []);
    const dup = closet.wears.some((w) => w.date === date && (input.outfitId ? w.outfitId === input.outfitId : ids.length > 0 && ids.every((id) => w.itemIds.includes(id))));
    if (dup && !input.quiet && !(await dialog.confirm(date === today() ? "Already logged today. Log it again?" : "Already logged that day. Log it again?", { confirmLabel: "Log again" }))) return;
    await act.wear({ date, outfitId: input.outfitId ?? null, itemIds: input.outfitId ? [] : ids, note: input.note ?? "" });
    if (prefs.wearToWash && ids.length) await act.setLaundry(ids, "laundry");
  };
}
