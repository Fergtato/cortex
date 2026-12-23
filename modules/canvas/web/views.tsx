import { lazy, Suspense, useMemo, useState } from "react";
import { PageFrame, ProjectGroupHead, useDialog, useProjectGroups, useRouter, type ModuleViewProps } from "@cortex/core";
import { dateLocale, Button, Icon, Input, Sidebar } from "@cortex/ui";
import "./canvas.css";
import type { BoardSummary } from "../shared/types";
import { BASE, boardPath, canvasApi, useBoards, useBoardsMutation } from "./data";
import { starterData, STARTERS, type Starter } from "./starters";
import { Thumb } from "./thumb";

const BoardPage = lazy(() => import("./board").then((m) => ({ default: m.BoardPage })));

export function CanvasSidebar({ subpath }: ModuleViewProps) {
  const { navigate } = useRouter();
  const boards = useBoards().data ?? [];
  const favs = boards.filter((b) => b.favourite);
  const active = subpath.startsWith("/b/") ? subpath : "/";
  const create = useCreate();
  const projects = useProjectGroups("boardIds", (id) => boards.some((b) => b.id === id));
  const titleOf = new Map(boards.map((b) => [b.id, b.title]));
  return (
    <Sidebar
      title="Canvas"
      sections={[
        { items: [{ id: "/", label: "All boards", icon: "grid", count: boards.length || undefined }] },
        ...(favs.length ? [{ label: "Favourites", items: favs.map((b) => ({ id: `/b/${b.id}`, label: b.title, icon: "heart" as const })) }] : []),
        { label: "Recent", items: boards.filter((b) => !projects.hidden.has(b.id)).slice(0, 12).map((b) => ({ id: `/b/${b.id}`, label: b.title })), add: "New board", onAdd: () => create("blank") },
      ]}
      active={active}
      onSelect={(id) => navigate(id === "/" ? BASE : BASE + id)}
      after={
        projects.groups.length > 0 && (
          <div className="cx-side__section">
            <div className="notes-side-head">
              <span className="cx-label">Projects</span>
            </div>
            {projects.groups.map((g) => (
              <div key={g.id}>
                <ProjectGroupHead group={g} />
                <ul className="cx-side__list">
                  {g.ids.map((id) => (
                    <li key={id}>
                      <button type="button" className="cx-nav" aria-current={active === `/b/${id}` ? "page" : undefined} onClick={() => navigate(`${BASE}/b/${id}`)}>
                        <Icon name="canvas" size={16} />
                        <span className="cx-nav__label">{titleOf.get(id)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )
      }
    />
  );
}

/** Makes a board (optionally from a starter) and opens it. */
function useCreate() {
  const { navigate } = useRouter();
  const m = useBoardsMutation((s: Starter) => canvasApi.create(s === "blank" ? "Untitled board" : STARTERS.find((x) => x.id === s)!.label, s === "blank" ? undefined : starterData(s)));
  return (s: Starter) => m.mutate(s, { onSuccess: (r) => navigate(boardPath(r.id)) });
}

export function CanvasPage({ subpath }: ModuleViewProps) {
  const m = /^\/b\/([\w-]+)/.exec(subpath);
  if (m) {
    return (
      <Suspense fallback={<PageFrame crumbs={["Canvas", "Board"]} />}>
        <BoardPage key={m[1]} id={m[1]} />
      </Suspense>
    );
  }
  return <Home />;
}

const ago = (iso: string) => {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 7 * 86_400) return `${Math.floor(s / 86_400)} d ago`;
  return new Date(iso).toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: s > 300 * 86_400 ? "numeric" : undefined });
};

const STARTER_ICON = { blank: "plus", mindmap: "canvas", flowchart: "diamond", retro: "frame" } as const;

function Home() {
  const boards = useBoards();
  const create = useCreate();
  const [q, setQ] = useState("");
  const list = useMemo(() => (boards.data ?? []).filter((b) => b.title.toLowerCase().includes(q.trim().toLowerCase())), [boards.data, q]);
  return (
    <PageFrame crumbs={["Canvas"]} title="Canvas" subtitle="Infinite boards for ideas and diagrams.">
      <section className="cv-home__section">
        <h2 className="cx-label">Start a board</h2>
        <div className="cv-starters">
          {STARTERS.map((s) => (
            <button key={s.id} type="button" className="cv-starter" onClick={() => create(s.id)}>
              <span className="cv-starter__icon">
                <Icon name={STARTER_ICON[s.id]} size={20} />
              </span>
              <span className="cv-starter__label">{s.label}</span>
              <span className="cv-muted cv-small">{s.hint}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="cv-home__section">
        <header className="cv-home__head">
          <h2 className="cx-label">Your boards{boards.data?.length ? ` · ${boards.data.length}` : ""}</h2>
          {(boards.data?.length ?? 0) > 6 && <Input icon="search" placeholder="Find a board" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a board" />}
        </header>
        {boards.isPending ? (
          <div className="cv-grid">{Array.from({ length: 4 }, (_, i) => <div key={i} className="cv-card cv-card--skeleton" />)}</div>
        ) : list.length ? (
          <div className="cv-grid">
            {list.map((b) => (
              <BoardCard key={b.id} board={b} />
            ))}
          </div>
        ) : (
          <p className="cv-muted">{q ? `No boards match “${q.trim()}”.` : "No boards yet. Start one above."}</p>
        )}
      </section>
    </PageFrame>
  );
}

function BoardCard({ board }: { board: BoardSummary }) {
  const { navigate } = useRouter();
  const dialog = useDialog();
  const fav = useBoardsMutation((on: boolean) => canvasApi.patch(board.id, { favourite: on }));
  const dup = useBoardsMutation(() => canvasApi.duplicate(board.id));
  const del = useBoardsMutation(() => canvasApi.remove(board.id));
  return (
    <div className="cv-card">
      <button type="button" className="cv-card__hit" onClick={() => navigate(boardPath(board.id))} aria-label={`Open ${board.title}`}>
        <Thumb board={board} />
      </button>
      <div className="cv-card__meta">
        <span className="cv-card__title">{board.title}</span>
        <span className="cv-muted cv-small">
          {board.items} {board.items === 1 ? "item" : "items"} · {ago(board.updatedAt)}
        </span>
      </div>
      <div className="cv-card__actions">
        <Button size="sm" variant={board.favourite ? "secondary" : "ghost"} icon="heart" aria-label={board.favourite ? "Remove from favourites" : "Add to favourites"} aria-pressed={board.favourite} onClick={() => fav.mutate(!board.favourite)} />
        <Button size="sm" variant="ghost" icon="copy" aria-label="Duplicate" title="Duplicate" onClick={() => dup.mutate(undefined)} />
        <Button
          size="sm"
          variant="ghost"
          icon="trash"
          aria-label="Delete"
          title="Delete"
          onClick={async () => {
            if (await dialog.confirm(`Delete "${board.title}"? This can't be undone.`, { confirmLabel: "Delete", danger: true })) del.mutate(undefined);
          }}
        />
      </div>
    </div>
  );
}
