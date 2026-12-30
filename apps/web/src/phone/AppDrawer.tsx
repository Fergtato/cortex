import { useState } from "react";
import { Icon, Modal, type IconName } from "hexium";
import { filterApps } from "./apps";

export interface DrawerApp {
  id: string;
  label: string;
  icon: IconName;
  /** A count, shown on the tile (Capture: items waiting). */
  badge?: number;
}

interface Props {
  open: boolean;
  onClose: () => void;
  /** Every enabled app, in the person's order. */
  apps: DrawerApp[];
  active: string;
  onOpen: (id: string) => void;
  onSettings: () => void;
  /** Admins only: note something to fix on the page behind. */
  onLogIssue?: () => void;
}

/** Every app as a tile, a field to find one, then Settings. A sheet on the phone. */
export function AppDrawer({ open, onClose, apps, active, onOpen, onSettings, onLogIssue }: Props) {
  const [q, setQ] = useState("");
  const shown = filterApps(apps, q);
  const close = () => {
    setQ("");
    onClose();
  };
  const go = (fn: () => void) => () => {
    close();
    fn();
  };
  return (
    <Modal open={open} onClose={close} size="sm" hideClose className="ph-drawer" bodyClassName="ph-drawer__body">
      {/* Focus lands here, not in the field, so the keyboard stays down until asked for. */}
      <div tabIndex={-1} data-autofocus className="ph-drawer__inner" aria-label="Apps" role="group">
        <label className="cx-input ph-drawer__find">
          <Icon name="search" size={18} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an app" aria-label="Find an app" />
        </label>
        <div className="ph-drawer__grid">
          {shown.map((a) => (
            <button key={a.id} type="button" className="ph-tile" aria-current={a.id === active ? "page" : undefined} onClick={go(() => onOpen(a.id))}>
              <span className="ph-tile__icon">
                <Icon name={a.icon} size={26} />
                {a.badge ? <span className="ph-tile__badge">{a.badge > 99 ? "99+" : a.badge}</span> : null}
              </span>
              <span className="ph-tile__label">{a.label}</span>
            </button>
          ))}
          {shown.length === 0 && <p className="ph-drawer__none">No app called “{q.trim()}”</p>}
        </div>
        <button type="button" className="ph-drawer__settings" aria-current={active === "settings" ? "page" : undefined} onClick={go(onSettings)}>
          <Icon name="sliders" size={20} />
          Settings
        </button>
        {onLogIssue && (
          <button type="button" className="ph-drawer__settings" onClick={go(onLogIssue)}>
            <Icon name="flag" size={20} />
            Log an issue
          </button>
        )}
      </div>
    </Modal>
  );
}
