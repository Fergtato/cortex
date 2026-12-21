import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  SELECT_COLORS,
  type CellValue,
  type PropertyDef,
  type SelectOption,
} from "../../types";
import type { Store } from "../../store";
import { useDialog } from "@cortex/core";
import { Icon } from "@cortex/ui";
import { Popover } from "../Popover";

interface Props {
  dbId: string;
  prop: PropertyDef;
  value: CellValue;
  store: Store;
  onChange: (value: CellValue) => void;
}

/**
 * Select / multiselect cell: coloured display plus an anchored popover for
 * choosing, creating, renaming, recolouring, and deleting options. The
 * display is focusable: Enter or Space opens it; in the popover ↑/↓ move,
 * Enter picks (or creates what was typed), Escape closes.
 */
export function SelectCell({ dbId, prop, value, store, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const displayRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dialog = useDialog();

  const multi = prop.type === "multiselect";
  const options = prop.options ?? [];
  const selectedIds = multi
    ? Array.isArray(value)
      ? value
      : []
    : typeof value === "string" && value
    ? [value]
    : [];
  const selected = selectedIds
    .map((id) => options.find((o) => o.id === id))
    .filter((o): o is SelectOption => Boolean(o));

  const q = draft.trim().toLowerCase();
  const shown = q ? options.filter((o) => o.name.toLowerCase().includes(q)) : options;
  const canCreate = !!q && !options.some((o) => o.name.toLowerCase() === q);
  // Keyboard targets: the visible options, then "create".
  const count = shown.length + (canCreate ? 1 : 0);

  useEffect(() => {
    // Start on the current choice when nothing is typed.
    const cur = q ? -1 : shown.findIndex((o) => selectedIds.includes(o.id));
    setActive(Math.max(0, cur));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, open]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const close = (refocus = false) => {
    setOpen(false);
    setEditingId(null);
    setDraft("");
    if (refocus) displayRef.current?.focus({ preventScroll: true });
  };

  const setOption = (id: string) => {
    if (multi) {
      onChange(selectedIds.includes(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
    } else {
      onChange(id === selectedIds[0] ? null : id);
      close(true);
    }
  };

  const addOption = () => {
    const name = draft.trim();
    if (!name) return;
    const existing = options.find((o) => o.name.toLowerCase() === name.toLowerCase());
    const id = existing ? existing.id : store.addSelectOption(dbId, prop.id, name);
    setDraft("");
    if (multi) {
      if (!selectedIds.includes(id)) onChange([...selectedIds, id]);
    } else {
      onChange(id);
      close(true);
    }
  };

  const onInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (count) setActive((a) => (a + 1) % count);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (count) setActive((a) => (a - 1 + count) % count);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (active < shown.length) setOption(shown[active].id);
      else if (canCreate) addOption();
    } else if (e.key === "Backspace" && !draft && multi && selectedIds.length) {
      onChange(selectedIds.slice(0, -1));
    } else if (e.key === "Tab") {
      // Close and hand the Tab to the table (on the cell), which moves to the next cell.
      e.preventDefault();
      const shiftKey = e.shiftKey;
      close(true);
      displayRef.current?.dispatchEvent(new globalThis.KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true }));
    }
  };

  const single = !multi && selected[0];

  return (
    <div className="cell-selectwrap">
      <div
        ref={displayRef}
        role="button"
        tabIndex={0}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${prop.name}: ${selected.map((o) => o.name).join(", ") || "empty"}`}
        className={`cell-select-display${single ? ` selc-${single.color} tinted` : ""}${open ? " is-open" : ""}`}
        onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(e) => {
          if (!open && (e.key === " " || e.key === "Enter")) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }
        }}
      >
        {multi ? (
          selected.length ? (
            selected.map((o) => (
              <span key={o.id} className={`cell-pill selc-${o.color}`}>
                {o.name}
              </span>
            ))
          ) : (
            <span className="cell-select-empty" aria-hidden>
              —
            </span>
          )
        ) : single ? (
          <span className="cell-select-name">{single.name}</span>
        ) : (
          <span className="cell-select-empty" aria-hidden>
            —
          </span>
        )}
      </div>

      {open && (
        <Popover anchor={displayRef.current} onClose={() => close()} className="select-pop" matchWidth aria-label={prop.name}>
          <div className="select-pop-new">
            <input
              className="filter-pop-input"
              placeholder={options.length ? "Find or add an option" : "Add an option"}
              value={draft}
              autoFocus
              role="combobox"
              aria-expanded
              aria-controls={`selpop-${prop.id}`}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onInputKey}
            />
          </div>
          <div className="select-pop-list" role="listbox" id={`selpop-${prop.id}`} aria-multiselectable={multi} ref={listRef}>
            {shown.map((o, i) =>
              editingId === o.id ? (
                <OptionEditor
                  key={o.id}
                  option={o}
                  onRename={(name) => store.updateSelectOption(dbId, prop.id, o.id, { name })}
                  onRecolor={(color) => store.updateSelectOption(dbId, prop.id, o.id, { color })}
                  onDelete={async () => {
                    const ok = await dialog.confirm(`Delete option "${o.name}"? It will be removed from all rows.`, { confirmLabel: "Delete", danger: true });
                    if (ok) {
                      store.deleteSelectOption(dbId, prop.id, o.id);
                      setEditingId(null);
                    }
                  }}
                  isDefault={prop.defaultOptionId === o.id}
                  onToggleDefault={() =>
                    store.updateProperty(dbId, prop.id, {
                      defaultOptionId: prop.defaultOptionId === o.id ? undefined : o.id,
                    })
                  }
                  onClose={() => setEditingId(null)}
                />
              ) : (
                <div
                  key={o.id}
                  data-idx={i}
                  role="option"
                  aria-selected={selectedIds.includes(o.id)}
                  className={`select-pop-row${i === active ? " is-active" : ""}`}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => setOption(o.id)}
                >
                  <span className={`select-pop-tick${selectedIds.includes(o.id) ? " is-on" : ""}`} aria-hidden>
                    {selectedIds.includes(o.id) && <Icon name="check" size={12} strokeWidth={2.5} />}
                  </span>
                  <span className={`cell-pill selc-${o.color}`}>{o.name}</span>
                  {prop.defaultOptionId === o.id && (
                    <span className="select-pop-default" title="Default for new rows">
                      Default
                    </span>
                  )}
                  <button
                    type="button"
                    className="select-pop-edit"
                    title="Edit option"
                    aria-label={`Edit ${o.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingId(o.id);
                    }}
                  >
                    <Icon name="pencil" size={12} />
                  </button>
                </div>
              ),
            )}
            {canCreate && (
              <div
                data-idx={shown.length}
                role="option"
                aria-selected={false}
                className={`select-pop-row${active === shown.length ? " is-active" : ""}`}
                onMouseEnter={() => setActive(shown.length)}
                onClick={addOption}
              >
                <span className="select-pop-tick" aria-hidden>
                  <Icon name="plus" size={12} />
                </span>
                <span className="select-pop-create">
                  Create <strong>{draft.trim()}</strong>
                </span>
              </div>
            )}
            {options.length === 0 && !q && <span className="select-pop-hint">Type a name and press Enter</span>}
            {options.length > 0 && q && !shown.length && !canCreate && <span className="select-pop-hint">No match</span>}
          </div>
          {!multi && selectedIds.length > 0 && (
            <div className="select-pop-foot">
              <button type="button" className="select-pop-clear" onClick={() => { onChange(null); close(true); }}>
                <Icon name="x" size={12} />
                Clear
              </button>
            </div>
          )}
        </Popover>
      )}
    </div>
  );
}

function OptionEditor({
  option,
  onRename,
  onRecolor,
  onDelete,
  isDefault,
  onToggleDefault,
  onClose,
}: {
  option: SelectOption;
  onRename: (name: string) => void;
  onRecolor: (color: SelectOption["color"]) => void;
  onDelete: () => void;
  isDefault: boolean;
  onToggleDefault: () => void;
  onClose: () => void;
}) {
  return (
    <div className="select-opt-editor">
      <div className="select-opt-editor-head">
        <input
          className="filter-pop-input"
          value={option.name}
          autoFocus
          aria-label="Option name"
          data-own-escape
          onChange={(e) => onRename(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onClose();
            }
          }}
        />
        <button type="button" className="select-opt-icon is-danger" title="Delete option" aria-label="Delete option" onClick={onDelete}>
          <Icon name="trash" size={13} />
        </button>
        <button type="button" className="select-opt-icon" title="Done" aria-label="Done" onClick={onClose}>
          <Icon name="check" size={13} />
        </button>
      </div>
      <div className="select-opt-colors" role="radiogroup" aria-label="Colour">
        {SELECT_COLORS.map((c) => (
          <button
            type="button"
            key={c}
            role="radio"
            aria-checked={option.color === c}
            className={`select-swatch selc-${c}${option.color === c ? " active" : ""}`}
            title={c}
            aria-label={c}
            onClick={() => onRecolor(c)}
          />
        ))}
      </div>
      <button type="button" className={`select-opt-default${isDefault ? " active" : ""}`} title="Pre-fill this option on new rows" onClick={onToggleDefault}>
        <Icon name="star" size={12} />
        {isDefault ? "Default for new rows" : "Set as default"}
      </button>
    </div>
  );
}
