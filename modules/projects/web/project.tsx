import { useEffect, useRef, useState } from "react";
import { downloadFile, fileName, useHideFromAi, PageFrame, pickImage, storeImageFile, StoredImg, useAction, useDialog, useEmbed, useRouter, useShared, type SimpleListSummary } from "@cortex/core";
import { Button, DateField, EmptyState, Icon, Menu, MenuItem, MenuSeparator } from "hexium";
import { stageLabel, type Project } from "../shared/types";
import { BASE, longDate, useProjectActions, useProjects, type ProjectPatch } from "./data";
import { CategoryMenu, CategoryTag, colourVar, StageTrack, TagInput } from "./parts";
import { References } from "./refs";
import { useStartList } from "./startList";

/*
 * A project: hero, name, stage, category, deadline and tags up top, then
 * three tabs. Lists, pages and the board belong to Lists, Notes and Canvas;
 * this page makes and links them through their actions and shows them
 * through their embeds and shares, so it never imports those apps.
 */

type Tab = "overview" | "refs" | "work";

interface PageSummary {
  id: string;
  title: string;
  icon: string;
  topLevel: boolean;
}

interface BoardSummary {
  id: string;
  title: string;
}

export function ProjectPage({ id }: { id: string }) {
  const s = useProjects();
  const p = s.byId.get(id);
  const act = useProjectActions();
  const dialog = useDialog();
  const { navigate } = useRouter();
  const [tab, setTab] = useState<Tab>("overview");
  const removeList = useAction<{ id: string }, void>("lists.remove");
  const removePage = useAction<{ id: string }, void>("notes.removePage");
  const removeBoard = useAction<{ id: string }, void>("canvas.remove");
  const priv = useHideFromAi("projects", p?.id ?? null);
  const listMd = useAction<{ id: string; level?: number }, string>("lists.markdown");
  const pageMd = useAction<{ id: string; level?: number }, string>("notes.markdown");
  const [menu, setMenu] = useState<HTMLElement | null>(null);

  if (!s.loaded) return <PageFrame crumbs={[{ label: "Projects", to: BASE }, "Project"]} />;
  if (!p)
    return (
      <PageFrame crumbs={[{ label: "Projects", to: BASE }, "Not found"]}>
        <EmptyState icon="package" title="This project isn't here" actions={<Button onClick={() => navigate(BASE)}>All projects</Button>}>
          It may have been deleted. Deleted projects stay in Settings → Trash for 30 days.
        </EmptyState>
      </PageFrame>
    );

  const save = (patch: ProjectPatch) => act.update(p.id, patch).catch((e) => dialog.confirm(e instanceof Error && e.message ? e.message : "That change didn't save.", { confirmLabel: "OK" }));
  const linked = p.listIds.length + p.pageIds.length + (p.boardId ? 1 : 0);

  const exportProject = async () => {
    const facts = [`Stage: ${stageLabel(p.stage)}`, p.deadline && `Deadline: ${p.deadline}`, p.tags.length && `Tags: ${p.tags.join(", ")}`].filter(Boolean);
    try {
      const parts = [
        `# ${p.name}`,
        facts.join("\n"),
        p.description.trim(),
        p.refs.length ? `## References\n\n${p.refs.map((r) => `- ${r.title || r.url}${r.title && r.url ? `: ${r.url}` : ""}`).join("\n")}` : "",
        ...(await Promise.all(p.listIds.map((id) => listMd?.({ id, level: 2 }) ?? ""))),
        ...(await Promise.all(p.pageIds.map((id) => pageMd?.({ id, level: 2 }) ?? ""))),
      ];
      downloadFile(fileName(p.name, "md"), `${parts.map((x) => x.trim()).filter(Boolean).join("\n\n")}\n`, "text/markdown");
    } catch {
      await dialog.confirm("The project couldn't be exported. Try again.", { confirmLabel: "OK" });
    }
  };

  const remove = async () => {
    let also = false;
    if (linked) {
      const choice = await dialog.choose(`Delete ${p.name}?`, [
        { label: "Delete the project, keep its lists, pages and board", value: "keep" },
        { label: "Also move its lists, pages and board to Trash", value: "all" },
      ]);
      if (!choice) return;
      also = choice === "all";
    } else if (!(await dialog.confirm(`Delete ${p.name}?`, { confirmLabel: "Delete", danger: true }))) return;
    if (also) {
      for (const lid of p.listIds) await removeList?.({ id: lid }).catch(() => {});
      for (const pid of p.pageIds) await removePage?.({ id: pid }).catch(() => {});
      if (p.boardId) await removeBoard?.({ id: p.boardId }).catch(() => {});
    }
    await act.remove(p.id);
    navigate(BASE);
  };

  return (
    <PageFrame
      crumbs={[{ label: "Projects", to: BASE }, p.name]}
      actions={
        <>
          <Button size="sm" variant="ghost" icon="more" aria-label="Project options" onClick={(e) => setMenu(e.currentTarget)} />
          <Menu open={!!menu} anchor={menu} onClose={() => setMenu(null)} placement="bottom-end" aria-label="Project">
            <MenuItem icon="kanban" onClick={() => (setMenu(null), navigate(`${BASE}?view=board`))}>
              Show on the board
            </MenuItem>
            <MenuItem icon="download" onClick={() => (setMenu(null), void exportProject())}>
              Export as Markdown
            </MenuItem>
            {priv.ready && (
              <MenuItem icon={priv.hidden ? "eye" : "eye-off"} onClick={() => (setMenu(null), void priv.toggle())}>
                {priv.hidden ? "Show to AI" : "Hide from AI, with its lists and pages"}
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem icon="trash" danger onClick={() => (setMenu(null), void remove())}>
              Delete project
            </MenuItem>
          </Menu>
        </>
      }
    >
      <div className="pj-page pj-project">
        <Hero project={p} onChange={(hero) => save({ hero })} />
        <Header project={p} save={save} />
        <div className="pj-tabs" role="tablist" aria-label="Project sections">
          {(
            [
              ["overview", "Overview", null],
              ["refs", "References", p.refs.length || null],
              ["work", "Notes and board", p.pageIds.length + (p.boardId ? 1 : 0) || null],
            ] as const
          ).map(([k, label, n]) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} className="pj-tab" onClick={() => setTab(k)}>
              {label}
              {n !== null && <span className="pj-tab__count">{n}</span>}
            </button>
          ))}
        </div>
        {tab === "overview" ? <Overview project={p} save={save} /> : tab === "refs" ? <References project={p} save={save} /> : <Work project={p} save={save} />}
      </div>
    </PageFrame>
  );
}

/* ---------------------------------------------------------------- hero */

function Hero({ project: p, onChange }: { project: Project; onChange: (hero: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const take = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("That isn't a picture.");
    setBusy(true);
    setError("");
    try {
      onChange(await storeImageFile(file, { maxDim: 2400 }));
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The picture didn't upload.");
    } finally {
      setBusy(false);
    }
  };
  const choose = async () => {
    const ref = await pickImage({ maxDim: 2400 });
    if (ref) onChange(ref);
  };
  if (!p.hero)
    return (
      <div className="pj-hero-add">
        <Button size="sm" variant="ghost" icon="image" disabled={busy} onClick={() => void choose()}>
          {busy ? "Uploading…" : "Add a cover picture"}
        </Button>
        {error && <span className="pj-error">{error}</span>}
      </div>
    );
  return (
    <div
      className="pj-banner"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        void take(e.dataTransfer.files?.[0]);
      }}
    >
      <StoredImg src={p.hero} alt="" />
      <div className="pj-banner__tools">
        <Button size="sm" variant="secondary" icon="image" disabled={busy} onClick={() => void choose()}>
          {busy ? "Uploading…" : "Change"}
        </Button>
        <Button size="sm" variant="secondary" icon="x" aria-label="Remove the cover picture" onClick={() => onChange("")} />
      </div>
      {error && <span className="pj-error pj-banner__error">{error}</span>}
    </div>
  );
}

/* ---------------------------------------------------------------- header */

function Header({ project: p, save }: { project: Project; save: (patch: ProjectPatch) => unknown }) {
  const { catById, tags } = useProjects();
  const [name, setName] = useState(p.name);
  useEffect(() => setName(p.name), [p.name]);
  const catBtn = useRef<HTMLButtonElement>(null);
  const [catOpen, setCatOpen] = useState(false);
  const cat = p.categoryId ? catById.get(p.categoryId) : undefined;
  const commitName = () => {
    const n = name.trim();
    if (!n) setName(p.name);
    else if (n !== p.name) void save({ name: n });
  };
  return (
    <header className="pj-head" style={{ ["--pj-cat" as string]: colourVar(cat?.colour) }}>
      <input
        className="pj-head__name"
        value={name}
        maxLength={200}
        aria-label="Project name"
        onChange={(e) => setName(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.currentTarget as HTMLInputElement).blur();
          if (e.key === "Escape") (setName(p.name), (e.currentTarget as HTMLInputElement).blur());
        }}
      />
      <StageTrack stage={p.stage} onChange={(stage) => stage !== p.stage && void save({ stage })} />
      <dl className="pj-facts">
        <div className="pj-fact">
          <dt className="cx-label">Category</dt>
          <dd>
            <button ref={catBtn} type="button" className="pj-select cx-input" onClick={() => setCatOpen(true)}>
              {cat ? <CategoryTag category={cat} /> : <span className="pj-muted">None</span>}
              <Icon name="chevron-down" size={14} />
            </button>
            <CategoryMenu anchor={catOpen ? catBtn.current : null} value={p.categoryId} onPick={(categoryId) => void save({ categoryId })} onClose={() => setCatOpen(false)} />
          </dd>
        </div>
        <div className="pj-fact">
          <dt className="cx-label">Deadline</dt>
          <dd className="pj-fact__deadline">
            <DateField value={p.deadline ?? ""} onChange={(v) => void save({ deadline: v || null })} placeholder="No deadline" aria-label="Deadline" />
          </dd>
        </div>
        <div className="pj-fact">
          <dt className="cx-label">Created</dt>
          <dd className="pj-fact__text">{longDate(p.createdAt)}</dd>
        </div>
        <div className="pj-fact pj-fact--wide">
          <dt className="cx-label">Tags</dt>
          <dd>
            <TagInput value={p.tags} onChange={(t) => void save({ tags: t })} suggestions={tags.map(([t]) => t)} />
          </dd>
        </div>
      </dl>
    </header>
  );
}

/* ---------------------------------------------------------------- overview */

function Overview({ project: p, save }: { project: Project; save: (patch: ProjectPatch) => unknown }) {
  return (
    <div className="pj-overview">
      <section className="pj-section pj-section--notes">
        <h2 className="pj-section__head">Description</h2>
        <Description value={p.description} onSave={(description) => void save({ description })} />
      </section>
      <div className="pj-overview__lists">
        <ProjectLists project={p} />
      </div>
    </div>
  );
}

function Description({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [text, setText] = useState(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setText(value), [value]);
  // Grows with its text.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(120, el.scrollHeight)}px`;
  }, [text]);
  return (
    <textarea
      ref={ref}
      className="pj-desc"
      value={text}
      maxLength={20_000}
      placeholder="What it is, why you're doing it, what done looks like."
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onSave(text)}
    />
  );
}

/** The project's lists: each a Lists list shown in place, folded away with its name. */
function ProjectLists({ project: p }: { project: Project }) {
  const embed = useEmbed("lists.list");
  const lists = useShared<SimpleListSummary[]>("lists.all");
  const startList = useStartList();
  const { placeList } = useProjectActions();
  const { projects } = useProjects();
  const dialog = useDialog();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [closed, setClosed] = useClosedLists();
  if (!embed || !startList)
    return (
      <section className="pj-section">
        <h2 className="pj-section__head">Lists</h2>
        <p className="pj-muted">Turn on the Lists app to keep lists here.</p>
      </section>
    );
  const attempt = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "That didn't save.");
    } finally {
      setBusy(false);
    }
  };
  const add = async () => {
    const name = (await dialog.prompt("New list", p.listIds.length ? "" : "To do"))?.trim();
    if (name) await attempt(() => startList(p, name));
  };
  const link = async () => {
    const taken = new Set(projects.flatMap((x) => x.listIds));
    const free = (lists ?? []).filter((l) => !taken.has(l.id)).sort((a, b) => a.name.localeCompare(b.name));
    if (!free.length) return void dialog.confirm("Every list is already in a project. Make a new list instead.", { confirmLabel: "OK" });
    const pick = await dialog.choose("Link a list", free.map((l) => ({ label: l.name, value: l.id })));
    if (pick) await attempt(() => placeList({ listId: pick, projectId: p.id }));
  };
  const nameOf = new Map((lists ?? []).map((l) => [l.id, l.name]));
  // A list deleted in Lists stays out of sight; Undo there brings it back here.
  const shown = lists ? p.listIds.filter((id) => nameOf.has(id)) : [];
  return (
    <section className="pj-section">
      <div className="pj-section__bar">
        <h2 className="pj-section__head">Lists</h2>
        <span className="pj-section__actions">
          <Button size="sm" variant="ghost" icon="link" onClick={() => void link()} disabled={!lists || busy}>
            Link a list
          </Button>
          <Button size="sm" icon="plus" onClick={() => void add()} disabled={busy}>
            New list
          </Button>
        </span>
      </div>
      {error && <span className="pj-error">{error}</span>}
      {lists && shown.length === 0 && <p className="pj-muted">No lists yet. A list made here also lives in Lists, under this project.</p>}
      {shown.map((id, i) => {
        const open = !closed.has(id);
        const name = nameOf.get(id)!;
        return (
          <div key={id} className="pj-list">
            <div className="pj-list__head">
              <button type="button" className="pj-list__toggle" aria-expanded={open} onClick={() => setClosed(id, open)}>
                <Icon name={open ? "chevron-down" : "chevron-right"} size={14} />
                <span>{name}</span>
              </button>
              {i > 0 && <Button size="sm" variant="ghost" icon="arrow-up" aria-label={`Move ${name} up`} title="Move up" onClick={() => void attempt(() => placeList({ listId: id, projectId: p.id, index: p.listIds.indexOf(shown[i - 1]) }))} />}
              <Button size="sm" variant="ghost" icon="x" aria-label={`Unlink ${name}`} title="Unlink (keeps the list)" onClick={() => void attempt(() => placeList({ listId: id, projectId: null }))} />
            </div>
            {open && (
              <div className="pj-embed">
                <embed.Component
                  attrs={{ dbId: id, viewId: null }}
                  update={(patch) => typeof patch.dbId === "string" && patch.dbId !== id && void attempt(async () => {
                    await placeList({ listId: patch.dbId as string, projectId: p.id, index: p.listIds.indexOf(id) });
                    await placeList({ listId: id, projectId: null });
                  })}
                  remove={() => void attempt(() => placeList({ listId: id, projectId: null }))}
                />
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

const CLOSED_KEY = "cortex.projects.closedLists";

/** Lists folded away on project pages, remembered on this device. */
function useClosedLists(): [ReadonlySet<string>, (id: string, closed: boolean) => void] {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(CLOSED_KEY) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  return [
    ids,
    (id, closed) => {
      const next = new Set(ids);
      if (closed) next.add(id);
      else next.delete(id);
      setIds(next);
      try {
        localStorage.setItem(CLOSED_KEY, JSON.stringify([...next].slice(-300)));
      } catch {
        /* storage unavailable: it still folds for this visit */
      }
    },
  ];
}

/* ---------------------------------------------------------------- notes and board */

function Work({ project: p, save }: { project: Project; save: (patch: ProjectPatch) => unknown }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const s = useProjects();
  const pages = useShared<PageSummary[]>("notes.pages");
  const boards = useShared<BoardSummary[]>("canvas.boards");
  const createPage = useAction<{ title: string }, { id: string }>("notes.createPage");
  const createBoard = useAction<{ title: string }, { id: string }>("canvas.create");
  const thumb = useEmbed("canvas.thumb");
  const [error, setError] = useState("");
  const pageById = new Map((pages ?? []).map((x) => [x.id, x]));
  // Pages and boards already in some project can't be linked to a second one.
  const taken = new Set(s.projects.flatMap((x) => [...x.pageIds, x.boardId]).filter(Boolean));

  const newPage = async () => {
    if (!createPage) return;
    try {
      const r = await createPage({ title: `${p.name} notes` });
      await save({ pageIds: [...p.pageIds, r.id] });
      navigate(`/notes/id/${r.id}`);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The page wasn't made.");
    }
  };
  const linkPage = async () => {
    const free = (pages ?? []).filter((x) => x.topLevel && !taken.has(x.id)).sort((a, b) => a.title.localeCompare(b.title));
    if (!free.length) return dialog.confirm("Every top-level page is already in a project. Make a new page instead.", { confirmLabel: "OK" });
    const pick = await dialog.choose("Link a page", free.map((x) => ({ label: x.title, value: x.id })));
    if (pick) await save({ pageIds: [...p.pageIds, pick] });
  };
  const newBoard = async () => {
    if (!createBoard) return;
    try {
      const r = await createBoard({ title: `${p.name} board` });
      await save({ boardId: r.id });
      navigate(`/canvas/b/${r.id}`);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "The board wasn't made.");
    }
  };
  const linkBoard = async () => {
    const free = (boards ?? []).filter((b) => !taken.has(b.id));
    if (!free.length) return dialog.confirm("Every board is already in a project. Make a new board instead.", { confirmLabel: "OK" });
    const pick = await dialog.choose("Link a board", free.map((b) => ({ label: b.title, value: b.id })));
    if (pick) await save({ boardId: pick });
  };

  return (
    <div className="pj-work">
      <section className="pj-section">
        <div className="pj-section__bar">
          <h2 className="pj-section__head">Notes</h2>
          {createPage && (
            <span className="pj-section__actions">
              <Button size="sm" variant="ghost" icon="link" onClick={() => void linkPage()} disabled={!pages}>
                Link a page
              </Button>
              <Button size="sm" icon="plus" onClick={() => void newPage()}>
                New page
              </Button>
            </span>
          )}
        </div>
        {!createPage ? (
          <p className="pj-muted">Turn on the Notes app to keep pages here.</p>
        ) : p.pageIds.length === 0 ? (
          <p className="pj-muted">No pages yet. A page made here lives in Notes, under Projects.</p>
        ) : (
          <ul className="pj-pages">
            {p.pageIds.map((pid) => {
              const page = pageById.get(pid);
              return (
                <li key={pid} className={`pj-pagerow${page ? "" : " is-gone"}`}>
                  {page ? (
                    <button type="button" className="pj-pagerow__open" onClick={() => navigate(`/notes/id/${pid}`)}>
                      <Icon name="note" size={14} />
                      <span>{page.title}</span>
                    </button>
                  ) : (
                    <span className="pj-pagerow__open">{pages ? "This page was deleted" : "Loading…"}</span>
                  )}
                  <Button size="sm" variant="ghost" icon="x" aria-label={page ? `Unlink ${page.title}` : "Unlink"} title="Unlink (keeps the page)" onClick={() => void save({ pageIds: p.pageIds.filter((x) => x !== pid) })} />
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <section className="pj-section">
        <div className="pj-section__bar">
          <h2 className="pj-section__head">Board</h2>
          {createBoard && !p.boardId && (
            <span className="pj-section__actions">
              <Button size="sm" variant="ghost" icon="link" onClick={() => void linkBoard()} disabled={!boards}>
                Link a board
              </Button>
              <Button size="sm" icon="plus" onClick={() => void newBoard()}>
                New board
              </Button>
            </span>
          )}
          {p.boardId && (
            <span className="pj-section__actions">
              <Button size="sm" variant="ghost" icon="x" onClick={() => void save({ boardId: "" })}>
                Unlink
              </Button>
            </span>
          )}
        </div>
        {!createBoard || !thumb ? (
          <p className="pj-muted">Turn on the Canvas app to keep a board here.</p>
        ) : p.boardId ? (
          <div className="pj-boardthumb">
            <thumb.Component attrs={{ boardId: p.boardId }} update={() => {}} remove={() => void save({ boardId: "" })} />
          </div>
        ) : (
          <p className="pj-muted">No board yet. A board made here lives in Canvas, under Projects.</p>
        )}
      </section>
      {error && <p className="pj-error">{error}</p>}
    </div>
  );
}
