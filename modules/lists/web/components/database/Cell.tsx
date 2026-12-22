import { useLayoutEffect, useRef, useState } from "react";
import type { CellValue, DatabaseRow, PropertyDef } from "../../types";
import type { Store } from "../../store";
import { ImagePicker } from "../ImagePicker";
import { Icon } from "@cortex/ui";
import { computedCellValue, formatComputed } from "../../lib/formula";
import { SelectCell } from "./SelectCell";
import { StoredImg } from "@cortex/core";

interface Props {
  dbId: string;
  prop: PropertyDef;
  value: CellValue;
  store: Store;
  onChange: (value: CellValue) => void;
  /** The row, for computed cells (created/edited time, auto id, formulas). */
  row?: DatabaseRow;
  /** Focus the text input on mount (the name cell of a freshly added row). */
  autoFocus?: boolean;
}

/** Auto-growing textarea for wrapped text columns: shows all content. */
function WrapTextCell({
  value,
  onChange,
  autoFocus,
}: {
  value: string;
  onChange: (v: string | null) => void;
  autoFocus?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "0";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      autoFocus={autoFocus}
      className="cell-input cell-textarea"
      value={value}
      onChange={(e) => onChange(e.target.value || null)}
    />
  );
}

/** Image column: a thumbnail (or an add button) that opens the picker. */
function ImageCell({ value, onChange }: { value: string; onChange: (v: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <span className="cell-image">
      <button
        ref={ref}
        type="button"
        className={value ? "cell-image-btn" : "cell-image-add"}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={value ? "Change image" : "Add image"}
        onClick={() => setOpen((o) => !o)}
      >
        {value ? (
          <StoredImg src={value} className="cell-image-thumb" alt="" />
        ) : (
          <>
            <Icon name="image" size={13} />
            Add
          </>
        )}
      </button>
      {open && <ImagePicker anchor={ref} current={value} onPick={onChange} onClear={() => onChange(null)} onClose={() => setOpen(false)} />}
    </span>
  );
}

export function Cell({ dbId, prop, value, store, onChange, row, autoFocus }: Props) {
  switch (prop.type) {
    case "formula":
    case "created_time":
    case "last_edited_time":
    case "auto_id": {
      const db = store.getDatabase(dbId);
      const computed = db && row ? computedCellValue(db, row, prop) : null;
      const text = formatComputed(prop, computed);
      return (
        <span
          className={`cell-computed${text === "#ERR" || text === "#REF" ? " error" : ""}`}
          title={prop.type === "formula" ? prop.formula : undefined}
        >
          {text || "—"}
        </span>
      );
    }

    case "checkbox":
      return (
        <span className="cell-checkbox-wrap">
          <input
            type="checkbox"
            className="cell-checkbox"
            checked={value === true}
            onChange={(e) => onChange(e.target.checked)}
          />
        </span>
      );

    case "number":
      return (
        <input
          type="number"
          className="cell-input"
          value={value === null || value === undefined ? "" : String(value)}
          onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        />
      );

    case "date":
      return (
        <input
          type="date"
          className="cell-input cell-date"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );

    case "url":
      if (prop.wrap) {
        return (
          <WrapTextCell
            value={typeof value === "string" ? value : ""}
            onChange={onChange}
            autoFocus={autoFocus}
          />
        );
      }
      return (
        <input
          type="text"
          autoFocus={autoFocus}
          className="cell-input"
          placeholder="https://…"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );

    case "select":
    case "multiselect":
      return (
        <SelectCell dbId={dbId} prop={prop} value={value} store={store} onChange={onChange} />
      );

    case "image":
      return <ImageCell value={typeof value === "string" ? value : ""} onChange={onChange} />;

    case "text":
    default:
      if (prop.wrap) {
        return (
          <WrapTextCell
            value={typeof value === "string" ? value : ""}
            onChange={onChange}
            autoFocus={autoFocus}
          />
        );
      }
      return (
        <input
          type="text"
          autoFocus={autoFocus}
          className="cell-input"
          value={typeof value === "string" ? value : ""}
          onChange={(e) => onChange(e.target.value || null)}
        />
      );
  }
}

