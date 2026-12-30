import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { findPlaces, api, readRecent, splitPath, useRouter, useSettings, type CortexModule, type SearchHit } from "@cortex/core";
import { Icon, useLayer, type IconName } from "hexium";
import "./search.css";

/*
 * Global search (Ctrl/⌘+K). Apps and settings match locally as you type;
 * everything else comes from `/api/search`, which asks every module's search
 * hook. Results group by app in rail order; arrows move, Enter opens.
 */

interface Row {
  key: string;
  title: string;
  snippet?: string;
  icon: IconName;
  href: string;
}
interface Group {
  id: string;
  label: string;
  rows: Row[];
}

const SETTINGS: { label: string; href: string }[] = [
  { label: "Appearance", href: "/settings" },
  { label: "Apps", href: "/settings/modules" },
  { label: "Account", href: "/settings/account" },
  { label: "AI", href: "/settings/ai" },
  { label: "Connections", href: "/settings/connections" },
  { label: "Backup", href: "/settings/backup" },
  { label: "Trash", href: "/settings/trash" },
];

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** The query's first match in `text`, marked. */
function Marked({ text, q }: { text: string; q: string }): ReactNode {
  const i = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (i < 0) return text;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

export default function SearchPalette({ modules, takeTyped, onClose }: { modules: CortexModule[]; takeTyped?: () => string; onClose: () => void }) {
  const { navigate } = useRouter();
  // Starts with anything typed while this was opening.
  const [q, setQ] = useState(() => takeTyped?.() ?? "");
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const term = useDebounced(q.trim(), 140);
  const remote = useQuery({
    queryKey: ["search", term],
    queryFn: () => api<{ hits: SearchHit[] }>(`/search?q=${encodeURIComponent(term)}`).then((r) => r.hits),
    enabled: term.length >= 2,
    staleTime: 15_000,
    placeholderData: (prev) => prev,
  });

  // Films, music and books nobody has saved yet. A slower second question, so the person's own things never wait for it.
  const { settings } = useSettings();
  const catalogues = settings.searchCatalogues !== false;
  const slow = useDebounced(q.trim(), 450);
  const apps = modules.map((m) => m.id).join(",");
  const more = useQuery({
    queryKey: ["search", "catalogue", slow, apps],
    queryFn: () => api<{ hits: SearchHit[] }>(`/search/catalogue?q=${encodeURIComponent(slow)}&apps=${apps}`).then((r) => r.hits),
    enabled: catalogues && slow.length >= 3,
    staleTime: 5 * 60_000,
    retry: false,
  });

  // Recently opened pages (this device), shown while the box is empty.
  const [recent] = useState(() => readRecent());
  const groups = useMemo<Group[]>(() => {
    const ql = q.trim().toLowerCase();
    const out: Group[] = [];
    if (!ql) {
      const byId = new Map(modules.map((m) => [m.id, m]));
      const rows = recent
        .map((v) => ({ v, m: byId.get(splitPath(v.path).moduleId ?? "") }))
        .filter((x) => x.m || x.v.path.startsWith("/settings"))
        .slice(0, 8)
        .map(({ v, m }) => ({ key: `recent:${v.path}`, title: v.title, snippet: m?.name ?? "Settings", icon: (m?.icon ?? "sliders") as IconName, href: v.path }));
      if (rows.length) out.push({ id: "recent", label: "Recent", rows });
    }
    // Jump to an app or a settings page.
    const go: Row[] = ql
      ? [
          ...findPlaces(modules.map((m) => ({ id: m.id, name: m.name, icon: m.icon, places: m.places ?? [] })), ql).slice(0, 5).map((p) => ({ key: `app:${p.to}`, title: p.title, snippet: p.title === p.app.name ? "App" : p.app.name, icon: p.app.icon, href: p.to })),
          ...SETTINGS.filter((s) => s.label.toLowerCase().includes(ql) || "settings".startsWith(ql)).map((s) => ({ key: `set:${s.href}`, title: s.label, snippet: "Settings", icon: "sliders" as IconName, href: s.href })),
        ]
      : modules.map((m) => ({ key: `app:${m.id}`, title: m.name, snippet: "App", icon: m.icon, href: m.id === "home" ? "/" : `/${m.id}` }));
    if (go.length) out.push({ id: "go", label: ql ? "Go to" : "Apps", rows: go.slice(0, ql ? 6 : 12) });
    if (term.length >= 2 && remote.data) {
      for (const m of modules) {
        const hits = remote.data.filter((h) => h.source === m.id).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
        if (hits.length)
          out.push({
            id: m.id,
            label: m.name,
            rows: hits.map((h) => ({ key: `${h.source}:${h.id}`, title: h.title, snippet: h.snippet, icon: (h.icon as IconName) ?? m.icon, href: h.href })),
          });
      }
    }
    // After everything of the person's own, so rows already on screen don't move.
    if (catalogues && slow === q.trim() && more.data) {
      const shown = new Set(out.flatMap((g) => g.rows.map((r) => r.href)));
      for (const m of modules) {
        const hits = more.data.filter((h) => h.source === m.id && !shown.has(h.href));
        if (hits.length) out.push({ id: `more:${m.id}`, label: `More in ${m.name}`, rows: hits.map((h) => ({ key: `more:${h.source}:${h.id}`, title: h.title, snippet: h.snippet, icon: (h.icon as IconName) ?? m.icon, href: h.href })) });
      }
    }
    return out;
  }, [q, term, remote.data, modules, recent, catalogues, slow, more.data]);

  const flat = groups.flatMap((g) => g.rows);
  useEffect(() => setActive(0), [q, remote.data]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const open = (r: Row | undefined) => {
    if (!r) return;
    onClose();
    navigate(r.href);
  };

  const searching = term.length >= 2 && (remote.isFetching || term !== q.trim());
  // Enter while results for the new words are still coming opens the first of
  // those, not a leftover from the previous words.
  const [pendingEnter, setPendingEnter] = useState(false);
  useEffect(() => {
    if (pendingEnter && !searching) {
      setPendingEnter(false);
      open(flat[0]);
    }
  });
  const looking = catalogues && q.trim().length >= 3 && (more.isFetching || slow !== q.trim());
  const nothing = term.length >= 2 && !searching && !looking && remote.isSuccess && flat.length === 0;
  let i = -1;

  useLayer(true);
  return createPortal(
    <div className="cx-dialog-scrim gs-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="gs cx-floating" role="dialog" aria-modal="true" aria-label="Search" onMouseDown={(e) => e.stopPropagation()}>
        <label className="gs__field">
          <Icon name="search" size={16} />
          <input
            className="gs__input"
            autoFocus
            value={q}
            placeholder="Search everything"
            aria-label="Search everything"
            role="combobox"
            aria-expanded
            aria-controls="gs-results"
            aria-activedescendant={flat[active] ? `gs-${active}` : undefined}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") (e.preventDefault(), setActive((a) => Math.min(flat.length - 1, a + 1)));
              else if (e.key === "ArrowUp") (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
              else if (e.key === "Enter") {
                e.preventDefault();
                if (searching) setPendingEnter(true);
                else open(flat[active]);
              }
              else if (e.key === "Escape") (e.preventDefault(), onClose());
            }}
          />
          {searching && <span className="gs__spin" aria-label="Searching" />}
          <kbd className="cx-kbd gs__esc">Esc</kbd>
          <button type="button" className="gs__cancel" onClick={onClose}>
            Cancel
          </button>
        </label>
        <div className={`gs__results${searching ? " is-stale" : ""}`} id="gs-results" role="listbox" ref={listRef}>
          {groups.map((g) => (
            <section key={g.id} className="gs__group" aria-label={g.label}>
              <p className="cx-label gs__label">{g.label}</p>
              {g.rows.map((r) => {
                i++;
                const n = i;
                return (
                  <button
                    key={r.key}
                    id={`gs-${n}`}
                    data-i={n}
                    type="button"
                    role="option"
                    aria-selected={n === active}
                    className={`gs__row${n === active ? " is-active" : ""}`}
                    onMouseMove={() => n !== active && setActive(n)}
                    onClick={() => open(r)}
                  >
                    <span className="gs__ico" aria-hidden>
                      <Icon name={r.icon} size={14} />
                    </span>
                    <span className="gs__title">
                      <Marked text={r.title} q={q.trim()} />
                    </span>
                    {r.snippet && (
                      <span className="gs__snippet">
                        <Marked text={r.snippet} q={q.trim()} />
                      </span>
                    )}
                    {n === active && (
                      <kbd className="cx-kbd gs__enter" aria-hidden>
                        ↵
                      </kbd>
                    )}
                  </button>
                );
              })}
            </section>
          ))}
          {looking && !searching && <p className="gs__empty">Looking in catalogues…</p>}
          {nothing && <p className="gs__empty">Nothing matches "{term}".</p>}
          {remote.isError && <p className="gs__empty">Search failed. Check the connection and try again.</p>}
          {q.trim().length === 1 && <p className="gs__empty">Keep typing to search inside apps.</p>}
        </div>
        <footer className="gs__foot">
          <span>
            <kbd className="cx-kbd">↑</kbd>
            <kbd className="cx-kbd">↓</kbd> move
          </span>
          <span>
            <kbd className="cx-kbd">Enter</kbd> open
          </span>
          <span className="gs__foot-end">
            <kbd className="cx-kbd">Ctrl</kbd>
            <kbd className="cx-kbd">K</kbd> close
          </span>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
