import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button, Icon, type IconName } from "@cortex/ui";
import { hasInput, nodeId, portsOf, type FlowEdge, type FlowGraph, type FlowNode, type NodeKind, type StepLog } from "../../shared/types";
import type { Catalog } from "../data";
import { KeyValues, ResultBadge } from "../editor";
import { actionItems, defaultParams, incomplete, LOGIC, stepMeta, StepSettings, summary, triggerItems } from "../steps";
import { PickButton, type PickItem } from "../ui";

/*
 * The advanced editor: cards on an infinite canvas joined by curved wires,
 * like Homey's advanced flows. HTML cards sit in a transformed world div,
 * wires in an SVG inside it. Drag a card to move it, drag from an output
 * port onto another card to wire them, drag the background to pan, wheel
 * to zoom. The panel on the right configures the selected card.
 */

const W = 236;
const H = 92;
const GRID = 8;
const MIN_Z = 0.25;
const MAX_Z = 2;

type Vp = { x: number; y: number; zoom: number };
type Sel = { kind: "node"; id: string } | { kind: "edge"; id: string } | null;
type Pt = { x: number; y: number };

const PORT_LABEL: Record<string, string> = { yes: "Yes", no: "No", error: "Error", next: "" };

/** Where a port sits, in world units. */
function portPos(n: FlowNode, port: string): Pt {
  if (port === "in") return { x: n.x, y: n.y + H / 2 };
  const ports = portsOf(n.kind);
  if (ports.length === 1) return { x: n.x + W, y: n.y + H / 2 };
  const i = ports.indexOf(port);
  return { x: n.x + W, y: n.y + (i === 0 ? 32 : 66) };
}

const wire = (a: Pt, b: Pt) => {
  const dx = Math.max(48, Math.abs(b.x - a.x) / 2);
  return `M${a.x} ${a.y} C${a.x + dx} ${a.y} ${b.x - dx} ${b.y} ${b.x} ${b.y}`;
};

const snap = (v: number) => Math.round(v / GRID) * GRID;

/** Whether `to` can already reach `from` (a new wire from → to would make a loop). */
function reaches(g: FlowGraph, start: string, target: string): boolean {
  const stack = [start];
  const seen = new Set<string>();
  while (stack.length) {
    const c = stack.pop()!;
    if (c === target) return true;
    if (seen.has(c)) continue;
    seen.add(c);
    for (const e of g.edges) if (e.from === c) stack.push(e.to);
  }
  return false;
}

function bounds(nodes: FlowNode[]) {
  if (!nodes.length) return null;
  const x1 = Math.min(...nodes.map((n) => n.x));
  const y1 = Math.min(...nodes.map((n) => n.y));
  const x2 = Math.max(...nodes.map((n) => n.x + W));
  const y2 = Math.max(...nodes.map((n) => n.y + H));
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

export interface CanvasProps {
  name: string;
  onName: (name: string) => void;
  graph: FlowGraph;
  onGraph: (g: FlowGraph) => void;
  cat: Catalog | undefined;
  tz: string;
  hookPath: string | null;
  onRegenerateHook?: () => void;
  results: Map<string, StepLog> | null;
  resultBar?: ReactNode;
}

export default function Canvas(p: CanvasProps) {
  const { graph, onGraph, cat, results } = p;
  const stage = useRef<HTMLDivElement>(null);
  const [vp, setVp] = useState<Vp>({ x: 80, y: 120, zoom: 1 });
  const [sel, setSel] = useState<Sel>(null);
  const [moving, setMoving] = useState<{ id: string; x: number; y: number } | null>(null);
  const [pending, setPending] = useState<{ from: string; port: string; to: Pt } | null>(null);
  const [panning, setPanning] = useState(false);
  const gesture = useRef<{ kind: "pan" | "node" | "wire"; sx: number; sy: number; ox: number; oy: number; id?: string; port?: string; moved: boolean } | null>(null);
  const touches = useRef(new Map<number, Pt>());
  const pinch = useRef<{ dist: number; zoom: number; world: Pt } | null>(null);
  const vpRef = useRef(vp);
  vpRef.current = vp;

  const nodes = useMemo(() => (moving ? graph.nodes.map((n) => (n.id === moving.id ? { ...n, x: moving.x, y: moving.y } : n)) : graph.nodes), [graph.nodes, moving]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const selected = sel?.kind === "node" ? byId.get(sel.id) : undefined;

  const toWorld = useCallback((cx: number, cy: number): Pt => {
    const r = stage.current!.getBoundingClientRect();
    const v = vpRef.current;
    return { x: (cx - r.left - v.x) / v.zoom, y: (cy - r.top - v.y) / v.zoom };
  }, []);

  const fit = useCallback(() => {
    const el = stage.current;
    const b = bounds(graph.nodes);
    if (!el) return;
    if (!b) return setVp({ x: 80, y: 120, zoom: 1 });
    const pad = 72;
    const want = Math.min((el.clientWidth - pad * 2) / b.w, (el.clientHeight - pad * 2) / b.h);
    const zoom = Math.min(1.1, Math.max(0.5, want));
    // Too big to fit legibly (a phone): start from the left, where the triggers are.
    const x = want < 0.5 ? 24 - b.x * zoom : el.clientWidth / 2 - (b.x + b.w / 2) * zoom;
    setVp({ zoom, x, y: el.clientHeight / 2 - (b.y + b.h / 2) * zoom });
  }, [graph.nodes]);
  // Fit once the stage has a size.
  const fitted = useRef(false);
  useLayoutEffect(() => {
    if (fitted.current || !stage.current?.clientWidth) return;
    fitted.current = true;
    fit();
  }, [fit]);

  const zoomAt = (cx: number, cy: number, factor: number) => {
    const r = stage.current!.getBoundingClientRect();
    setVp((v) => {
      const zoom = Math.min(MAX_Z, Math.max(MIN_Z, v.zoom * factor));
      const k = zoom / v.zoom;
      const sx = cx - r.left;
      const sy = cy - r.top;
      return { zoom, x: sx - (sx - v.x) * k, y: sy - (sy - v.y) * k };
    });
  };
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest(".fl-insp, .fl-tools, .fl-zoom, .fl-mini")) return;
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  /* ------------------------------------------------------------ editing */

  const patchNode = (id: string, patch: Partial<FlowNode>) => onGraph({ ...graph, nodes: graph.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) });
  const removeSel = useCallback(() => {
    if (!sel) return;
    if (sel.kind === "node") onGraph({ nodes: graph.nodes.filter((n) => n.id !== sel.id), edges: graph.edges.filter((e) => e.from !== sel.id && e.to !== sel.id) });
    else onGraph({ ...graph, edges: graph.edges.filter((e) => e.id !== sel.id) });
    setSel(null);
  }, [sel, graph, onGraph]);

  /** Adds a step: to the right of the selected card (wired to it) or in the middle of the view. */
  const add = (kind: NodeKind, type: string) => {
    const el = stage.current!;
    const from = selected && portsOf(selected.kind).length ? selected : undefined;
    const centre = { x: (el.clientWidth / 2 - vp.x) / vp.zoom - W / 2, y: (el.clientHeight / 2 - vp.y) / vp.zoom - H / 2 };
    let x = from ? from.x + W + 96 : centre.x;
    let y = from ? from.y : centre.y;
    // Step down past cards already there.
    while (graph.nodes.some((n) => Math.abs(n.x - x) < W && Math.abs(n.y - y) < H + 16)) y += H + 32;
    x = snap(x);
    y = snap(y);
    const n: FlowNode = { id: nodeId(), kind, type, params: defaultParams(kind, type, cat, graph), x, y };
    const edges = [...graph.edges];
    if (from && hasInput(kind)) {
      const used = new Set(graph.edges.filter((e) => e.from === from.id).map((e) => e.port));
      const port = portsOf(from.kind).find((pp) => pp !== "error" && !used.has(pp)) ?? portsOf(from.kind)[0];
      edges.push({ id: `e${nodeId()}`, from: from.id, port, to: n.id });
    }
    onGraph({ nodes: [...graph.nodes, n], edges });
    setSel({ kind: "node", id: n.id });
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, [contenteditable], .fl-pop")) return;
      if ((e.key === "Delete" || e.key === "Backspace") && sel) {
        e.preventDefault();
        removeSel();
      } else if (e.key === "Escape") setSel(null);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [sel, removeSel]);

  /* ----------------------------------------------------------- gestures */

  const capture = (id: number) => {
    try {
      stage.current!.setPointerCapture(id);
    } catch {
      /* the pointer is already gone */
    }
  };
  const pinchState = () => {
    const [a, b] = [...touches.current.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    return { dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), mid };
  };
  const onPointerDown = (e: React.PointerEvent) => {
    const t = e.target as HTMLElement;
    // Menus and pickers are portalled to <body>, but React still bubbles their
    // events here: capturing the pointer would steal their clicks.
    if (!stage.current?.contains(t)) return;
    if (e.button === 1 || e.button === 2) e.preventDefault();
    if (t.closest(".fl-insp, .fl-tools, .fl-zoom, .fl-mini, .fl-result")) return;
    if (e.pointerType === "touch") {
      touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.current.size === 2) {
        // Two fingers: pinch to zoom (and pan) about their midpoint; drop whatever the first finger began.
        const { dist, mid } = pinchState();
        pinch.current = { dist, zoom: vpRef.current.zoom, world: toWorld(mid.x, mid.y) };
        gesture.current = null;
        setMoving(null);
        setPending(null);
        setPanning(false);
        capture(e.pointerId);
        return;
      }
    }
    const port = t.closest<HTMLElement>("[data-port]");
    const card = t.closest<HTMLElement>("[data-node]");
    const edge = t.closest<SVGElement>("[data-edge]");
    capture(e.pointerId);
    if (port && e.button === 0) {
      const w = toWorld(e.clientX, e.clientY);
      gesture.current = { kind: "wire", sx: e.clientX, sy: e.clientY, ox: 0, oy: 0, id: port.dataset.node, port: port.dataset.port, moved: false };
      setPending({ from: port.dataset.node!, port: port.dataset.port!, to: w });
      return;
    }
    if (card && e.button === 0) {
      const n = byId.get(card.dataset.node!)!;
      setSel({ kind: "node", id: n.id });
      gesture.current = { kind: "node", sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, id: n.id, moved: false };
      return;
    }
    if (edge && e.button === 0) {
      setSel({ kind: "edge", id: edge.dataset.edge! });
      gesture.current = null;
      return;
    }
    gesture.current = { kind: "pan", sx: e.clientX, sy: e.clientY, ox: vp.x, oy: vp.y, moved: false };
    setPanning(true);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch.current && touches.current.size >= 2) {
      const { dist, mid } = pinchState();
      const p0 = pinch.current;
      const r = stage.current!.getBoundingClientRect();
      const zoom = Math.min(MAX_Z, Math.max(MIN_Z, (p0.zoom * dist) / p0.dist));
      setVp({ zoom, x: mid.x - r.left - p0.world.x * zoom, y: mid.y - r.top - p0.world.y * zoom });
      return;
    }
    const g = gesture.current;
    if (!g) return;
    const dx = e.clientX - g.sx;
    const dy = e.clientY - g.sy;
    if (!g.moved && Math.hypot(dx, dy) < 3) return;
    g.moved = true;
    if (g.kind === "pan") setVp((v) => ({ ...v, x: g.ox + dx, y: g.oy + dy }));
    else if (g.kind === "node") setMoving({ id: g.id!, x: snap(g.ox + dx / vp.zoom), y: snap(g.oy + dy / vp.zoom) });
    else setPending((pp) => (pp ? { ...pp, to: toWorld(e.clientX, e.clientY) } : pp));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    if (pinch.current) {
      if (touches.current.size < 2) pinch.current = null;
      return;
    }
    const g = gesture.current;
    gesture.current = null;
    setPanning(false);
    if (!g) return;
    if (g.kind === "pan" && !g.moved) setSel(null);
    if (g.kind === "node" && moving) {
      if (moving.x !== g.ox || moving.y !== g.oy) patchNode(moving.id, { x: moving.x, y: moving.y });
      setMoving(null);
    }
    if (g.kind === "wire" && pending) {
      const w = toWorld(e.clientX, e.clientY);
      const target = nodes.find((n) => n.id !== pending.from && hasInput(n.kind) && w.x >= n.x - 16 && w.x <= n.x + W && w.y >= n.y - 8 && w.y <= n.y + H + 8);
      if (target && !graph.edges.some((x) => x.from === pending.from && x.port === pending.port && x.to === target.id) && !reaches(graph, target.id, pending.from)) {
        const edge: FlowEdge = { id: `e${nodeId()}`, from: pending.from, port: pending.port, to: target.id };
        onGraph({ ...graph, edges: [...graph.edges, edge] });
      }
      setPending(null);
    }
  };

  /* ------------------------------------------------------------- render */

  const hot = (e: FlowEdge) => {
    const a = results?.get(e.from);
    const b = results?.get(e.to);
    if (!a || !b) return false;
    if (a.kind === "condition") return a.port === e.port;
    if (a.status === "error") return e.port === "error";
    return e.port !== "error";
  };
  const logicItems: PickItem[] = LOGIC.map((l) => ({ id: l.kind, label: l.label, description: l.description, icon: l.icon }));
  const empty = !graph.nodes.length;

  return (
    <div className="fl-adv">
      <div
        ref={stage}
        className={`fl-stage${panning ? " is-panning" : ""}`}
        style={{ backgroundPosition: `${vp.x}px ${vp.y}px`, backgroundSize: `${(vp.zoom < 0.6 ? 32 : 16) * vp.zoom}px ${(vp.zoom < 0.6 ? 32 : 16) * vp.zoom}px` }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(e) => {
          if (stage.current?.contains(e.target as Node)) e.preventDefault();
        }}
      >
        <div className="fl-world" style={{ transform: `translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom})` }}>
          <svg className="fl-wires" width="1" height="1" aria-hidden>
            {graph.edges.map((e) => {
              const a = byId.get(e.from);
              const b = byId.get(e.to);
              if (!a || !b) return null;
              const d = wire(portPos(a, e.port), portPos(b, "in"));
              const on = sel?.kind === "edge" && sel.id === e.id;
              return (
                <g key={e.id} data-edge={e.id} className={`fl-wire fl-wire--${e.port}${on ? " is-sel" : ""}${hot(e) ? " is-hot" : ""}`}>
                  <path d={d} className="fl-wire__hit" />
                  <path d={d} className="fl-wire__line" />
                </g>
              );
            })}
            {pending && byId.get(pending.from) && <path className="fl-wire__line fl-wire--pending" d={wire(portPos(byId.get(pending.from)!, pending.port), pending.to)} />}
          </svg>
          {nodes.map((n) => (
            <NodeCard key={n.id} node={n} cat={cat} selected={sel?.kind === "node" && sel.id === n.id} result={results?.get(n.id)} dimmed={!!results && !results.has(n.id)} wiring={!!pending} />
          ))}
        </div>

        {empty && (
          <div className="fl-empty-stage">
            <Icon name="flow" size={22} />
            <strong>Start with a trigger</strong>
            <span>Add a When card, then wire conditions and actions after it.</span>
          </div>
        )}

        <div className="fl-tools" role="toolbar" aria-label="Add a step">
          <PickButton items={triggerItems(cat)} onPick={(t) => add("trigger", t)} className="fl-tool" placeholder="Find a trigger" title="Add a trigger">
            <Icon name="bolt" size={14} />
            When
          </PickButton>
          <PickButton items={logicItems} onPick={(k) => add(k as NodeKind, LOGIC.find((l) => l.kind === k)!.type)} className="fl-tool" placeholder="Find logic" title="Add logic" width={300}>
            <Icon name="shuffle" size={14} />
            Logic
          </PickButton>
          <PickButton items={actionItems(cat)} onPick={(a) => add("action", a)} className="fl-tool" placeholder="Find an action" title="Add an action">
            <Icon name="play" size={14} />
            Then
          </PickButton>
        </div>

        <div className="fl-zoom" role="group" aria-label="Zoom">
          <Button size="sm" variant="ghost" icon="minus" aria-label="Zoom out" onClick={() => zoomAt(stage.current!.getBoundingClientRect().left + stage.current!.clientWidth / 2, stage.current!.getBoundingClientRect().top + stage.current!.clientHeight / 2, 1 / 1.2)} />
          <span className="fl-zoom__pct">{Math.round(vp.zoom * 100)}%</span>
          <Button size="sm" variant="ghost" icon="plus" aria-label="Zoom in" onClick={() => zoomAt(stage.current!.getBoundingClientRect().left + stage.current!.clientWidth / 2, stage.current!.getBoundingClientRect().top + stage.current!.clientHeight / 2, 1.2)} />
          <Button size="sm" variant="ghost" icon="fit" aria-label="Fit to screen" onClick={fit} />
        </div>

        {graph.nodes.length > 2 && <Minimap nodes={nodes} vp={vp} stage={stage} onCentre={(pt) => setVp((v) => ({ ...v, x: stage.current!.clientWidth / 2 - pt.x * v.zoom, y: stage.current!.clientHeight / 2 - pt.y * v.zoom }))} />}
      </div>

      <aside className="fl-insp" aria-label="Step settings">
        {p.resultBar}
        {selected ? (
          <Inspector node={selected} p={p} onParams={(params) => patchNode(selected.id, { params })} onRemove={removeSel} />
        ) : sel?.kind === "edge" ? (
          <div className="fl-insp__body">
            <span className="cx-label">Wire</span>
            <p className="fl-help">Runs the next card when this one finishes{graph.edges.find((e) => e.id === sel.id)?.port === "error" ? " with an error" : ""}.</p>
            <Button size="sm" variant="ghost" icon="trash" onClick={removeSel}>
              Remove wire
            </Button>
          </div>
        ) : (
          <div className="fl-insp__body">
            <label className="fl-field">
              <span className="fl-field__label">Name</span>
              <input className="fl-native fl-native--wide" value={p.name} onChange={(e) => p.onName(e.target.value.slice(0, 120))} onBlur={(e) => !e.target.value.trim() && p.onName("Untitled flow")} />
            </label>
            <div className="fl-howto">
              <span className="cx-label">How it works</span>
              <ul>
                <li>Add cards from the toolbar. With a card selected, a new card is wired after it.</li>
                <li>Drag from a port on the right of a card onto another card to wire them.</li>
                <li>Conditions continue on yes or no; an action's error port catches failures.</li>
                <li>Drag the background to pan; scroll or pinch to zoom. Delete removes the selection.</li>
              </ul>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

function NodeCard({ node, cat, selected, result, dimmed, wiring }: { node: FlowNode; cat: Catalog | undefined; selected: boolean; result?: StepLog; dimmed: boolean; wiring: boolean }) {
  const meta = stepMeta(node, cat);
  const missing = incomplete(node, cat);
  const ports = portsOf(node.kind);
  return (
    <div className={`fl-node fl-node--${node.kind}${ports.some((pp) => PORT_LABEL[pp]) ? " has-labels" : ""}${selected ? " is-sel" : ""}${dimmed ? " is-dim" : ""}${wiring && hasInput(node.kind) ? " is-target" : ""}`} data-node={node.id} style={{ transform: `translate(${node.x}px, ${node.y}px)`, width: W, height: H }}>
      {hasInput(node.kind) && <span className="fl-port fl-port--in" aria-hidden style={{ top: H / 2 }} />}
      <div className="fl-node__head">
        <span className={`fl-tile fl-tile--${node.kind}`}>
          <Icon name={meta.icon as IconName} size={14} />
        </span>
        <span className="fl-node__titles">
          <span className="fl-node__role">
            {meta.role} · {meta.app}
          </span>
          <strong className="fl-node__title">{meta.label}</strong>
        </span>
        {!result && missing ? <span className="fl-node__warn" title={missing}><Icon name="flag" size={12} /></span> : null}
      </div>
      {result && (
        <span className="fl-node__result">
          <ResultBadge step={result} />
        </span>
      )}
      <p className="fl-node__sum" title={summary(node, cat)}>
        {summary(node, cat) || " "}
      </p>
      {ports.map((port) => {
        const pos = portPos({ ...node, x: 0, y: 0 }, port);
        return (
          <span key={port} className={`fl-port fl-port--out fl-port--${port}`} data-port={port} data-node={node.id} style={{ top: pos.y }} title={PORT_LABEL[port] ? `${PORT_LABEL[port]}: drag to wire` : "Drag to wire"}>
            {PORT_LABEL[port] && <span className="fl-port__label">{PORT_LABEL[port]}</span>}
          </span>
        );
      })}
    </div>
  );
}

function Inspector({ node, p, onParams, onRemove }: { node: FlowNode; p: CanvasProps; onParams: (params: Record<string, unknown>) => void; onRemove: () => void }) {
  const meta = stepMeta(node, p.cat);
  const result = p.results?.get(node.id);
  return (
    <div className="fl-insp__body">
      <div className="fl-insp__head">
        <span className={`fl-tile fl-tile--${node.kind}`}>
          <Icon name={meta.icon as IconName} size={15} />
        </span>
        <span className="fl-card__title">
          <strong>{meta.label}</strong>
          <span>
            {meta.role} · {meta.app}
          </span>
        </span>
        <Button size="sm" variant="ghost" icon="trash" aria-label="Delete step" onClick={onRemove} />
      </div>
      <StepSettings node={node} graph={p.graph} cat={p.cat} tz={p.tz} hookPath={p.hookPath} onParams={onParams} onRegenerateHook={p.onRegenerateHook} />
      {result && (
        <div className="fl-insp__result">
          <div className="fl-insp__resulthead">
            <span className="cx-label">Last test</span>
            <ResultBadge step={result} />
          </div>
          {result.error && <p className="fl-card__error">{result.error}</p>}
          {result.input !== undefined && (
            <>
              <span className="fl-field__label">Input</span>
              <KeyValues value={result.input} />
            </>
          )}
          {result.output !== undefined && (
            <>
              <span className="fl-field__label">Output</span>
              <KeyValues value={result.output} />
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Minimap({ nodes, vp, stage, onCentre }: { nodes: FlowNode[]; vp: Vp; stage: React.RefObject<HTMLDivElement>; onCentre: (p: Pt) => void }) {
  const MW = 168;
  const MH = 104;
  const el = stage.current;
  const b = bounds(nodes);
  if (!b || !el) return null;
  const view = { x: -vp.x / vp.zoom, y: -vp.y / vp.zoom, w: el.clientWidth / vp.zoom, h: el.clientHeight / vp.zoom };
  const x1 = Math.min(b.x, view.x) - 40;
  const y1 = Math.min(b.y, view.y) - 40;
  const x2 = Math.max(b.x + b.w, view.x + view.w) + 40;
  const y2 = Math.max(b.y + b.h, view.y + view.h) + 40;
  const k = Math.min(MW / (x2 - x1), MH / (y2 - y1));
  return (
    <svg
      className="fl-mini"
      width={MW}
      height={MH}
      role="img"
      aria-label="Overview"
      onPointerDown={(e) => {
        const r = (e.currentTarget as SVGElement).getBoundingClientRect();
        onCentre({ x: x1 + (e.clientX - r.left) / k, y: y1 + (e.clientY - r.top) / k });
      }}
    >
      {nodes.map((n) => (
        <rect key={n.id} className={`fl-mini__node fl-mini__node--${n.kind}`} x={(n.x - x1) * k} y={(n.y - y1) * k} width={W * k} height={H * k} rx={1.5} />
      ))}
      <rect className="fl-mini__view" x={(view.x - x1) * k} y={(view.y - y1) * k} width={view.w * k} height={view.h * k} rx={2} />
    </svg>
  );
}
