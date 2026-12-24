import { Icon } from "@cortex/ui";
import "./phone.css";

interface Props {
  /** Today's address, or null when Lists is off. */
  today: string | null;
  onToday: boolean;
  capture: boolean;
  drawerOpen: boolean;
  navigate: (to: string) => void;
  onSearch: () => void;
  onApps: () => void;
}

/**
 * The phone's floating bar: Today, Search and Apps in one rounded bar, with
 * Capture as its own accent button beside it. It steps aside while the
 * keyboard or a sheet is open (phone.css).
 */
export function FloatingBar({ today, onToday, capture, drawerOpen, navigate, onSearch, onApps }: Props) {
  return (
    <nav className="ph-bar-wrap" aria-label="Quick access">
      <div className="ph-bar cx-floating">
        {today && (
          <button type="button" className="ph-bar__btn" aria-current={onToday ? "page" : undefined} onClick={() => navigate(today)}>
            <Icon name="checklist" size={22} />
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
        <button type="button" className="ph-cap" aria-label="Capture" onClick={() => navigate("/capture")}>
          <Icon name="plus" size={26} />
        </button>
      )}
    </nav>
  );
}
