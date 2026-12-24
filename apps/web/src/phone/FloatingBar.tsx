import { Icon } from "@cortex/ui";
import "./phone.css";

interface Props {
  /** Today's address, or null when Lists is off. */
  today: string | null;
  onToday: boolean;
  capture: boolean;
  /** Captures waiting in the inbox. */
  captureCount: number;
  onCapture: () => void;
  /** The current app has a sidebar: show its button on the left. */
  sidebar: boolean;
  sidebarOpen: boolean;
  onSidebar: () => void;
  drawerOpen: boolean;
  navigate: (to: string) => void;
  onSearch: () => void;
  onApps: () => void;
}

/**
 * The phone's floating bar: the app's sidebar button on the left, Today,
 * Search and Apps in one rounded bar, and Capture as its own accent button
 * on the right. It steps aside while the
 * keyboard or a sheet is open (phone.css).
 */
export function FloatingBar({ today, onToday, capture, captureCount, onCapture, sidebar, sidebarOpen, onSidebar, drawerOpen, navigate, onSearch, onApps }: Props) {
  return (
    <nav className="ph-bar-wrap" aria-label="Quick access">
      {sidebar && (
        <button type="button" className="ph-side cx-floating" aria-label="Sidebar" aria-expanded={sidebarOpen} onClick={onSidebar}>
          <Icon name="sidebar" size={22} />
        </button>
      )}
      <div className="ph-bar cx-floating">
        {today && (
          <button type="button" className="ph-bar__btn" aria-current={onToday ? "page" : undefined} onClick={() => navigate(today)}>
            <Icon name={today === "/today" ? "sun" : "checklist"} size={22} />
            <span>Today</span>
          </button>
        )}
        <button type="button" className="ph-bar__btn" onClick={onSearch}>
          <Icon name="search" size={22} />
          <span>Search</span>
        </button>
        <button type="button" className="ph-bar__btn" aria-haspopup="dialog" aria-expanded={drawerOpen} onClick={onApps}>
          <Icon name="grid" size={22} />
          <span>Apps</span>
        </button>
      </div>
      {capture && (
        <button type="button" className="ph-cap" aria-label={captureCount ? `Capture (${captureCount} waiting)` : "Capture"} onClick={onCapture}>
          <Icon name="plus" size={26} />
          {captureCount > 0 && (
            <span className="ph-cap__count" aria-hidden="true">
              {captureCount > 99 ? "99+" : captureCount}
            </span>
          )}
        </button>
      )}
    </nav>
  );
}
