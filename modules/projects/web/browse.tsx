import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { PageFrame, useDialog, useRouter } from "@cortex/core";
import { Button, EmptyState, Icon, Input, Menu, MenuItem, MenuSeparator, MenuTitle, Segmented } from "@cortex/ui";
import { STAGES, stageLabel, type Category, type Project, type Stage } from "../shared/types";
import { applyFilters, BASE, byPosition, positionBetween, shortDate, SORTS, useFilters, useProjectActions, useProjects, VIEWS, type Filters, type View } from "./data";
import { CategoryModal, CategoryTag, colourVar, DueChip, HeroPicture, NewProjectModal, StageTrack } from "./parts";

/* The projects page: one set of filters, four ways to look at the result. */

export function ProjectsPage() {
  const s = useProjects();
  const [f, setF] = useFilters();
  const [creating, setCreating] = useState(false);
  const [editingCat, setEditingCat] = useState(false);
  const act = useProjectActions();
  const dialog = useDialog();
  const { navigate } = useRouter();
  const shown = useMemo(() => applyFilters(s.projects, f), [s.projects, f]);
  const category = f.cat && f.cat !== "none" ? s.catById.get(f.cat) : undefined;
  const title = category?.name ?? (f.cat === "none" ? "No category" : f.stage ? stageLabel(f.stage) : f.tag ? `#${f.tag}` : "Projects");
  const filtered = !!(f.stage || f.cat || f.tag || f.q || f.overdue);
  const crumbs = title === "Projects" ? ["Projects"] : [{ label: "Projects", to: BASE }, title];

  const removeCategory = async (c: Category) => {
    const n = s.projects.filter((p) => p.categoryId === c.id).length;
    const ok = await dialog.confirm(`Delete the category ${c.name}?${n ? ` Its ${n} project${n === 1 ? " stays" : "s stay"}, with no category.` : ""}`, { confirmLabel: "Delete", danger: true });
    if (!ok) return;
    await act.removeCategory(c.id);
    navigate(BASE);
  };

  return (
    <PageFrame
      crumbs={crumbs}
      title={title}
      actions={
        <>
          {category && <CategoryActions onEdit={() => setEditingCat(true)} onDelete={() => void removeCategory(category)} />}
          <Button variant="primary" size="sm" icon="plus" onClick={() => setCreating(true)}>
            New project
          </Button>
        </>
      }
    >
      <div className="pj-page">
        <Toolbar f={f} set={setF} tags={s.tags} categories={s.categories} />
        {!s.loaded ? (
          <div className="pj-grid">{[0, 1, 2, 3].map((i) => <div key={i} className="pj-card pj-card--skeleton" />)}</div>
        ) : s.projects.length === 0 ? (
          <EmptyState icon="package" title="No projects yet" actions={<Button variant="primary" icon="plus" onClick={() => setCreating(true)}>New project</Button>}>
            Start one for anything you're making: a shed, an app, a set of prints. Each project keeps its to-do list, shopping list, notes and board together.
          </EmptyState>
        ) : f.view === "board" ? (
          <BoardView projects={shown} />
        ) : shown.length === 0 ? (
          <EmptyState icon="search" title="Nothing matches" compact actions={filtered ? <Button onClick={() => setF({ stage: null, cat: null, tag: null, q: "", overdue: false })}>Clear filters</Button> : undefined}>
            No projects match these filters.
          </EmptyState>
        ) : f.view === "list" ? (
          <ListView projects={shown} />
        ) : f.view === "categories" ? (
          <CategoriesView projects={shown} />
        ) : (
          <div className="pj-grid">
            {shown.map((p) => (
              <ProjectCard key={p.id} project={p} />
            ))}
          </div>
        )}
      </div>
      <NewProjectModal open={creating} onClose={() => setCreating(false)} stage={f.stage ?? "idea"} categoryId={category?.id ?? null} />
      {category && <CategoryModal open={editingCat} category={category} onClose={() => setEditingCat(false)} />}
    </PageFrame>
  );
}

function CategoryActions({ onEdit, onDelete }: { onEdit: () => void; onDelete: () => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <Button size="sm" variant="ghost" icon="more" aria-label="Category options" onClick={(e) => setAnchor(e.currentTarget)} />
      <Menu open={!!anchor} anchor={anchor} onClose={() => setAnchor(null)} placement="bottom-end" aria-label="Category">
        <MenuItem icon="pencil" onClick={() => (setAnchor(null), onEdit())}>
          Rename or recolour
        </MenuItem>
        <MenuItem icon="trash" danger onClick={() => (setAnchor(null), onDelete())}>
          Delete category
        </MenuItem>
      </Menu>
    </>
  );
}

/* ---------------------------------------------------------------- toolbar */

function Toolbar({ f, set, tags, categories }: { f: Filters; set: (p: Partial<Filters>) => void; tags: [string, number][]; categories: Category[] }) {
  const [q, setQ] = useState(f.q);
  useEffect(() => setQ(f.q), [f.q]);
  // The address follows typing a moment later, not on every key.
  useEffect(() => {
    if (q === f.q) return;
    const t = setTimeout(() => set({ q }), 250);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const [filterAnchor, setFilterAnchor] = useState<HTMLElement | null>(null);
  const [sortAnchor, setSortAnchor] = useState<HTMLElement | null>(null);
  const cat = f.cat === "none" ? "No category" : f.cat ? categories.find((c) => c.id === f.cat)?.name : null;
  const chips = [
    f.stage && { key: "stage", label: stageLabel(f.stage), clear: { stage: null } },
    cat && { key: "cat", label: cat, clear: { cat: null } },
    f.tag && { key: "tag", label: `#${f.tag}`, clear: { tag: null } },
    f.overdue && { key: "overdue", label: "Overdue", clear: { overdue: false } },
  ].filter(Boolean) as { key: string; label: string; clear: Partial<Filters> }[];
  return (
    <div className="pj-toolbar">
      <Segmented size="sm" aria-label="View" value={f.view} onChange={(v) => set({ view: v as View })} options={VIEWS.map((v) => ({ value: v.value, label: v.label }))} />
      <Input className="pj-toolbar__search" icon="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects" aria-label="Search projects" />
      <div className="pj-toolbar__end">
        {chips.map((c) => (
          <button key={c.key} type="button" className="pj-chip pj-chip--on" onClick={() => set(c.clear)} aria-label={`Remove filter ${c.label}`}>
            {c.label}
            <Icon name="x" size={10} />
          </button>
        ))}
        <Button size="sm" variant="ghost" icon="sliders" onClick={(e) => setFilterAnchor(e.currentTarget)}>
          Filter
        </Button>
        {f.view !== "board" && (
          <Button size="sm" variant="ghost" iconRight="chevron-down" onClick={(e) => setSortAnchor(e.currentTarget)}>
            {SORTS.find((s) => s.value === f.sort)?.label}
          </Button>
        )}
      </div>
      <Menu open={!!filterAnchor} anchor={filterAnchor} onClose={() => setFilterAnchor(null)} placement="bottom-end" aria-label="Filter">
        <MenuTitle>Stage</MenuTitle>
        {STAGES.map((s) => (
          <MenuItem key={s.id} checked={f.stage === s.id} onClick={() => set({ stage: f.stage === s.id ? null : s.id })}>
            {s.label}
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuTitle>Category</MenuTitle>
        {categories.map((c) => (
          <MenuItem key={c.id} checked={f.cat === c.id} onClick={() => set({ cat: f.cat === c.id ? null : c.id })}>
            <CategoryTag category={c} />
          </MenuItem>
        ))}
        <MenuItem checked={f.cat === "none"} onClick={() => set({ cat: f.cat === "none" ? null : "none" })}>
          No category
        </MenuItem>
        {tags.length > 0 && (
          <>
            <MenuSeparator />
            <MenuTitle>Tag</MenuTitle>
            {tags.slice(0, 12).map(([t, n]) => (
              <MenuItem key={t} checked={f.tag === t} hint={n} onClick={() => set({ tag: f.tag === t ? null : t })}>
                {t}
              </MenuItem>
            ))}
          </>
        )}
        <MenuSeparator />
        <MenuItem checked={f.overdue} onClick={() => set({ overdue: !f.overdue })}>
          Overdue only
        </MenuItem>
      </Menu>
      <Menu open={!!sortAnchor} anchor={sortAnchor} onClose={() => setSortAnchor(null)} placement="bottom-end" aria-label="Sort">
        {SORTS.map((s) => (
          <MenuItem key={s.value} checked={f.sort === s.value} onClick={() => (set({ sort: s.value }), setSortAnchor(null))}>
            {s.label}
          </MenuItem>
        ))}
      </Menu>
    </div>
  );
}

/* ---------------------------------------------------------------- cards */

export function ProjectCard({ project: p, small }: { project: Project; small?: boolean }) {
  const { navigate } = useRouter();
  const { catById } = useProjects();
  const cat = p.categoryId ? catById.get(p.categoryId) : undefined;
  return (
    <a
      href={`${BASE}/p/${p.id}`}
      className={`pj-card${small ? " pj-card--small" : ""}`}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(`${BASE}/p/${p.id}`);
      }}
    >
      <HeroPicture project={p} category={cat} className="pj-card__hero" />
      <span className="pj-card__body">
        <span className="pj-card__name">{p.name}</span>
        <StageTrack stage={p.stage} compact />
        <span className="pj-card__meta">
          <CategoryTag category={cat} />
          <DueChip project={p} />
        </span>
        {!small && p.tags.length > 0 && (
          <span className="pj-card__tags">
            {p.tags.slice(0, 4).map((t) => (
              <span key={t} className="pj-tag pj-tag--quiet">
                {t}
              </span>
            ))}
          </span>
        )}
      </span>
    </a>
  );
}

/* ---------------------------------------------------------------- list */

function ListView({ projects }: { projects: Project[] }) {
  const { navigate } = useRouter();
  const { catById } = useProjects();
  return (
    <div className="pj-table-wrap">
      <table className="pj-table">
        <thead>
          <tr>
            <th className="cx-label">Project</th>
            <th className="cx-label">Stage</th>
            <th className="cx-label pj-hide-narrow">Category</th>
            <th className="cx-label">Deadline</th>
            <th className="cx-label pj-hide-narrow">Tags</th>
          </tr>
        </thead>
        <tbody>
          {projects.map((p) => (
            <tr key={p.id} onClick={() => navigate(`${BASE}/p/${p.id}`)}>
              <td>
                <button type="button" className="pj-table__name" onClick={(e) => (e.stopPropagation(), navigate(`${BASE}/p/${p.id}`))}>
                  <HeroPicture project={p} category={p.categoryId ? catById.get(p.categoryId) : undefined} className="pj-table__thumb" />
                  {p.name}
                </button>
              </td>
              <td>
                <StageTrack stage={p.stage} compact />
              </td>
              <td className="pj-hide-narrow">
                <CategoryTag category={p.categoryId ? catById.get(p.categoryId) : undefined} />
              </td>
              <td>{p.deadline ? <DueChip project={p} /> : <span className="pj-muted">None</span>}</td>
              <td className="pj-hide-narrow pj-table__tags">{p.tags.join(", ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------------------------------------------------------- categories */

function CategoriesView({ projects }: { projects: Project[] }) {
  const { categories } = useProjects();
  const groups = [...categories.map((c) => ({ key: c.id, cat: c as Category | undefined, items: projects.filter((p) => p.categoryId === c.id) })), { key: "none", cat: undefined, items: projects.filter((p) => !p.categoryId || !categories.some((c) => c.id === p.categoryId)) }].filter((g) => g.items.length);
  return (
    <div className="pj-groups">
      {groups.map((g) => (
        <section key={g.key} className="pj-group">
          <h2 className="pj-group__head">
            <span className="pj-cat__dot" style={{ background: colourVar(g.cat?.colour) }} />
            {g.cat?.name ?? "No category"}
            <span className="pj-group__count">{g.items.length}</span>
          </h2>
          <div className="pj-grid pj-grid--small">
            {g.items.map((p) => (
              <ProjectCard key={p.id} project={p} small />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- board */

interface Drag {
  id: string;
  /** Pointer offset inside the card. */
  dx: number;
  dy: number;
  x: number;
  y: number;
  w: number;
  over: { stage: Stage; index: number } | null;
}

/**
 * Columns by stage. Drag a card (pointer: mouse, pen or touch after a short
 * hold) to another column or place; its menu moves it by keyboard.
 */
function BoardView({ projects }: { projects: Project[] }) {
  const act = useProjectActions();
  const { navigate } = useRouter();
  const cols = useMemo(() => Object.fromEntries(STAGES.map((s) => [s.id, projects.filter((p) => p.stage === s.id).sort(byPosition)])) as Record<Stage, Project[]>, [projects]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const setD = (d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  };
  const colRefs = useRef<Partial<Record<Stage, HTMLDivElement | null>>>({});

  const moveTo = (p: Project, stage: Stage, index: number) => {
    const list = cols[stage].filter((x) => x.id !== p.id);
    const position = positionBetween(list[index - 1], list[index]);
    if (p.stage === stage && Math.abs(p.position - position) < 1e-9) return;
    void act.update(p.id, stage === p.stage ? { position } : { stage, position });
  };

  /** The column and slot under the pointer. */
  const hit = (x: number, y: number, id: string): Drag["over"] => {
    for (const s of STAGES) {
      const el = colRefs.current[s.id];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (x < r.left || x > r.right) continue;
      const cards = [...el.querySelectorAll<HTMLElement>("[data-card]")].filter((c) => c.dataset.card !== id);
      let index = cards.length;
      for (let i = 0; i < cards.length; i++) {
        const cr = cards[i].getBoundingClientRect();
        if (y < cr.top + cr.height / 2) {
          index = i;
          break;
        }
      }
      return { stage: s.id, index };
    }
    return null;
  };

  // The dragged card leaves its column while it moves, so the gesture is
  // followed on the window rather than on the card.
  const onDown = (e: ReactPointerEvent<HTMLElement>, p: Project) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const st = { x: e.clientX, y: e.clientY, pointer: e.pointerId, touch: e.pointerType === "touch", at: Date.now() };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== st.pointer) return;
      const d = dragRef.current;
      if (!d) {
        if (Math.hypot(ev.clientX - st.x, ev.clientY - st.y) <= 5) return;
        // On touch, a quick swipe scrolls; a hold first, then a move, drags.
        if (st.touch && Date.now() - st.at < 250) return stop();
        setD({ id: p.id, dx: st.x - rect.left, dy: st.y - rect.top, x: ev.clientX, y: ev.clientY, w: rect.width, over: hit(ev.clientX, ev.clientY, p.id) });
        return;
      }
      ev.preventDefault();
      setD({ ...d, x: ev.clientX, y: ev.clientY, over: hit(ev.clientX, ev.clientY, p.id) });
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== st.pointer) return;
      stop();
      const d = dragRef.current;
      if (d) {
        if (d.over && ev.type === "pointerup") moveTo(p, d.over.stage, d.over.index);
        setD(null);
      } else if (ev.type === "pointerup") navigate(`${BASE}/p/${p.id}`);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  };

  const dragged = drag ? projects.find((p) => p.id === drag.id) : undefined;
  return (
    <div className={`pj-board${drag ? " is-dragging" : ""}`}>
      {STAGES.map((s) => {
        const list = cols[s.id];
        const over = drag?.over?.stage === s.id ? drag.over.index : -1;
        const visible = drag ? list.filter((p) => p.id !== drag.id) : list;
        return (
          <section key={s.id} className={`pj-col${over >= 0 ? " is-over" : ""}`} data-stage={s.id} aria-label={s.label}>
            <header className="pj-col__head">
              <span className="pj-col__name">{s.label}</span>
              <span className="pj-col__count">{list.length}</span>
            </header>
            <div className="pj-col__cards" ref={(el) => void (colRefs.current[s.id] = el)}>
              {visible.map((p, i) => (
                <BoardCardSlot key={p.id} gap={over === i} project={p} onDown={onDown} onMoveTo={(stage) => moveTo(p, stage, 0)} />
              ))}
              {over === visible.length && <div className="pj-col__gap" />}
              {list.length === 0 && over < 0 && <p className="pj-col__empty">Nothing here</p>}
            </div>
          </section>
        );
      })}
      {drag &&
        dragged &&
        createPortal(
          <div className="pj-ghost" style={{ width: drag.w, transform: `translate(${drag.x - drag.dx}px, ${drag.y - drag.dy}px)` }}>
            <BoardCard project={dragged} />
          </div>,
          document.body,
        )}
    </div>
  );
}

function BoardCardSlot({
  project: p,
  gap,
  onDown,
  onMoveTo,
}: {
  project: Project;
  gap: boolean;
  onDown: (e: ReactPointerEvent<HTMLElement>, p: Project) => void;
  onMoveTo: (s: Stage) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const { navigate } = useRouter();
  return (
    <>
      {gap && <div className="pj-col__gap" />}
      <div
        data-card={p.id}
        className="pj-bcard-wrap"
        onPointerDown={(e) => onDown(e, p)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.target === e.currentTarget) navigate(`${BASE}/p/${p.id}`);
        }}
        tabIndex={0}
        role="link"
        aria-label={`${p.name}, ${stageLabel(p.stage)}`}
      >
        <BoardCard project={p} />
        <button type="button" className="pj-bcard__more" aria-label={`Move ${p.name}`} onClick={(e) => setAnchor(e.currentTarget)}>
          <Icon name="more" size={14} />
        </button>
      </div>
      <Menu open={!!anchor} anchor={anchor} onClose={() => setAnchor(null)} placement="bottom-end" aria-label="Move to">
        <MenuTitle>Move to</MenuTitle>
        {STAGES.map((s) => (
          <MenuItem key={s.id} checked={s.id === p.stage} onClick={() => (setAnchor(null), s.id !== p.stage && onMoveTo(s.id))}>
            {s.label}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

function BoardCard({ project: p }: { project: Project }) {
  const { catById } = useProjects();
  const cat = p.categoryId ? catById.get(p.categoryId) : undefined;
  return (
    <div className="pj-bcard" style={{ ["--pj-cat" as string]: colourVar(cat?.colour) }}>
      {p.hero && <HeroPicture project={p} category={cat} className="pj-bcard__hero" />}
      <span className="pj-bcard__name">{p.name}</span>
      <span className="pj-bcard__meta">
        <CategoryTag category={cat} />
        <DueChip project={p} />
        {!p.deadline && !cat && <span className="pj-muted">Made {shortDate(p.createdAt.slice(0, 10))}</span>}
      </span>
    </div>
  );
}
