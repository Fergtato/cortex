import { Icon, type IconName } from "./Icon";
import { Menu, MenuItem, usePopover } from "./overlay";

export interface OverflowItem {
  label: string;
  icon?: IconName;
  onSelect: () => void;
  danger?: boolean;
}

/** A "…" button holding the actions that don't fit (an action sheet on phones). */
export function OverflowMenu({ label = "More actions", items }: { label?: string; items: OverflowItem[] }) {
  const pop = usePopover();
  if (!items.length) return null;
  return (
    <>
      <button
        ref={pop.ref}
        type="button"
        className="cx-btn cx-btn--ghost cx-btn--sm cx-btn--icon"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={pop.open}
        onClick={pop.toggle}
      >
        <Icon name="more" size={14} />
      </button>
      <Menu open={pop.open} onClose={pop.close} anchor={pop.ref} placement="bottom-end" aria-label={label}>
        {items.map((it) => (
          <MenuItem
            key={it.label}
            icon={it.icon}
            danger={it.danger}
            onClick={() => {
              pop.close();
              it.onSelect();
            }}
          >
            {it.label}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
