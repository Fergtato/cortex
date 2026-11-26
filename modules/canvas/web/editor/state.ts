import { useMemo, useRef, useState } from "react";
import { newId } from "@cortex/core";
import { isAttached, type BoardData, type Edge, type Item } from "../../shared/types";
import { inside } from "./geometry";

/*
 * The editor's state: the board document, the selection and undo/redo.
 * Every change makes a new document (unchanged items keep their identity,
 * so memoised items don't re-render). A gesture (drag, resize, typing)
 * checkpoints once at its start; `endGesture` drops the checkpoint if
 * nothing changed.
 */

export interface EditorState {
  data: BoardData;
  /** Selected item and edge ids. */
  sel: string[];
  past: BoardData[];
  future: BoardData[];
}

const HISTORY = 100;

export type EditorApi = ReturnType<typeof useEditor>["api"];

export function useEditor(initial: BoardData) {
  const [state, setState] = useState<EditorState>({ data: initial, sel: [], past: [], future: [] });
  const ref = useRef(state);
  ref.current = state;

  const api = useMemo(
    () => ({
      get: () => ref.current,
      /** Applies a change. `record: false` joins the current gesture instead of making an undo step. */
      change(fn: (d: BoardData) => BoardData, record = true) {
        setState((s) => {
          const data = fn(s.data);
          if (data === s.data) return s;
          return record ? { ...s, data, past: [...s.past.slice(-HISTORY + 1), s.data], future: [] } : { ...s, data };
        });
      },
      checkpoint() {
        setState((s) => ({ ...s, past: [...s.past.slice(-HISTORY + 1), s.data], future: [] }));
      },
      endGesture() {
        setState((s) => (s.past.length && s.past[s.past.length - 1] === s.data ? { ...s, past: s.past.slice(0, -1) } : s));
      },
      select(ids: string[]) {
        setState((s) => (same(s.sel, ids) ? s : { ...s, sel: ids }));
      },
      undo() {
        setState((s) => (s.past.length ? { ...s, data: s.past[s.past.length - 1], past: s.past.slice(0, -1), future: [s.data, ...s.future], sel: keep(s.sel, s.past[s.past.length - 1]) } : s));
      },
      redo() {
        setState((s) => (s.future.length ? { ...s, data: s.future[0], future: s.future.slice(1), past: [...s.past, s.data], sel: keep(s.sel, s.future[0]) } : s));
      },
      /** Replaces everything (after loading a newer version). */
      reset(data: BoardData) {
        setState({ data, sel: [], past: [], future: [] });
      },
    }),
    [],
  );
  return { state, api };
}

const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const keep = (sel: string[], d: BoardData) => sel.filter((id) => d.items.some((i) => i.id === id) || d.edges.some((e) => e.id === id));

/* ------------------------------------------------------------- operations */

export const maxZ = (d: BoardData) => d.items.reduce((m, i) => Math.max(m, i.z), 0);
export const minZ = (d: BoardData) => d.items.reduce((m, i) => Math.min(m, i.z), 0);

export function updateItems(d: BoardData, ids: Iterable<string>, fn: (i: Item) => Item): BoardData {
  const set = new Set(ids);
  let changed = false;
  const items = d.items.map((i) => {
    if (!set.has(i.id)) return i;
    const n = fn(i);
    if (n !== i) changed = true;
    return n;
  });
  return changed ? { ...d, items } : d;
}

export function updateEdges(d: BoardData, ids: Iterable<string>, fn: (e: Edge) => Edge): BoardData {
  const set = new Set(ids);
  let changed = false;
  const edges = d.edges.map((e) => {
    if (!set.has(e.id)) return e;
    const n = fn(e);
    if (n !== e) changed = true;
    return n;
  });
  return changed ? { ...d, edges } : d;
}

/** Removes items and edges by id, plus any edge attached to a removed item. */
export function removeIds(d: BoardData, ids: Iterable<string>): BoardData {
  const set = new Set(ids);
  const items = d.items.filter((i) => !set.has(i.id));
  const gone = (end: Edge["from"]) => isAttached(end) && set.has(end.item);
  const edges = d.edges.filter((e) => !set.has(e.id) && !gone(e.from) && !gone(e.to));
  return items.length === d.items.length && edges.length === d.edges.length ? d : { ...d, items, edges };
}

/** Items inside the given frames (wholly within their bounds). */
export function frameContents(d: BoardData, frameIds: Iterable<string>): string[] {
  const frames = d.items.filter((i) => i.kind === "frame" && [...frameIds].includes(i.id));
  if (!frames.length) return [];
  return d.items.filter((i) => i.kind !== "frame" && frames.some((f) => inside(i, f))).map((i) => i.id);
}

/** Copies of items (new ids, offset) and the edges between them. */
export function cloneSelection(d: BoardData, ids: string[], dx: number, dy: number): { items: Item[]; edges: Edge[] } {
  const set = new Set(ids);
  const map = new Map<string, string>();
  let z = maxZ(d);
  const items = d.items
    .filter((i) => set.has(i.id))
    .sort((a, b) => a.z - b.z)
    .map((i) => {
      const id = newId();
      map.set(i.id, id);
      return { ...i, id, x: i.x + dx, y: i.y + dy, z: i.kind === "frame" ? i.z : ++z };
    });
  const edges = d.edges
    .filter((e) => set.has(e.id) || ((!isAttached(e.from) || map.has(e.from.item)) && (!isAttached(e.to) || map.has(e.to.item)) && (isAttached(e.from) || isAttached(e.to))))
    .filter((e) => (!isAttached(e.from) || map.has(e.from.item)) && (!isAttached(e.to) || map.has(e.to.item)))
    .map((e) => ({
      ...e,
      id: newId(),
      from: isAttached(e.from) ? { ...e.from, item: map.get(e.from.item)! } : { x: e.from.x + dx, y: e.from.y + dy },
      to: isAttached(e.to) ? { ...e.to, item: map.get(e.to.item)! } : { x: e.to.x + dx, y: e.to.y + dy },
    }));
  return { items, edges };
}

export function addContent(d: BoardData, items: Item[], edges: Edge[] = []): BoardData {
  return { ...d, items: [...d.items, ...items], edges: [...d.edges, ...edges] };
}
