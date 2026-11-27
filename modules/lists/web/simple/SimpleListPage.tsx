import { Fragment, useCallback, useEffect, useState, type DragEvent, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Button, Icon, Segmented, Toggle } from "@cortex/ui";
import { Icon as CatalogueIcon, IconPicker } from "@cortex/icons";
import { api, newId, PageFrame, useDialog, useRouter } from "@cortex/core";
import type { ListItem, Section } from "../../shared/types";
import { useStoreContext } from "../context";
import { BASE } from "../routes";
import type { DbItem, SimpleList } from "../types";
import { between, keys, useItemActions, useItems, useListActions, useSectionActions, useSections, useToday } from "./api";
import { ItemDetail } from "./ItemDetail";
import { QuickAdd, useLabelMap } from "./parts";
import { ItemRow, zoneOf, type DropZone, type RowDnd } from "./rows";

/*
 * A simple list: items above the first section, then each section. Rows edit
 * in place; drag a row to reorder it or move it to another section (drop on
 * a section's heading to put it at the end).
 */

const byPos = (a: ListItem, b: ListItem) => a.position - b.position || a.createdAt.localeCompare(b.createdAt);

/** Top-level items of one section, each followed by its subtasks. */
function ordered(items: ListItem[], sectionId: string | null): { item: ListItem; subs: ListItem[] }[] {
  const tops = items.filter((i) => !i.parentId && i.sectionId === sectionId).sort(byPos);
  return tops.map((item) => ({ item, subs: items.filter((i) => i.parentId === item.id).sort(byPos) }));
}

export function SimpleListPage({ list, crumbs }: { list: SimpleList; crumbs: string[] }) {
  const store = useStoreContext();
  const { navigate } = useRouter();
  const dialog = useDialog();
  const qc = useQueryClient();
  const today = useToday();
  const labels = useLabelMap();
  const itemsQ = useItems({ list: list.id });
  const sectionsQ = useSections(list.id);
  const actions = useItemActions();
  const sectionActions = useSectionActions(list.id);
  const listActions = useListActions();
  const [openId, setOpenId] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ id: string; target: string | null; zone: DropZone | null }>({ id: "", target: null, zone: null });
  const [picking, setPicking] = useState(false);
  const [menu, setMenu] = useState(false);
  const [name, setName] = useState(list.name);
  useEffect(() => setName(list.name), [list.name]);
  const clearFocus = useCallback(() => setFocusId(null), []);

  const all = itemsQ.data ?? [];
  const sections = (sectionsQ.data ?? []).slice().sort((a, b) => a.position - b.position);
  const items = list.showCompleted ? all : all.filter((i) => !i.done);
  const doneCount = all.filter((i) => i.done && !i.parentId).length;
  const plain = list.layout === "plain";
  const open = openId ? all.find((i) => i.id === openId) : undefined;

  /* ------------------------------ editing ----------------------------- */

  async function addAfter(it: ListItem) {
    const sibs = all.filter((i) => i.sectionId === it.sectionId && i.parentId === it.parentId).sort(byPos);
    const next = sibs[sibs.findIndex((i) => i.id === it.id) + 1];
    const id = newId();
    setFocusId(id);
    await actions.create({ id, listId: list.id, sectionId: it.sectionId, parentId: it.parentId, title: "", position: between(it.position, next?.position) });
  }

  function indent(it: ListItem, outdent: boolean) {
    if (outdent) {
      if (!it.parentId) return;
      const parent = all.find((i) => i.id === it.parentId);
      if (!parent) return;
      const tops = all.filter((i) => !i.parentId && i.sectionId === parent.sectionId).sort(byPos);
      const after = tops[tops.findIndex((i) => i.id === parent.id) + 1];
      actions.move([{ id: it.id, parentId: null, sectionId: parent.sectionId, position: between(parent.position, after?.position) }]);
    } else {
      if (it.parentId || all.some((i) => i.parentId === it.id)) return;
      const tops = all.filter((i) => !i.parentId && i.sectionId === it.sectionId).sort(byPos);
      const prev = tops[tops.findIndex((i) => i.id === it.id) - 1];
      if (!prev) return;
      const kids = all.filter((i) => i.parentId === prev.id).sort(byPos);
      actions.move([{ id: it.id, parentId: prev.id, position: (kids.at(-1)?.position ?? 0) + 1 }]);
    }
    setFocusId(it.id);
  }

  function removeAndFocusPrev(it: ListItem) {
    const flat = [null, ...sections.map((s) => s.id)].flatMap((sid) => ordered(items, sid).flatMap((g) => [g.item, ...g.subs]));
    const prev = flat[flat.findIndex((i) => i.id === it.id) - 1];
    actions.remove(it.id);
    if (prev) setFocusId(prev.id);
  }

  /* ------------------------------ dragging ---------------------------- */

  function dropOn(target: ListItem, zone: DropZone) {
    const d = all.find((i) => i.id === drag.id);
    if (!d || d.id === target.id) return;
    const hasKids = all.some((i) => i.parentId === d.id);
    // An item with subtasks stays top-level: dropping it on a subtask places it by that subtask's parent.
    let t = target;
    if (hasKids && t.parentId) t = all.find((i) => i.id === t.parentId) ?? t;
    if (t.id === d.id) return;
    const sibs = all.filter((i) => i.id !== d.id && i.sectionId === t.sectionId && i.parentId === t.parentId).sort(byPos);
    const at = sibs.findIndex((i) => i.id === t.id);
    const before = zone === "before" ? sibs[at - 1] : t;
    const after = zone === "before" ? t : sibs[at + 1];
    actions.move([{ id: d.id, sectionId: t.sectionId, parentId: t.parentId, position: between(before?.position, after?.position) }]);
  }

  function dropAtEnd(sectionId: string | null) {
    const d = all.find((i) => i.id === drag.id);
    if (!d) return;
    const tops = all.filter((i) => i.id !== d.id && !i.parentId && i.sectionId === sectionId).sort(byPos);
    actions.move([{ id: d.id, sectionId, parentId: null, position: (tops.at(-1)?.position ?? 0) + 1 }]);
  }

  const dndFor = (it: ListItem): RowDnd => ({
    dragging: drag.id === it.id,
    zone: drag.target === it.id ? drag.zone : null,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", it.title);
      setDrag({ id: it.id, target: null, zone: null });
    },
    onDragEnd: () => setDrag({ id: "", target: null, zone: null }),
    onDragOver: (e: DragEvent) => {
      if (!drag.id || drag.id === it.id) return;
      e.preventDefault();
      e.stopPropagation();
      const zone = zoneOf(e);
      if (drag.target !== it.id || drag.zone !== zone) setDrag({ ...drag, target: it.id, zone });
    },
    onDragLeave: () => drag.target === it.id && setDrag({ ...drag, target: null, zone: null }),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (drag.zone) dropOn(it, drag.zone);
      setDrag({ id: "", target: null, zone: null });
    },
  });

  const sectionDrop = (sectionId: string | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!drag.id) return;
      e.preventDefault();
      if (drag.target !== `s:${sectionId}`) setDrag({ ...drag, target: `s:${sectionId}`, zone: null });
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      dropAtEnd(sectionId);
      setDrag({ id: "", target: null, zone: null });
    },
  });

  /* ------------------------------- render ----------------------------- */

  const renderGroup = (sectionId: string | null) =>
    ordered(items, sectionId).map(({ item, subs }) => {
      const allSubs = all.filter((i) => i.parentId === item.id);
      return (
        <Fragment key={item.id}>
          <ItemRow
            item={item}
            subtasks={allSubs}
            plain={plain}
            today={today}
            labels={labels}
            focused={focusId === item.id}
            selected={openId === item.id}
            dnd={dndFor(item)}
            onFocusDone={clearFocus}
            onToggle={() => actions.complete(item.id, !item.done, today)}
            onOpen={() => setOpenId(item.id)}
            onTitle={(title) => actions.update(item.id, { title })}
            onEnter={() => void addAfter(item)}
            onTab={(out) => indent(item, out)}
            onBackspaceEmpty={() => removeAndFocusPrev(item)}
            onEmptyBlur={() => actions.remove(item.id)}
          />
          {subs.map((s) => (
            <ItemRow
              key={s.id}
              item={s}
              depth={1}
              plain={plain}
              today={today}
              labels={labels}
              focused={focusId === s.id}
              selected={openId === s.id}
              dnd={dndFor(s)}
              onFocusDone={clearFocus}
              onToggle={() => actions.complete(s.id, !s.done, today)}
              onOpen={() => setOpenId(s.id)}
              onTitle={(title) => actions.update(s.id, { title })}
              onEnter={() => void addAfter(s)}
              onTab={(out) => indent(s, out)}
              onBackspaceEmpty={() => removeAndFocusPrev(s)}
              onEmptyBlur={() => actions.remove(s.id)}
            />
          ))}
        </Fragment>
      );
    });

  async function convert() {
    const ok = await dialog.confirm(
      `Turn "${list.name || "Untitled"}" into an advanced list? Every field becomes a column (sections, labels, priority, dates), subtasks become rows with a Parent column. This can't be undone.`,
      { confirmLabel: "Convert" },
    );
    if (!ok) return;
    await store.flush();
    const r = await api<{ list: DbItem }>(`/lists/convert/${list.id}`, { method: "POST" });
    store.adopt(r.list);
    void qc.invalidateQueries({ queryKey: keys.allItems });
    void qc.invalidateQueries({ queryKey: ["lists", "counts"] });
  }

  const menuItems: [string, () => void | Promise<void>, boolean?][] = [
    ["Add section", () => void addSection()],
    ["Untick all", () => listActions.reset(list.id)],
    [`Clear completed${doneCount ? ` (${doneCount})` : ""}`, async () => {
      if (doneCount && (await dialog.confirm(`Delete ${doneCount} completed item${doneCount === 1 ? "" : "s"}?`, { confirmLabel: "Delete", danger: true }))) await listActions.clearCompleted(list.id);
    }],
    ["Convert to advanced list", convert],
    ["Delete list", async () => {
      if (await dialog.confirm(`Delete "${list.name || "Untitled"}" and all ${all.length} item${all.length === 1 ? "" : "s"}?`, { confirmLabel: "Delete", danger: true })) {
        store.deleteDatabase(list.id);
        navigate(BASE);
      }
    }, true],
  ];

  async function addSection() {
    const n = await dialog.prompt("Section name");
    if (n?.trim()) await sectionActions.create({ name: n.trim() });
  }

  const empty = itemsQ.isSuccess && all.length === 0 && sections.length === 0;

  return (
    <PageFrame
      crumbs={crumbs}
      actions={
        <span className="ls-head-actions">
          <Segmented
            size="sm"
            aria-label="Layout"
            value={list.layout}
            onChange={(v) => store.updateList(list.id, { layout: v as SimpleList["layout"] })}
            options={[
              { value: "checklist", label: "Checklist" },
              { value: "plain", label: "Plain" },
            ]}
          />
          <span className="ls-menu-wrap">
            <Button size="sm" variant="ghost" icon="more" aria-label="List menu" aria-expanded={menu} onClick={() => setMenu(!menu)} />
            {menu && (
              <>
                <div className="ls-menu-backdrop" onClick={() => setMenu(false)} />
                <div className="ls-menu" role="menu">
                  {menuItems.map(([label, fn, danger]) => (
                    <button
                      key={label}
                      type="button"
                      role="menuitem"
                      className={`ls-menu__item${danger ? " is-danger" : ""}`}
                      onClick={() => {
                        setMenu(false);
                        void fn();
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </span>
        </span>
      }
    >
      <div className="ls-page">
        <header className="ls-title">
          <span className="ls-title__icon icon-picker-anchor">
            <button type="button" className="ls-icon-btn" aria-label="Change icon" title="Change icon" onClick={() => setPicking(true)}>
              <CatalogueIcon name={list.icon || "list-todo"} size={24} color={list.iconColor} />
            </button>
            {picking && (
              <IconPicker
                current={list.icon}
                currentColor={list.iconColor}
                onPick={(icon) => store.updateList(list.id, { icon })}
                onPickColor={(iconColor) => store.updateList(list.id, { iconColor })}
                onClose={() => setPicking(false)}
              />
            )}
          </span>
          <input
            className="ls-title__name"
            value={name}
            aria-label="List name"
            placeholder="Untitled list"
            onChange={(e) => setName(e.target.value)}
            onBlur={() => name !== list.name && store.updateList(list.id, { name })}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
        </header>

        <div className={`ls-group${drag.target === "s:null" ? " is-drop" : ""}`} {...sectionDrop(null)}>
          <ul className="ls-items">{renderGroup(null)}</ul>
          <QuickAdd listId={list.id} today={today} placeholder={sections.length ? "Add item" : "Add item: try “Milk tomorrow #shop !!”"} />
        </div>

        {sections.map((s, i) => (
          <SectionBlock
            key={s.id}
            section={s}
            count={items.filter((x) => x.sectionId === s.id && !x.parentId && !x.done).length}
            first={i === 0}
            last={i === sections.length - 1}
            dropping={drag.target === `s:${s.id}`}
            drop={sectionDrop(s.id)}
            onMove={(dir) => {
              const other = sections[i + dir];
              if (!other) return;
              void sectionActions.update(s.id, { position: other.position });
              void sectionActions.update(other.id, { position: s.position });
            }}
            actions={sectionActions}
          >
            {!s.collapsed && (
              <>
                <ul className="ls-items">{renderGroup(s.id)}</ul>
                <QuickAdd listId={list.id} sectionId={s.id} today={today} />
              </>
            )}
          </SectionBlock>
        ))}

        <div className="ls-foot">
          <Button size="sm" variant="ghost" icon="plus" onClick={() => void addSection()}>
            Add section
          </Button>
          {!plain && (doneCount > 0 || list.showCompleted) && (
            <Toggle checked={list.showCompleted} onChange={(v) => store.updateList(list.id, { showCompleted: v })} label={`Show completed${doneCount ? ` (${doneCount})` : ""}`} />
          )}
        </div>

        {empty && <p className="ls-empty">Nothing here yet. Type above and press Enter; dates, #labels, !priority and @places are picked up as you type.</p>}
      </div>
      {open && <ItemDetail item={open} today={today} onClose={() => setOpenId(null)} />}
    </PageFrame>
  );
}

function SectionBlock({
  section,
  count,
  first,
  last,
  dropping,
  drop,
  onMove,
  actions,
  children,
}: {
  section: Section;
  count: number;
  first: boolean;
  last: boolean;
  dropping: boolean;
  drop: { onDragOver: (e: DragEvent) => void; onDrop: (e: DragEvent) => void };
  onMove: (dir: -1 | 1) => void;
  actions: ReturnType<typeof useSectionActions>;
  children: ReactNode;
}) {
  const dialog = useDialog();
  const [name, setName] = useState(section.name);
  const [menu, setMenu] = useState(false);
  const [picking, setPicking] = useState(false);
  useEffect(() => setName(section.name), [section.name]);

  const items: [string, () => void | Promise<void>, boolean?][] = [
    ["Change icon", () => setPicking(true)],
    ...(first ? [] : ([["Move up", () => onMove(-1)]] as [string, () => void][])),
    ...(last ? [] : ([["Move down", () => onMove(1)]] as [string, () => void][])),
    [
      "Delete section",
      async () => {
        const choice = count
          ? await dialog.choose(`Delete "${section.name || "Untitled"}"?`, [
              { label: `Delete it and its ${count} item${count === 1 ? "" : "s"}`, value: "delete" },
              { label: "Delete it, keep the items", value: "keep" },
            ])
          : (await dialog.confirm(`Delete "${section.name || "Untitled"}"?`, { confirmLabel: "Delete", danger: true }))
            ? "delete"
            : null;
        if (choice) await actions.remove(section.id, choice === "keep");
      },
      true,
    ],
  ];

  return (
    <section className={`ls-section${dropping ? " is-drop" : ""}`} {...drop}>
      <header className="ls-section__head">
        <button
          type="button"
          className="ls-section__toggle"
          aria-expanded={!section.collapsed}
          aria-label={section.collapsed ? "Expand section" : "Collapse section"}
          onClick={() => void actions.update(section.id, { collapsed: !section.collapsed })}
        >
          <Icon name={section.collapsed ? "chevron-right" : "chevron-down"} size={14} />
        </button>
        <span className="icon-picker-anchor ls-section__icon">
          {section.icon ? (
            <button type="button" className="ls-icon-btn" aria-label="Change section icon" onClick={() => setPicking(true)}>
              <CatalogueIcon name={section.icon} size={16} color={(section.iconColor as never) ?? undefined} />
            </button>
          ) : null}
          {picking && (
            <IconPicker
              current={section.icon ?? undefined}
              currentColor={(section.iconColor as never) ?? undefined}
              onPick={(icon) => void actions.update(section.id, { icon: icon ?? null })}
              onPickColor={(c) => void actions.update(section.id, { iconColor: c ?? null })}
              onClose={() => setPicking(false)}
            />
          )}
        </span>
        <input
          className="ls-section__name"
          value={name}
          aria-label="Section name"
          placeholder="Untitled section"
          onChange={(e) => setName(e.target.value)}
          onBlur={() => name !== section.name && void actions.update(section.id, { name })}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
        />
        <span className="ls-section__count">{count || ""}</span>
        <span className="ls-menu-wrap">
          <Button size="sm" variant="ghost" icon="more" aria-label="Section menu" onClick={() => setMenu(!menu)} />
          {menu && (
            <>
              <div className="ls-menu-backdrop" onClick={() => setMenu(false)} />
              <div className="ls-menu" role="menu">
                {items.map(([label, fn, danger]) => (
                  <button
                    key={label}
                    type="button"
                    role="menuitem"
                    className={`ls-menu__item${danger ? " is-danger" : ""}`}
                    onClick={() => {
                      setMenu(false);
                      void fn();
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
        </span>
      </header>
      {children}
    </section>
  );
}
