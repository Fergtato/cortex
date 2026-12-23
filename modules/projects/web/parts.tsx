import { useEffect, useRef, useState } from "react";
import { StoredImg, useRouter } from "@cortex/core";
import { Button, Icon, Input, Menu, MenuItem, MenuSeparator, Modal, Segmented } from "@cortex/ui";
import { COLOURS, STAGES, type Category, type Colour, type Project, type Stage } from "../shared/types";
import { BASE, dueText, useProjectActions, useProjects } from "./data";

/* Small pieces shared by the views and the project page. */

/**
 * Where a project stands: four segments, filled up to its stage. With
 * `onChange` each segment is a button (the project page header).
 */
export function StageTrack({ stage, onChange, compact }: { stage: Stage; onChange?: (s: Stage) => void; compact?: boolean }) {
  const at = STAGES.findIndex((s) => s.id === stage);
  const label = STAGES[at]?.label ?? stage;
  if (!onChange)
    return (
      <span className={`pj-track${compact ? " pj-track--compact" : ""}`} data-stage={stage} title={`Stage: ${label}`}>
        <span className="pj-track__bars" aria-hidden>
          {STAGES.map((s, i) => (
            <span key={s.id} className={`pj-track__bar${i <= at ? " is-on" : ""}`} />
          ))}
        </span>
        <span className="pj-track__label">{label}</span>
      </span>
    );
  return (
    <div className="pj-track pj-track--edit" role="radiogroup" aria-label="Stage" data-stage={stage}>
      {STAGES.map((s, i) => (
        <button key={s.id} type="button" role="radio" aria-checked={s.id === stage} className={`pj-track__step${i <= at ? " is-on" : ""}${s.id === stage ? " is-current" : ""}`} onClick={() => onChange(s.id)}>
          <span className="pj-track__bar" aria-hidden />
          <span className="pj-track__name">{s.label}</span>
        </button>
      ))}
    </div>
  );
}

export const colourVar = (c: string | undefined) => (c ? `var(--sel-${c})` : "var(--ink-300)");

export function CategoryTag({ category }: { category: Category | undefined }) {
  if (!category) return null;
  return (
    <span className="pj-cat">
      <span className="pj-cat__dot" style={{ background: colourVar(category.colour) }} />
      {category.name}
    </span>
  );
}

export function DueChip({ project }: { project: Project }) {
  const due = dueText(project);
  if (!due) return null;
  return (
    <span className={`pj-due pj-due--${due.tone}`}>
      <Icon name="clock" size={12} />
      {due.text}
    </span>
  );
}

/** The hero picture, or a quiet placeholder in the category's colour. */
export function HeroPicture({ project, category, className }: { project: Project; category?: Category; className?: string }) {
  return (
    <span className={`pj-hero ${className ?? ""}`} style={{ ["--pj-cat" as string]: colourVar(category?.colour) }}>
      {project.hero ? <StoredImg src={project.hero} alt="" loading="lazy" /> : <span className="pj-hero__blank" aria-hidden><Icon name="package" size={22} /></span>}
    </span>
  );
}

export function TagInput({ value, onChange, suggestions = [], placeholder = "Add a tag" }: { value: string[]; onChange: (v: string[]) => void; suggestions?: string[]; placeholder?: string }) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const t = raw.trim().toLowerCase().replace(/^#/, "").slice(0, 40);
    if (t && !value.includes(t) && value.length < 40) onChange([...value, t]);
    setText("");
  };
  const matches = text.trim() ? suggestions.filter((s) => !value.includes(s) && s.includes(text.trim().toLowerCase())).slice(0, 6) : [];
  return (
    <div className="pj-tags">
      <div className="pj-tags__box cx-input">
        {value.map((t) => (
          <span key={t} className="pj-tag">
            {t}
            <button type="button" aria-label={`Remove ${t}`} onClick={() => onChange(value.filter((x) => x !== t))}>
              <Icon name="x" size={10} />
            </button>
          </span>
        ))}
        <input
          value={text}
          placeholder={value.length ? "" : placeholder}
          aria-label="Add a tag"
          onChange={(e) => (e.target.value.endsWith(",") ? add(e.target.value.slice(0, -1)) : setText(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(text);
            } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => text.trim() && add(text)}
        />
      </div>
      {matches.length > 0 && (
        <div className="pj-tags__suggest">
          {matches.map((s) => (
            <button key={s} type="button" className="pj-chip" onMouseDown={(e) => e.preventDefault()} onClick={() => add(s)}>
              {s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Pick a category, make a new one, or none. */
export function CategoryMenu({ anchor, value, onPick, onClose }: { anchor: HTMLElement | null; value: string | null; onPick: (id: string | null) => void; onClose: () => void }) {
  const { categories } = useProjects();
  const [making, setMaking] = useState(false);
  return (
    <>
      <Menu open={!!anchor && !making} anchor={anchor} onClose={onClose} placement="bottom-start" aria-label="Category">
        {categories.map((c) => (
          <MenuItem key={c.id} checked={c.id === value} onClick={() => (onPick(c.id), onClose())}>
            <span className="pj-cat">
              <span className="pj-cat__dot" style={{ background: colourVar(c.colour) }} />
              {c.name}
            </span>
          </MenuItem>
        ))}
        {categories.length > 0 && <MenuSeparator />}
        <MenuItem checked={value === null} onClick={() => (onPick(null), onClose())}>
          No category
        </MenuItem>
        <MenuItem icon="plus" onClick={() => setMaking(true)}>
          New category
        </MenuItem>
      </Menu>
      <CategoryModal
        open={making}
        onClose={() => (setMaking(false), onClose())}
        onSaved={(c) => {
          onPick(c.id);
          setMaking(false);
          onClose();
        }}
      />
    </>
  );
}

/** Make or edit a category: a name and one of the label colours. */
export function CategoryModal({ open, category, onClose, onSaved }: { open: boolean; category?: Category; onClose: () => void; onSaved?: (c: Category) => void }) {
  const act = useProjectActions();
  const { categories } = useProjects();
  const [name, setName] = useState("");
  const [colour, setColour] = useState<Colour>("blue");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setName(category?.name ?? "");
    setColour(category?.colour ?? COLOURS[(categories.length + 5) % COLOURS.length]);
    setError("");
  }, [open, category, categories.length]);
  const save = async () => {
    if (!name.trim()) return setError("Give the category a name.");
    try {
      if (category) {
        await act.updateCategory(category.id, { name: name.trim(), colour });
        onSaved?.({ ...category, name: name.trim(), colour });
      } else onSaved?.(await act.createCategory({ name: name.trim(), colour }));
      onClose();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The category didn't save.");
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title={category ? "Edit category" : "New category"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()}>
            {category ? "Save" : "Add category"}
          </Button>
        </>
      }
    >
      <form
        className="pj-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Input label="Name" value={name} autoFocus maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Home, Software, Art" invalid={!!error} hint={error || undefined} />
        <div className="pj-field">
          <span className="cx-label">Colour</span>
          <div className="pj-swatches" role="radiogroup" aria-label="Colour">
            {COLOURS.map((c) => (
              <button key={c} type="button" role="radio" aria-checked={c === colour} aria-label={c} className={`pj-swatch${c === colour ? " is-on" : ""}`} style={{ background: colourVar(c) }} onClick={() => setColour(c)} />
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}

/** New project: a name, a stage and a category, then its page opens. */
export function NewProjectModal({ open, onClose, stage = "idea", categoryId = null }: { open: boolean; onClose: () => void; stage?: Stage; categoryId?: string | null }) {
  const act = useProjectActions();
  const { catById } = useProjects();
  const { navigate } = useRouter();
  const [name, setName] = useState("");
  const [st, setSt] = useState<Stage>(stage);
  const [cat, setCat] = useState<string | null>(categoryId);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const catBtn = useRef<HTMLButtonElement>(null);
  const [catOpen, setCatOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName("");
    setSt(stage);
    setCat(categoryId);
    setError("");
  }, [open, stage, categoryId]);
  const save = async () => {
    if (!name.trim()) return setError("Give the project a name.");
    setBusy(true);
    try {
      const p = await act.create({ name: name.trim(), stage: st, categoryId: cat });
      onClose();
      navigate(`${BASE}/p/${p.id}`);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The project didn't save.");
    } finally {
      setBusy(false);
    }
  };
  const category = cat ? catById.get(cat) : undefined;
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="sm"
      title="New project"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void save()}>
            Create project
          </Button>
        </>
      }
    >
      <form
        className="pj-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Input label="Name" value={name} autoFocus maxLength={200} onChange={(e) => setName(e.target.value)} placeholder="Garden shed, portfolio site" invalid={!!error} hint={error || undefined} />
        <div className="pj-field">
          <span className="cx-label">Stage</span>
          <Segmented size="sm" aria-label="Stage" value={st} onChange={(v) => setSt(v as Stage)} options={STAGES.map((s) => ({ value: s.id, label: s.label }))} />
        </div>
        <div className="pj-field">
          <span className="cx-label">Category</span>
          <button ref={catBtn} type="button" className="pj-select cx-input" onClick={() => setCatOpen(true)}>
            {category ? <CategoryTag category={category} /> : <span className="pj-muted">No category</span>}
            <Icon name="chevron-down" size={14} />
          </button>
          <CategoryMenu anchor={catOpen ? catBtn.current : null} value={cat} onPick={setCat} onClose={() => setCatOpen(false)} />
        </div>
      </form>
    </Modal>
  );
}
