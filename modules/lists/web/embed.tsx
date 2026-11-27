import { useState } from "react";
import { useDialog, type EmbedProps } from "@cortex/core";
import "./advanced.css";
import "./lists.css";
import { useNav, useStoreContext } from "./context";
import { DatabaseBlock } from "./components/database/DatabaseBlock";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ListGlyph } from "./components/ListTree";
import { SimpleEmbed } from "./simple/SimpleEmbed";
import { isSimple } from "./types";

/*
 * The "lists.list" embed: a list inside another app (a Notes page today).
 * Attributes are `{ dbId, viewId }` (names kept from Notes). An advanced
 * list shows its table; a simple list shows a compact checklist.
 */

const NEW_SIMPLE = "__new_simple__";
const NEW_ADVANCED = "__new_advanced__";

export function ListEmbed({ attrs, update, remove }: EmbedProps) {
  const store = useStoreContext();
  const nav = useNav();
  const dialog = useDialog();
  // Editing reveals the view switcher, filter/sort bar, and new-row button;
  // by default an advanced embed is just a titled table.
  const [editing, setEditing] = useState(false);

  const dbId = typeof attrs.dbId === "string" ? attrs.dbId : null;
  const list = dbId ? store.getList(dbId) : undefined;

  async function pick() {
    const choice = await dialog.choose("Embed which list?", [
      ...store.lists.map((d) => ({ label: `${d.name || "Untitled"} · ${isSimple(d) ? "simple" : "advanced"}`, value: d.id })),
      { label: "New simple list", value: NEW_SIMPLE },
      { label: "New advanced list", value: NEW_ADVANCED },
    ]);
    if (!choice) return;
    const id = choice === NEW_SIMPLE ? store.createSimple() : choice === NEW_ADVANCED ? store.createDatabase() : choice;
    if (choice === NEW_SIMPLE) await store.flush();
    update({ dbId: id, viewId: null });
  }

  if (!store.loaded) return <div className="lists-root db-embed-empty">Loading list…</div>;

  if (!list) {
    return (
      <div className="lists-root db-embed-empty">
        <span className="db-embed-msg">{dbId ? "List not found" : "No list selected"}</span>
        <span className="db-embed-actions">
          <button className="meta-btn" onClick={pick}>
            Choose list
          </button>
          <button className="row-btn" title="Remove embed" onClick={remove}>
            ×
          </button>
        </span>
      </div>
    );
  }

  const bar = (
    <div className="db-embed-bar">
      <button className="db-embed-open" title="Open list" onClick={() => nav.openDatabase(list.id)}>
        <ListGlyph list={list} /> {list.name || "Untitled"} ↗
      </button>
      <span className="db-embed-actions">
        <button
          className={`row-btn db-embed-edit${editing ? " active" : ""}`}
          title={editing ? "Done editing" : isSimple(list) ? "Change or remove this embed" : "Edit view, filters, sort, rows"}
          onClick={() => setEditing((e) => !e)}
        >
          {editing ? "Done" : "Edit"}
        </button>
        {editing && (
          <button className="row-btn" title="Embed a different list" onClick={pick}>
            ⇄
          </button>
        )}
        {editing && (
          <button className="row-btn" title="Remove embed (keeps the list)" onClick={remove}>
            ×
          </button>
        )}
      </span>
    </div>
  );

  return (
    <div className="lists-root">
      {bar}
      <ErrorBoundary>
        {isSimple(list) ? (
          <SimpleEmbed list={list} />
        ) : (
          <DatabaseBlock
            db={list}
            store={store}
            embedded
            lockSchema
            minimal={!editing}
            viewId={typeof attrs.viewId === "string" ? attrs.viewId : null}
            onSelectView={(id) => update({ viewId: id })}
          />
        )}
      </ErrorBoundary>
    </div>
  );
}
