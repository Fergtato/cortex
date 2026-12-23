import { memo, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button, Icon as UiIcon, Modal, cx } from "@cortex/ui";
import { SELECT_COLORS, type SelectColor } from "./colors";
import { ICON_CATEGORIES, categoriesOf, humanize, searchIcons } from "./categories";
import "./icons.css";
import { Icon, ICON_NAMES } from "./Icon";

interface Props {
  current?: string;
  currentColor?: SelectColor;
  onPick: (icon: string | undefined) => void;
  onPickColor: (color: SelectColor | undefined) => void;
  onClose: () => void;
}

/* The grid is virtual: only the rows in view (plus a few) are in the page. */
const GAP = 4;
const OVERSCAN = 4;
const RECENT_KEY = "cortex.recentIcons";
const RECENT_MAX = 32;

function readRecent(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && ICON_NAMES.includes(n)) : [];
  } catch {
    return [];
  }
}

function remember(name: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([name, ...readRecent().filter((n) => n !== name)].slice(0, RECENT_MAX)));
  } catch {
    /* storage unavailable: recents just aren't kept */
  }
}

// Category membership is computed once for the whole catalogue.
let byCategory: Map<string, string[]> | null = null;
function categoryIndex() {
  if (byCategory) return byCategory;
  byCategory = new Map([...ICON_CATEGORIES.map((c) => [c.id, [] as string[]] as const), ["other", []]]);
  for (const n of ICON_NAMES) for (const id of categoriesOf(n)) byCategory.get(id)!.push(n);
  return byCategory;
}

const COLOR_LABEL: Record<SelectColor, string> = {
  gray: "Grey",
  red: "Red",
  orange: "Orange",
  yellow: "Yellow",
  green: "Green",
  cyan: "Cyan",
  blue: "Blue",
  purple: "Purple",
  pink: "Pink",
};

/**
 * The icon chooser: a large dialog with the whole catalogue, category tabs,
 * ranked search (synonyms and typos too), recent picks and a colour. Picking
 * an icon closes it; the colour applies at once and stays open.
 */
export function IconPicker({ current, currentColor, onPick, onPickColor, onClose }: Props) {
  const [query, setQuery] = useState("");
  // Typing stays instant; the results catch up a frame later.
  const deferredQuery = useDeferredValue(query);
  const [recent] = useState(readRecent);
  const [cat, setCat] = useState<string>("all");
  const [active, setActive] = useState(-1);
  const [hover, setHover] = useState<string | null>(null);
  const [color, setColor] = useState<SelectColor | undefined>(currentColor);
  const grid = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [view, setView] = useState({ width: 0, height: 0, top: 0, scroll: 0, min: 48 });
  const index = categoryIndex();

  const tabs = useMemo(
    () => [
      ...(recent.length ? [{ id: "recent", label: "Recent", count: recent.length }] : []),
      { id: "all", label: "All icons", count: ICON_NAMES.length },
      ...ICON_CATEGORIES.map((c) => ({ id: c.id, label: c.label, count: index.get(c.id)!.length })),
      { id: "other", label: "Other", count: index.get("other")!.length },
    ],
    [recent, index],
  );

  const searching = deferredQuery.trim().length > 0;
  const names = useMemo(() => {
    if (searching) return searchIcons(ICON_NAMES, deferredQuery);
    if (cat === "recent") return recent;
    if (cat === "all") return ICON_NAMES;
    return index.get(cat) ?? [];
  }, [searching, deferredQuery, cat, recent, index]);

  // Grid geometry: columns from the width (cells are square, at least --ip-cell wide).
  const cols = Math.max(1, Math.floor((view.width + GAP) / (view.min + GAP)));
  const cell = view.width ? (view.width - GAP * (cols - 1)) / cols : view.min;
  const rowH = cell + GAP;
  const rows = Math.ceil(names.length / cols);
  const inView = view.scroll - view.top;
  const first = Math.max(0, Math.floor(inView / rowH) - OVERSCAN);
  const last = Math.min(rows, Math.ceil((inView + view.height) / rowH) + OVERSCAN);
  const shown = names.slice(first * cols, last * cols);

  // Measure the scroll area and the grid's width; re-measure on resize.
  const measure = useCallback(() => {
    const sc = grid.current;
    const g = body.current;
    if (!sc) return;
    const min = parseFloat(getComputedStyle(sc).getPropertyValue("--ip-cell")) || 48;
    setView((v) => {
      const next = { width: g?.clientWidth ?? v.width, height: sc.clientHeight, top: g?.offsetTop ?? v.top, scroll: sc.scrollTop, min };
      return next.width === v.width && next.height === v.height && next.top === v.top && next.scroll === v.scroll && next.min === v.min ? v : next;
    });
  }, []);
  useLayoutEffect(() => {
    measure();
    const sc = grid.current;
    if (!sc || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(sc);
    if (body.current) ro.observe(body.current);
    return () => ro.disconnect();
  }, [measure, names.length === 0]);
  const frame = useRef(0);
  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(measure);
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // A new list starts at the top with nothing highlighted.
  useLayoutEffect(() => {
    setActive(searching ? 0 : -1);
    grid.current?.scrollTo({ top: 0 });
  }, [names, searching]);

  // Keep the highlighted cell in view (it may not be rendered yet, so scroll by row).
  useEffect(() => {
    const sc = grid.current;
    if (active < 0 || !sc) return;
    const top = view.top + Math.floor(active / cols) * rowH;
    const pad = 40;
    if (top < sc.scrollTop + pad) sc.scrollTop = top - pad;
    else if (top + rowH > sc.scrollTop + sc.clientHeight) sc.scrollTop = top + rowH - sc.clientHeight + GAP;
    // Only the highlight moving should scroll, not the geometry changing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const pickRef = useRef<(name: string) => void>(() => {});
  pickRef.current = (name: string) => {
    remember(name);
    onPick(name);
    onClose();
  };
  const pick = useCallback((name: string) => pickRef.current(name), []);
  const chooseColor = (c: SelectColor | undefined) => {
    setColor(c);
    onPickColor(c);
  };

  const columns = () => cols;
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = names.length;
    if (!n) return;
    const move = (to: number) => {
      e.preventDefault();
      setActive(Math.max(0, Math.min(n - 1, to)));
    };
    if (e.key === "ArrowDown") move(active < 0 ? 0 : active + columns());
    else if (e.key === "ArrowUp") move(active - columns());
    else if (e.key === "ArrowRight" && active >= 0) move(active + 1);
    else if (e.key === "ArrowLeft" && active >= 0) move(active - 1);
    else if (e.key === "PageDown") move(active + columns() * 5);
    else if (e.key === "PageUp") move(active - columns() * 5);
    else if (e.key === "Enter" && names[Math.max(0, active)]) {
      e.preventDefault();
      pick(names[Math.max(0, active)]);
    }
  };

  const focus = hover ?? (active >= 0 ? names[active] : undefined) ?? current;
  const catLabel = searching ? null : tabs.find((t) => t.id === cat)?.label;

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      className="ip"
      bodyClassName="ip-body"
      title="Choose an icon"
      footer={
        <>
          <div className="ip-preview" aria-live="polite">
            <span className="ip-preview__tile">{focus ? <Icon name={focus} size={22} color={color} /> : <UiIcon name="smile" size={20} />}</span>
            <span className="ip-preview__text">
              <strong>{focus ? humanize(focus) : "No icon"}</strong>
              <span>{focus === current && current ? "Current icon" : focus ? "Press Enter or click to use it" : "Pick one from the grid"}</span>
            </span>
          </div>
          {current && (
            <Button
              variant="ghost"
              onClick={() => {
                onPick(undefined);
                onPickColor(undefined);
                onClose();
              }}
            >
              Remove icon
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="ip-bar">
        <label className="cx-input cx-input--lg ip-search">
          <UiIcon name="search" size={15} />
          <input
            ref={input}
            autoFocus
            value={query}
            placeholder={`Search ${ICON_NAMES.length.toLocaleString("en-GB")} icons`}
            aria-label="Search icons"
            aria-controls="ip-grid"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKey}
          />
          {query && (
            <button type="button" className="ip-clear" aria-label="Clear search" onClick={() => (setQuery(""), input.current?.focus())}>
              <UiIcon name="x" size={14} />
            </button>
          )}
        </label>
        <div className="ip-colors" role="radiogroup" aria-label="Icon colour">
          <button
            type="button"
            role="radio"
            aria-checked={!color}
            className={cx("ip-swatch ip-swatch--none", !color && "is-on")}
            title="Text colour"
            aria-label="Text colour"
            onClick={() => chooseColor(undefined)}
          />
          {SELECT_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color === c}
              className={cx("ip-swatch", `selc-${c}`, color === c && "is-on")}
              title={COLOR_LABEL[c]}
              aria-label={COLOR_LABEL[c]}
              onClick={() => chooseColor(c)}
            />
          ))}
        </div>
      </div>
      <div className="ip-main">
        <nav className="ip-cats" aria-label="Icon categories">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className="ip-cat"
              aria-current={!searching && cat === t.id ? "true" : undefined}
              onClick={() => {
                setQuery("");
                setCat(t.id);
                input.current?.focus();
              }}
            >
              <span>{t.label}</span>
              <span className="ip-cat__n">{t.count}</span>
            </button>
          ))}
        </nav>
        <div className="ip-scroll" ref={grid} onScroll={onScroll}>
          <div className="ip-head">
            <span className="cx-label">{searching ? `${names.length} result${names.length === 1 ? "" : "s"}` : catLabel}</span>
            {!searching && <span className="ip-head__n">{names.length}</span>}
          </div>
          {names.length === 0 ? (
            <div className="ip-empty">
              <UiIcon name="search" size={20} />
              <p>No icons match “{query.trim()}”</p>
              <span>Try a broader word, like “money”, “home” or “arrow”.</span>
            </div>
          ) : (
            <div ref={body} className="ip-window" style={{ height: rows ? rows * rowH - GAP : 0 }}>
              <div
                className="ip-grid"
                id="ip-grid"
                role="listbox"
                aria-label="Icons"
                style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, transform: `translateY(${first * rowH}px)` }}
                onPointerOver={(e) => {
                  const n = (e.target as HTMLElement).closest<HTMLElement>("[data-name]")?.dataset.name ?? null;
                  if (n) setHover((h) => (h === n ? h : n));
                }}
                onPointerLeave={() => setHover(null)}
              >
                {shown.map((n, j) => {
                  const i = first * cols + j;
                  return <IconCell key={n} name={n} index={i} active={i === active} current={n === current} color={color} onPick={pick} />;
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** One cell. Memoised, so moving the mouse (which only changes the preview) never re-renders the grid. */
const IconCell = memo(function IconCell({ name, index, active, current, color, onPick }: { name: string; index: number; active: boolean; current: boolean; color: SelectColor | undefined; onPick: (name: string) => void }) {
  const label = humanize(name);
  return (
    <button
      type="button"
      role="option"
      tabIndex={-1}
      data-i={index}
      data-name={name}
      aria-selected={current}
      aria-label={label}
      title={label}
      className={cx("ip-cell", active && "is-active", current && "is-current")}
      onClick={() => onPick(name)}
    >
      <Icon name={name} size={20} color={color} />
    </button>
  );
});
