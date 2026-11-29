import { useAction, useDialog, type AddItemsInput, type AddItemsResult } from "@cortex/core";
import { shoppingLines, type Ingredient } from "../shared/types";

/**
 * Sends ingredients to a shopping list through Lists' `lists.addItems`
 * action. Undefined when Lists isn't installed, so callers hide the button.
 */
export function useSendToList() {
  const add = useAction<AddItemsInput, AddItemsResult | null>("lists.addItems");
  const dialog = useDialog();
  if (!add) return undefined;
  return async (parts: { ingredients: Ingredient[]; factor: number }[]) => {
    const items = shoppingLines(parts);
    if (!items.length) {
      await dialog.confirm("There are no ingredients to add.", { confirmLabel: "OK" });
      return;
    }
    try {
      const r = await add({ items, suggestedName: "Shopping", icon: "shopping-basket" });
      if (!r) return;
      const msg = r.added
        ? `Added ${r.added} item${r.added === 1 ? "" : "s"} to ${r.listName}${r.skipped ? ` (${r.skipped} already on it)` : ""}.`
        : `Everything is already on ${r.listName}.`;
      if (await dialog.confirm(msg, { confirmLabel: "Open list" })) r.open();
    } catch (e) {
      await dialog.confirm(e instanceof Error ? e.message : "Couldn't add to the list.", { confirmLabel: "OK" });
    }
  };
}
