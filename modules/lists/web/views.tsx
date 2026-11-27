import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, PageFrame, useDialog, useRouter, type ModuleViewProps } from "@cortex/core";
import { Button, Icon, Sidebar } from "@cortex/ui";
import "./advanced.css";
import "./lists.css";
import { useStoreContext } from "./context";
import { BASE, buildRouteTable, parsePath, siblingSlugs, type Selection } from "./routes";
import { TEMPLATES } from "../shared/templates";
import { SMART_VIEWS, type Label, type SmartView } from "../shared/types";
import { importFromCSV, importFromJSON } from "./lib/importDB";
import { ListTree } from "./components/ListTree";
import { DatabaseBlock } from "./components/database/DatabaseBlock";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { isDatabase, isSimple } from "./types";
import { useCounts, useLabelActions, useLabels, useToday } from "./simple/api";
import { SimpleListPage } from "./simple/SimpleListPage";
import { SmartViewPage } from "./simple/SmartViewPage";
import { SELECT_COLORS } from "@cortex/icons/colors";

/*
 * Lists views (sidebar + pages). Loaded on demand: this pulls in the table
 * views, the icon catalogue and the simple-list editor.
 */

/** Label slugs, unique by name. */
function useLabelSlugs(labels: Label[]) {
  return useMemo(() => {
    const slugs = siblingSlugs(labels.map((l) => ({ id: l.id, name: l.name, createdAt: l.createdAt })));
    const byId = slugs;
    const bySlug = new Map([...slugs].map(([id, s]) => [s, id]));
    return { byId, bySlug };
  }, [labels]);
}

function useRoutes() {
  const store = useStoreContext();
  const data = store.snapshot().lists;
  const table = useMemo(() => buildRouteTable(data), [data]);
  const labels = useLabels().data ?? [];
  const slugs = useLabelSlugs(labels);
  return { data, table, slugs };
}

/** The current selection; right after a rename, the last list stays selected until the URL catches up. */
function useSelection(subpath: string): Selection {
  const store = useStoreContext();
  const { data, table, slugs } = useRoutes();
  const last = useRef<Selection>(null);
  return useMemo(() => {
    const hit = parsePath(subpath, data, table, (s) => slugs.bySlug.get(s));
    if (hit) return (last.current = hit);
    const prev = last.current;
    if (prev?.kind === "list" && store.getList(prev.id)) return prev;
    return null;
  }, [subpath, data, table, slugs, store]);
}

/** Navigates to a just-created list once it has a route. */
function useOpenWhenRouted(): (id: string) => void {
  const { navigate } = useRouter();
  const { table } = useRoutes();
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => {
    const path = pending && table.pathOf.get(pending);
    if (path) {
      navigate(BASE + path);
      setPending(null);
    }
  }, [pending, table, navigate]);
  return setPending;
}

function SectionHead({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <div className="notes-side-head lists-side-head">
      <span className="cx-label">{label}</span>
      <span className="notes-side-actions">{children}</span>
    </div>
  );
}

/** "New list" flow: simple, from a template, advanced, or imported. Returns the new list's id. */
export function useNewList() {
  const store = useStoreContext();
  const dialog = useDialog();
  const openWhenRouted = useOpenWhenRouted();
  const importRef = useRef<HTMLInputElement>(null);

  const handleImport = async (file: File) => {
    const ext = file.name.split(".").pop()?.toLowerCase();
    const baseName = file.name.replace(/\.[^.]+$/, "");
    try {
      const text = await file.text();
      const data = ext === "json" ? importFromJSON(text) : ext === "csv" ? importFromCSV(text, baseName) : null;
      if (!data) {
        await dialog.confirm(`Couldn't import "${file.name}". Use a .json or .csv file exported from Cortex.`, { confirmLabel: "OK" });
        return;
      }
      const id = store.createDatabase();
      store.updateDatabase(id, (db) => ({ ...db, name: data.name, properties: data.properties, rows: data.rows, nextSeq: data.rows.length + 1 }));
      openWhenRouted(id);
    } catch (err) {
      await dialog.confirm(`Import failed: ${String(err)}`, { confirmLabel: "OK" });
    }
  };

  const create = async (folderId: string | null = null) => {
    const choice = await dialog.choose("New list", [
      { label: "☑ Simple list: to-dos, shopping, anything you tick off", value: "simple" },
      ...TEMPLATES.filter((t) => t.id !== "todo").map((t) => ({ label: `☑ ${t.name}: ${t.hint.toLowerCase()}`, value: `t:${t.id}` })),
      { label: "▤ Advanced list: a table with columns and views", value: "advanced" },
      { label: "↓ Import a table (.csv or .json)", value: "import" },
    ]);
    if (!choice) return;
    if (choice === "import") return importRef.current?.click();
    if (choice === "advanced") return openWhenRouted(store.createDatabase(folderId));
    const t = choice.startsWith("t:") ? TEMPLATES.find((x) => x.id === choice.slice(2)) : undefined;
    const id = store.createSimple({ folderId, ...(t ? { name: t.name, icon: t.icon, layout: t.layout } : {}) });
    if (t?.sections.length) {
      await store.flush();
      for (const [i, s] of t.sections.entries()) {
        await api("/lists/sections", { method: "POST", json: { listId: id, name: s.name, icon: s.icon, position: i } });
      }
    }
    openWhenRouted(id);
  };

  const input = (
    <input
      ref={importRef}
      type="file"
      accept=".json,.csv,application/json,text/csv"
      hidden
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = "";
        if (f) void handleImport(f);
      }}
    />
  );
  return { create, input };
}

export function ListsSidebar({ subpath }: ModuleViewProps) {
  const store = useStoreContext();
  const { navigate } = useRouter();
  const dialog = useDialog();
  const sel = useSelection(subpath);
  const { table, slugs } = useRoutes();
  const today = useToday();
  const counts = useCounts(today, store.loaded).data;
  const labels = useLabels().data ?? [];
  const labelActions = useLabelActions();
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const newList = useNewList();

  const viewCount = (v: SmartView) => (v === "today" ? counts?.today : v === "upcoming" ? counts?.upcoming : v === "priority" ? counts?.priority : undefined);

  return (
    <Sidebar
      title="Lists"
      className="notes-side lists-side"
      actions={<Button size="sm" variant="ghost" icon="plus" aria-label="New list" title="New list" onClick={() => void newList.create()} />}
      footer={
        <span className="notes-side-count">
          {store.lists.filter(isSimple).length} simple · {store.databases.length} advanced
        </span>
      }
    >
      {newList.input}
      <ul className="cx-side__list">
        {SMART_VIEWS.map((v) => {
          const n = viewCount(v.id);
          return (
            <li key={v.id}>
              <button
                type="button"
                className="cx-nav"
                aria-current={sel?.kind === "view" && sel.view === v.id ? "page" : undefined}
                onClick={() => navigate(`${BASE}/${v.id}`)}
              >
                <Icon name={v.icon as "calendar"} size={16} />
                <span className="cx-nav__label">{v.label}</span>
                {!!n && <span className={`cx-nav__count${v.id === "today" && counts?.overdue ? " lists-overdue" : ""}`}>{n}</span>}
              </button>
            </li>
          );
        })}
      </ul>

      <SectionHead label="Lists">
        <Button size="sm" variant="ghost" icon="plus" aria-label="New list" title="New list" onClick={() => void newList.create()} />
        <Button size="sm" variant="ghost" icon="folder" aria-label="New folder" title="New folder" onClick={() => setRenamingFolderId(store.createFolder())} />
      </SectionHead>
      {store.loaded && (
        <ListTree
          store={store}
          selectedId={sel?.kind === "list" ? sel.id : null}
          onOpenDatabase={(id) => navigate(BASE + (table.pathOf.get(id) ?? ""))}
          renamingId={renamingFolderId}
          onRenameEnd={() => setRenamingFolderId(null)}
          counts={counts?.lists}
        />
      )}

      <SectionHead label="Labels">
        <Button
          size="sm"
          variant="ghost"
          icon="plus"
          aria-label="New label"
          title="New label"
          onClick={async () => {
            const name = (await dialog.prompt("New label"))?.replace(/[#\s]/g, "");
            if (name) await labelActions.create(name, SELECT_COLORS[(labels.length + 1) % SELECT_COLORS.length]);
          }}
        />
      </SectionHead>
      {labels.length === 0 ? (
        <p className="notes-side-empty">Type #name when adding an item.</p>
      ) : (
        <ul className="cx-side__list">
          {labels.map((l) => (
            <li key={l.id}>
              <button
                type="button"
                className="cx-nav"
                aria-current={sel?.kind === "label" && sel.id === l.id ? "page" : undefined}
                onClick={() => navigate(`${BASE}/label/${slugs.byId.get(l.id)}`)}
              >
                <span className="lists-label-dot" style={{ background: `var(--sel-${l.color})` }} />
                <span className="cx-nav__label">{l.name}</span>
                {!!counts?.labels[l.id] && <span className="cx-nav__count">{counts.labels[l.id]}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sidebar>
  );
}

export function ListsPage({ subpath }: ModuleViewProps) {
  const store = useStoreContext();
  const { navigate } = useRouter();
  const { data, table } = useRoutes();
  const sel = useSelection(subpath);
  const labelsQ = useLabels();

  // Renames and moves change a list's path: rewrite the address bar in place.
  const canonical = sel?.kind === "list" ? table.pathOf.get(sel.id) : null;
  useEffect(() => {
    if (canonical && canonical.toLowerCase() !== subpath.toLowerCase()) navigate(BASE + canonical, { replace: true });
  }, [canonical, subpath, navigate]);

  const list = sel?.kind === "list" ? store.getList(sel.id) : undefined;
  const docTitle = list ? list.name || "Untitled" : sel?.kind === "view" ? SMART_VIEWS.find((v) => v.id === sel.view)?.label : null;
  useEffect(() => {
    document.title = docTitle ? `${docTitle} · Cortex` : "Lists · Cortex";
    return () => {
      document.title = "Cortex";
    };
  }, [docTitle]);

  if (store.loadError) {
    return (
      <PageFrame crumbs={["Lists"]} title="Couldn't load lists" subtitle={store.loadError}>
        <Button variant="secondary" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </PageFrame>
    );
  }
  if (!store.loaded) return <PageFrame crumbs={["Lists"]} />;

  if (sel?.kind === "view") return <SmartViewPage key={sel.view} view={sel.view} />;
  if (sel?.kind === "label") return <SmartViewPage key={sel.id} labelId={sel.id} />;

  if (list) {
    const folder = list.folderId ? data[list.folderId] : undefined;
    const crumbs = ["Lists", ...(folder ? [folder.name || "Folder"] : []), list.name || "Untitled"];
    if (isSimple(list)) return <SimpleListPage key={list.id} list={list} crumbs={crumbs} />;
    if (isDatabase(list))
      return (
        <PageFrame crumbs={crumbs}>
          <div className="lists-root notes-db-page">
            <ErrorBoundary>
              <DatabaseBlock db={list} store={store} />
            </ErrorBoundary>
          </div>
        </PageFrame>
      );
  }
  // A label page whose labels haven't loaded yet.
  if (subpath.startsWith("/label/") && !labelsQ.isSuccess) return <PageFrame crumbs={["Lists"]} />;
  return (
    <PageFrame crumbs={["Lists"]} title="Not found" subtitle="This list doesn't exist. It may have been renamed or deleted.">
      <Button variant="secondary" onClick={() => navigate(BASE)}>
        Back to Lists
      </Button>
    </PageFrame>
  );
}
