import { useState } from "react";
import { Popover } from "../Popover";
import { useDialog } from "@cortex/core";
import { Icon, type IconName } from "@cortex/ui";
import { PROPERTY_TYPES, type Database, type DatabaseView, type PropertyDef, type PropertyType } from "../../types";
import type { Store } from "../../store";

/*
 * One settings popover per column, opened by clicking its header: name, type,
 * wrap, formula, sort, hide, insert, duplicate and delete. It's an anchored
 * Popover (portalled to <body>) so the table's scroll box can't clip it.
 */

export const TYPE_LABEL: Record<PropertyType, string> = {
  text: "Text",
  number: "Number",
  select: "Select",
  multiselect: "Multi-select",
  date: "Date",
  checkbox: "Checkbox",
  url: "Link",
  image: "Image",
  formula: "Formula",
  created_time: "Created time",
  last_edited_time: "Edited time",
  auto_id: "ID",
};

export const TYPE_ICON: Record<PropertyType, IconName> = {
  text: "type",
  number: "hash",
  select: "tag",
  multiselect: "tag",
  date: "calendar",
  checkbox: "checklist",
  url: "link",
  image: "image",
  formula: "code",
  created_time: "clock",
  last_edited_time: "clock",
  auto_id: "hash",
};

const canWrap = (type: PropertyType) => type === "text" || type === "url";

interface Props {
  db: Database;
  view: DatabaseView;
  store: Store;
  prop: PropertyDef;
  /** The header cell the menu hangs from. */
  anchor: HTMLElement;
  onClose: () => void;
}

export function ColumnMenu({ db, view, store, prop, anchor, onClose }: Props) {
  const dialog = useDialog();
  const [name, setName] = useState(prop.name);
  const index = db.properties.findIndex((p) => p.id === prop.id);
  const isTitle = index === 0;
  const sort = view.sort?.propId === prop.id ? view.sort.dir : null;


  const commitName = () => {
    const n = name.trim();
    if (n && n !== prop.name) store.updateProperty(db.id, prop.id, { name: n });
  };
  const close = () => {
    commitName();
    onClose();
  };
  const run = (fn: () => void | Promise<void>) => () => {
    commitName();
    onClose();
    void fn();
  };
  const insert = (at: number) => run(async () => {
    const raw = await dialog.prompt("Property name:");
    if (raw?.trim()) store.addProperty(db.id, raw.trim(), "text", at);
  });

  const item = (icon: IconName, label: string, onClick: () => void, opts: { danger?: boolean; on?: boolean } = {}) => (
    <button type="button" role="menuitem" className={`ls-menu__item ls-colmenu__item${opts.danger ? " is-danger" : ""}${opts.on ? " is-on" : ""}`} onClick={onClick}>
      <Icon name={icon} size={14} />
      <span>{label}</span>
      {opts.on && <Icon name="check" size={12} className="ls-colmenu__tick" />}
    </button>
  );

  return (
    <Popover anchor={anchor} onClose={close} className="ls-colmenu" role="menu" aria-label={`${prop.name} settings`} restoreFocus={false}>
        <input
          className="cx-input ls-colmenu__name"
          value={name}
          aria-label="Column name"
          autoFocus
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && close()}
        />
        <label className="ls-colmenu__row">
          <span>Type</span>
          <select
            className="cx-input"
            value={prop.type}
            onChange={(e) => store.updateProperty(db.id, prop.id, { type: e.target.value as PropertyType })}
          >
            {PROPERTY_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        {prop.type === "formula" &&
          item("code", prop.formula ? "Edit formula" : "Set formula", run(async () => {
            const raw = await dialog.prompt("Formula (reference fields by name, e.g. {Price} * {Qty}):", prop.formula ?? "");
            if (raw !== null) store.updateProperty(db.id, prop.id, { formula: raw });
          }))}
        {canWrap(prop.type) && item("wrap", "Wrap text", () => store.updateProperty(db.id, prop.id, { wrap: !prop.wrap }), { on: !!prop.wrap })}
        <div className="ls-pop-sep" />
        {item("arrow-up", "Sort ascending", () => store.updateView(db.id, view.id, { sort: sort === "asc" ? null : { propId: prop.id, dir: "asc" } }), { on: sort === "asc" })}
        {item("arrow-down", "Sort descending", () => store.updateView(db.id, view.id, { sort: sort === "desc" ? null : { propId: prop.id, dir: "desc" } }), { on: sort === "desc" })}
        {!isTitle && (
          <>
            {item("eye-off", "Hide column", run(() => store.updateView(db.id, view.id, { hiddenPropIds: [...(view.hiddenPropIds ?? []), prop.id] })))}
            <div className="ls-pop-sep" />
            {item("chevron-left", "Insert left", insert(index))}
          </>
        )}
        {isTitle && <div className="ls-pop-sep" />}
        {item("chevron-right", "Insert right", insert(index + 1))}
        {!isTitle && (
          <>
            {item("copy", "Duplicate", run(() => void store.duplicateProperty(db.id, prop.id)))}
            {item("trash", "Delete", run(async () => {
              if (await dialog.confirm(`Delete property "${prop.name}"?`, { confirmLabel: "Delete", danger: true })) store.deleteProperty(db.id, prop.id);
            }), { danger: true })}
          </>
        )}
    </Popover>
  );
}
