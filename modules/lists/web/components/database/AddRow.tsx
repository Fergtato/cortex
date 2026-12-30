import { useState, type ReactNode } from "react";
import { Button, Modal, usePhone } from "hexium";
import type { CellValue, Database } from "../../types";
import type { Store } from "../../store";
import { isComputedType } from "../../lib/formula";
import { Cell } from "./Cell";

/*
 * Adding a row. On a wide screen it's added at once and filled in where it
 * lands. On a phone that spot is behind the keyboard, so a sheet asks for
 * every field first and the row is added when it's done.
 */

/** What a new row starts with: the given cells, then each select's default. */
export function startingCells(db: Pick<Database, "properties">, cells: Record<string, CellValue> = {}): Record<string, CellValue> {
  const out = { ...cells };
  for (const p of db.properties) {
    if (!p.defaultOptionId || p.id in out || !(p.options ?? []).some((o) => o.id === p.defaultOptionId)) continue;
    if (p.type === "select") out[p.id] = p.defaultOptionId;
    else if (p.type === "multiselect") out[p.id] = [p.defaultOptionId];
  }
  return out;
}

export function useAddRow(db: Database, store: Store, onAdded?: (rowId: string) => void): { add: (cells?: Record<string, CellValue>) => void; sheet: ReactNode } {
  const phone = usePhone();
  const [draft, setDraft] = useState<Record<string, CellValue> | null>(null);
  const add = (cells?: Record<string, CellValue>) => {
    if (phone) return setDraft(startingCells(db, cells));
    const id = store.addRow(db.id, cells);
    onAdded?.(id);
  };
  const save = () => {
    if (draft) store.addRow(db.id, draft);
    setDraft(null);
  };
  const fields = db.properties.filter((p) => !isComputedType(p.type));
  const sheet = (
    <Modal
      open={!!draft}
      onClose={() => setDraft(null)}
      title={`Add to ${db.name || "Untitled"}`}
      dismissable={false}
      footer={
        <>
          <Button variant="ghost" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save}>
            Add row
          </Button>
        </>
      }
    >
      <div
        className="lists-root ls-rowform"
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.defaultPrevented || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
          e.preventDefault();
          save();
        }}
      >
        {draft &&
          fields.map((p, i) => (
            // A group, not a <label>: a label would send taps on a select's options to its first button.
            <div key={p.id} className="ls-rowform__field" role="group" aria-label={p.name || "Untitled"}>
              <span className="ls-rowform__name">{p.name || "Untitled"}</span>
              <Cell dbId={db.id} prop={p} value={draft[p.id] ?? null} store={store} autoFocus={i === 0} onChange={(v) => setDraft((d) => d && { ...d, [p.id]: v })} />
            </div>
          ))}
      </div>
    </Modal>
  );
  return { add, sheet };
}
