import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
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

/** Icons render in pages of this many as the grid scrolls, so opening is instant. */
const PAGE = 240;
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
  const [recent] = useState(readRecent);
  const [cat, setCat] = useState<string>("all");
  const [limit, setLimit] = useState(PAGE);
  const [active, setActive] = useState(-1);
  const [hover, setHover] = useState<string | null>(null);
  const [color, setColor] = useState<SelectColor | undefined>(currentColor);
  const grid = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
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

  const searching = query.trim().length > 0;
  const names = useMemo(() => {
    if (searching) return searchIcons(ICON_NAMES, query);
    if (cat === "recent") return recent;
    if (cat === "all") return ICON_NAMES;
    return index.get(cat) ?? [];
  }, [searching, query, cat, recent, index]);
  const shown = names.slice(0, limit);

  // A new list starts at the top with nothing highlighted.
  useLayoutEffect(() => {
    setLimit(PAGE);
    setActive(searching ? 0 : -1);
    grid.current?.scrollTo({ top: 0 });
  }, [names, searching]);

  // Render more as the sentinel at the end of the grid comes into view.
  useEffect(() => {
    const el = sentinel.current;
    const root = grid.current;
    if (!el || !root || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setLimit((l) => l + PAGE), { root, rootMargin: "400px" });
    io.observe(el);
    return () => io.disconnect();
  }, [names, limit]);

  // Keep the highlighted cell in view.
  useEffect(() => {
    if (active < 0) return;
    if (active >= limit) setLimit(active + PAGE);
    grid.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, limit]);

  const pick = (name: string) => {
    remember(name);
    onPick(name);
    onClose();
  };
  const chooseColor = (c: SelectColor | undefined) => {
    setColor(c);
    onPickColor(c);
  };

  const columns = () => {
    const el = grid.current?.querySelector(".ip-grid");
    return el ? getComputedStyle(el).gridTemplateColumns.split(" ").length || 1 : 1;
  };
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
        <div className="ip-scroll" ref={grid}>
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
            <div className="ip-grid" id="ip-grid" role="listbox" aria-label="Icons" onPointerLeave={() => setHover(null)}>
              {shown.map((n, i) => (
                <button
                  key={n}
                  type="button"
                  role="option"
                  tabIndex={-1}
                  data-i={i}
                  aria-selected={n === current}
                  aria-label={humanize(n)}
                  title={humanize(n)}
                  className={cx("ip-cell", i === active && "is-active", n === current && "is-current")}
                  onPointerEnter={() => setHover(n)}
                  onClick={() => pick(n)}
                >
                  <Icon name={n} size={20} color={color} />
                </button>
              ))}
            </div>
          )}
          {shown.length < names.length && <div ref={sentinel} className="ip-more" aria-hidden />}
        </div>
      </div>
    </Modal>
  );
}
