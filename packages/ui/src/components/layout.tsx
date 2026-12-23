import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cx, useControlled } from "../cx";
import { LogoMark } from "./Logo";
import { Icon, type IconName } from "./Icon";
import { Kbd } from "./controls";
import { Modal } from "./overlay";

export interface RailApp {
  id: string;
  label: string;
  icon: IconName;
  badge?: number | string;
  /** Pinned to the foot of the rail (Settings). */
  bottom?: boolean;
}

export interface AppRailProps {
  apps: RailApp[];
  active?: string;
  onSelect?: (id: string) => void;
  logo?: ReactNode;
  footer?: ReactNode;
  className?: string;
}

/** Apps shown in the phone tab bar before "More". */
const PHONE_TABS = 4;

/**
 * The narrow app switcher on the far left of every screen. One accent
 * indicator slides to the current app. On phones it becomes a tab bar with
 * the first apps and More, which opens every app in a sheet.
 */
export function AppRail({ apps, active, onSelect, logo, footer, className }: AppRailProps) {
  const [cur, setCur] = useControlled(active, apps[0]?.id ?? "", onSelect);
  const [more, setMore] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const ind = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  const main = apps.filter((a) => !a.bottom);
  const bottom = apps.filter((a) => a.bottom);
  // Phone tabs: the first apps, with the current app taking the last tab when it isn't among them.
  const firstIds = main.slice(0, PHONE_TABS).map((a) => a.id);
  const tabIds = new Set(firstIds.includes(cur) || !apps.some((a) => a.id === cur) ? firstIds : [...firstIds.slice(0, PHONE_TABS - 1), cur]);
  const overflowIds = new Set(apps.filter((a) => !tabIds.has(a.id)).map((a) => a.id));

  // Slide the indicator to the current button (instantly the first time).
  useLayoutEffect(() => {
    const el = nav.current;
    const mark = ind.current;
    if (!el || !mark) return;
    const place = () => {
      const btn = el.querySelector<HTMLElement>(".cx-rail__btn[aria-current='page']:not(.cx-rail__more)");
      if (!btn || btn.offsetParent === null) {
        mark.style.opacity = "0";
        return;
      }
      mark.classList.toggle("is-instant", !placed.current);
      mark.style.opacity = "1";
      mark.style.transform = `translateY(${btn.offsetTop + (btn.offsetHeight - mark.offsetHeight) / 2}px)`;
      el.classList.add("has-ind");
      placed.current = true;
    };
    place();
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(place) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [cur, apps.length]);

  const btn = (a: RailApp) => (
    <button
      key={a.id}
      type="button"
      className="cx-rail__btn"
      title={a.label}
      aria-label={a.label}
      aria-current={cur === a.id ? "page" : undefined}
      data-overflow={overflowIds.has(a.id) ? "" : undefined}
      onClick={() => setCur(a.id)}
    >
      <Icon name={a.icon} size={20} />
      {a.badge != null && <span className="cx-rail__badge">{a.badge}</span>}
    </button>
  );
  return (
    <nav ref={nav} className={cx("cx-rail", className)} aria-label="Apps">
      <span ref={ind} className="cx-rail__ind" aria-hidden />
      <div className="cx-rail__mark">{logo ?? <LogoMark />}</div>
      {main.map(btn)}
      <div className="cx-rail__spacer" />
      {bottom.map(btn)}
      <button
        type="button"
        className="cx-rail__btn cx-rail__more"
        aria-label="More apps"
        aria-haspopup="dialog"
        aria-expanded={more}
        onClick={() => setMore(true)}
      >
        <Icon name="more" size={20} />
      </button>
      {footer}
      <Modal open={more} onClose={() => setMore(false)} title="Apps" size="sm">
        <div className="cx-apps-sheet">
          {apps.map((a) => (
            <button
              key={a.id}
              type="button"
              className="cx-apps-sheet__app"
              aria-current={cur === a.id ? "page" : undefined}
              onClick={() => {
                setMore(false);
                setCur(a.id);
              }}
            >
              <span>
                <Icon name={a.icon} size={22} />
              </span>
              <span className="cx-apps-sheet__label">{a.label.replace(/ \(.*\)$/, "")}</span>
            </button>
          ))}
        </div>
      </Modal>
    </nav>
  );
}

export interface SidebarItem {
  id: string;
  label: string;
  icon?: IconName;
  /** A colour dot in place of the icon (a CSS colour, e.g. a `var(--sel-*)`). */
  dot?: string;
  count?: number | string;
  kbd?: string;
}

export interface SidebarSection {
  label?: string;
  items: SidebarItem[];
  add?: string;
  onAdd?: () => void;
}

export interface SidebarProps {
  title: ReactNode;
  actions?: ReactNode;
  sections?: SidebarSection[];
  active?: string;
  onSelect?: (id: string) => void;
  footer?: ReactNode;
  className?: string;
  /** Before the sections. */
  children?: ReactNode;
  /** After the sections. */
  after?: ReactNode;
}

/** The current app's own navigation. Labelled sections collapse. */
export function Sidebar({ title, actions, sections = [], active, onSelect, footer, className, children, after }: SidebarProps) {
  const first = sections.flatMap((s) => s.items)[0]?.id ?? "";
  const [cur, setCur] = useControlled(active, first, onSelect);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  return (
    <aside className={cx("cx-side", className)}>
      <div className="cx-side__head">
        <span className="cx-side__title">{title}</span>
        {actions && <span className="cx-side__actions">{actions}</span>}
      </div>
      <div className="cx-side__body">
        {children}
        {sections.map((s, si) => {
          const key = s.label ?? `s${si}`;
          const shut = !!collapsed[key];
          return (
            <div key={key} className="cx-side__section">
              {s.label && (
                <button
                  type="button"
                  className="cx-side__group"
                  aria-expanded={!shut}
                  onClick={() => setCollapsed({ ...collapsed, [key]: !shut })}
                >
                  <Icon name="chevron-down" size={12} className={shut ? "is-shut" : undefined} />
                  {s.label}
                </button>
              )}
              {!shut && (
                <ul className="cx-side__list">
                  {s.items.map((it) => (
                    <li key={it.id}>
                      <button
                        type="button"
                        className="cx-nav"
                        aria-current={cur === it.id ? "page" : undefined}
                        onClick={() => setCur(it.id)}
                      >
                        {it.icon && <Icon name={it.icon} size={16} />}
                        {it.dot && <span className="cx-nav__dot" style={{ background: it.dot }} aria-hidden />}
                        <span className="cx-nav__label">{it.label}</span>
                        {it.count != null && <span className="cx-nav__count">{it.count}</span>}
                        {it.kbd && <Kbd>{it.kbd}</Kbd>}
                      </button>
                    </li>
                  ))}
                  {s.add && (
                    <li>
                      <button type="button" className="cx-nav cx-nav--add" onClick={s.onAdd}>
                        <Icon name="plus" size={16} />
                        <span className="cx-nav__label">{s.add}</span>
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </div>
          );
        })}
        {after}
      </div>
      {footer && <div className="cx-side__foot">{footer}</div>}
    </aside>
  );
}

export interface TopBarProps {
  crumbs: ReactNode[];
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}

/** The canvas header: breadcrumb on the left, at most one primary action on the right. */
export function TopBar({ crumbs, actions, className, children }: TopBarProps) {
  return (
    <header className={cx("cx-top", className)}>
      <nav aria-label="Breadcrumb">
        <ol className="cx-crumbs">
          {crumbs.map((c, i) => (
            <li key={i} aria-current={i === crumbs.length - 1 ? "page" : undefined}>
              {c}
            </li>
          ))}
        </ol>
      </nav>
      {children}
      {actions && <div className="cx-top__actions">{actions}</div>}
    </header>
  );
}

export interface AppShellProps {
  rail?: ReactNode;
  sidebar?: ReactNode;
  topbar?: ReactNode;
  /** `dots` = the editable-dashboard canvas. */
  canvas?: "plain" | "dots";
  style?: CSSProperties;
  className?: string;
  children?: ReactNode;
}

/** The frame every app renders inside. */
export function AppShell({ rail, sidebar, topbar, canvas, style, className, children }: AppShellProps) {
  return (
    <div className={cx("cx-shell", className)} style={style}>
      {rail}
      {sidebar}
      <main className="cx-main">
        {topbar}
        <div className={cx("cx-canvas", canvas === "dots" && "cx-canvas--dots")}>{children}</div>
      </main>
    </div>
  );
}
