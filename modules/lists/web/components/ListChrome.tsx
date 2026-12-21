import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Icon, type IconName } from "@cortex/ui";
import { Popover } from "./Popover";
import { Icon as CatalogueIcon, IconPicker } from "@cortex/icons";
import { useDialog, useRouter } from "@cortex/core";
import { useStoreContext } from "../context";
import { BASE } from "../routes";
import { isSimple, type AnyList } from "../types";
import { exportDatabase } from "./database/ExportControls";

/*
 * The parts every list page shares with Notes pages: a big title row (icon +
 * borderless name) and icon buttons on the right of the breadcrumbs.
 */

export function ListTitle({ list }: { list: AnyList }) {
  const store = useStoreContext();
  const [name, setName] = useState(list.name);
  useEffect(() => setName(list.name), [list.name]);
  return (
    <div className="ls-title-row">
      <CatalogueIcon name={list.icon || (isSimple(list) ? "list-todo" : "table")} size={28} color={list.iconColor} className="ls-title-row__icon" />
      <input
        className="ls-page-title"
        value={name}
        aria-label="List name"
        placeholder="Untitled list"
        onChange={(e) => setName(e.target.value)}
        onBlur={() => name !== list.name && store.updateList(list.id, { name })}
        onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      />
    </div>
  );
}

export interface MenuEntry {
  label: string;
  icon?: IconName;
  danger?: boolean;
  run: () => void | Promise<void>;
}

/** An icon button that opens a small menu under it. */
export function IconMenu({ icon, label, items }: { icon: IconName; label: string; items: MenuEntry[] }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  return (
    <span className="ls-menu-wrap" ref={wrap}>
      <Button size="sm" variant="ghost" icon={icon} aria-label={label} title={label} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)} />
      {open && (
        <Popover anchor={wrap} onClose={() => setOpen(false)} placement="bottom-end" className="ls-menu" role="menu" aria-label={label}>
            {items.map((it) => (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className={`ls-menu__item${it.danger ? " is-danger" : ""}`}
                onClick={() => {
                  setOpen(false);
                  void it.run();
                }}
              >
                {it.icon && <Icon name={it.icon} size={14} />}
                {it.label}
              </button>
            ))}
        </Popover>
      )}
    </span>
  );
}

/** Top-bar buttons: icon, export (advanced), page-specific extras, delete. */
export function ListActions({ list, children, menu = [] }: { list: AnyList; children?: ReactNode; menu?: MenuEntry[] }) {
  const store = useStoreContext();
  const dialog = useDialog();
  const { navigate } = useRouter();
  const [picking, setPicking] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);

  const remove = async () => {
    if (await dialog.confirm(`Delete "${list.name || "Untitled"}" and everything in it?`, { confirmLabel: "Delete", danger: true })) {
      store.deleteDatabase(list.id);
      navigate(BASE);
    }
  };

  return (
    <span className="ls-head-actions">
      {children}
      <span className="icon-picker-anchor ls-top-picker" ref={anchor}>
        <Button size="sm" variant="ghost" icon="smile" aria-label="Change icon" title="Change icon" onClick={() => setPicking(true)} />
        {picking && (
          <IconPicker
            current={list.icon}
            currentColor={list.iconColor}
            onPick={(icon) => store.updateList(list.id, { icon })}
            onPickColor={(iconColor) => store.updateList(list.id, { iconColor })}
            onClose={() => setPicking(false)}
          />
        )}
      </span>
      {!isSimple(list) && (
        <IconMenu
          icon="download"
          label="Export"
          items={[
            { label: "Export as CSV", run: () => exportDatabase(list, "csv") },
            { label: "Export as JSON", run: () => exportDatabase(list, "json") },
            { label: "Export as Markdown", run: () => exportDatabase(list, "md") },
          ]}
        />
      )}
      {menu.length > 0 && <IconMenu icon="more" label="More" items={menu} />}
      <Button size="sm" variant="ghost" icon="trash" aria-label="Delete list" title="Delete list" onClick={() => void remove()} />
    </span>
  );
}
