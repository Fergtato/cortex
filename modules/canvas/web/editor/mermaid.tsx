import { useEffect, useRef, useState } from "react";
import mermaid from "mermaid";
import { newId, useAiStatus } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import type { Color, Edge, Item, ShapeKind } from "../../shared/types";
import { canvasApi } from "../data";
import { facingSide, type Box } from "./geometry";

/*
 * Mermaid diagrams. Loaded only when a board has a diagram (its own chunk).
 * Strict security (no scripts, no click handlers). Colours and fonts come
 * from the Cortex theme in force where the board is drawn, and diagrams
 * redraw when the theme changes.
 */

const cache = new Map<string, { svg: string } | { error: string }>();
let queue: Promise<unknown> = Promise.resolve();
let seq = 0;

function themeVars(el: Element) {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  const bg = v("--bg-300", "#101012");
  return {
    dark: luminance(bg) < 0.4,
    vars: {
      background: bg,
      primaryColor: v("--bg-400", "#17171a"),
      primaryTextColor: v("--ink-100", "#ededea"),
      primaryBorderColor: v("--line-300", "#67676f"),
      secondaryColor: v("--bg-200", "#0a0a0b"),
      tertiaryColor: v("--bg-300", "#101012"),
      lineColor: v("--ink-300", "#84848b"),
      textColor: v("--ink-100", "#ededea"),
      mainBkg: v("--bg-400", "#17171a"),
      nodeBorder: v("--line-300", "#67676f"),
      clusterBkg: v("--bg-200", "#0a0a0b"),
      clusterBorder: v("--line-200", "#222226"),
      titleColor: v("--ink-100", "#ededea"),
      edgeLabelBackground: bg,
      noteBkgColor: v("--bg-400", "#17171a"),
      noteTextColor: v("--ink-100", "#ededea"),
      noteBorderColor: v("--line-300", "#67676f"),
      fontFamily: v("--font-sans", "system-ui, sans-serif"),
      fontSize: "14px",
    },
  };
}

function luminance(color: string): number {
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)?.[1];
  let r = 0, g = 0, b = 0;
  if (hex) {
    const full = hex.length === 3 ? hex.split("").map((c) => c + c).join("") : hex;
    [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
  } else {
    const m = color.match(/rgba?\(([^)]+)\)/);
    if (!m) return 0;
    [r, g, b] = m[1].split(/[ ,/]+/).map(Number);
  }
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

/** Renders one diagram at a time (Mermaid's config is global). */
function render(code: string, el: Element): Promise<{ svg: string } | { error: string }> {
  const t = themeVars(el);
  const key = `${JSON.stringify(t)}\n${code}`;
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const job = queue.then(async () => {
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: "base", darkMode: t.dark, themeVariables: t.vars, fontFamily: t.vars.fontFamily, flowchart: { htmlLabels: true } });
    try {
      const { svg } = await mermaid.render(`cv-mmd-${++seq}`, code);
      return { svg };
    } catch (e) {
      // Mermaid leaves its error graphic in the body; tidy it.
      document.getElementById(`dcv-mmd-${seq}`)?.remove();
      return { error: ((e as Error)?.message ?? "Couldn't draw this diagram").split("\n").slice(0, 4).join("\n") };
    }
  });
  queue = job.catch(() => {});
  return job.then((r) => {
    if (cache.size > 200) cache.delete(cache.keys().next().value!);
    cache.set(key, r);
    return r;
  });
}

/** Bumps when the theme (CSS variables on an ancestor's style) changes. */
function useThemeVersion(ref: React.RefObject<HTMLElement>) {
  const [v, setV] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const targets: Element[] = [document.documentElement];
    for (let p: Element | null = el.parentElement; p; p = p.parentElement) if ((p as HTMLElement).style?.getPropertyValue("--bg-000")) targets.push(p);
    const mo = new MutationObserver(() => setV((x) => x + 1));
    for (const t of targets) mo.observe(t, { attributes: true, attributeFilter: ["style", "class", "data-theme", "data-mode"] });
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onMq = () => setV((x) => x + 1);
    mq?.addEventListener?.("change", onMq);
    return () => {
      mo.disconnect();
      mq?.removeEventListener?.("change", onMq);
    };
  }, [ref]);
  return v;
}

export function MermaidView({ code }: { code: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [out, setOut] = useState<{ svg: string } | { error: string } | null>(null);
  const theme = useThemeVersion(ref);
  useEffect(() => {
    let live = true;
    if (!ref.current) return;
    if (!code.trim()) {
      setOut({ error: "Empty diagram. Double-click to write one." });
      return;
    }
    void render(code, ref.current).then((r) => live && setOut(r));
    return () => {
      live = false;
    };
  }, [code, theme]);
  return (
    <div ref={ref} className="cv-mermaid__out">
      {!out ? <span className="cv-media__empty">Drawing…</span> : "svg" in out ? <div className="cv-mermaid__svg" dangerouslySetInnerHTML={{ __html: out.svg }} /> : <pre className="cv-mermaid__error">{out.error}</pre>}
    </div>
  );
}

/* ------------------------------------------------------- to editable shapes */

const SHAPE_OF: Record<string, ShapeKind> = {
  square: "rect", rect: "rect", subroutine: "rect", odd: "rect",
  round: "rounded", stadium: "rounded",
  circle: "ellipse", doublecircle: "ellipse", ellipse: "ellipse",
  diamond: "diamond", hexagon: "hexagon", cylinder: "cylinder",
  lean_right: "parallelogram", lean_left: "parallelogram", trapezoid: "parallelogram", inv_trapezoid: "parallelogram",
};

/** Mermaid label markup to plain text. */
const plain = (t = "") =>
  t
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .trim();

/**
 * Turns a flowchart into board shapes and lines, keeping Mermaid's layout.
 * Positions are read from a hidden render; the nodes, labels and links come
 * from Mermaid's own parse. Returns boxes relative to the diagram's top left.
 */
export async function flowchartToShapes(code: string, host: Element): Promise<{ items: Item[]; edges: Edge[]; w: number; h: number } | { error: string }> {
  const out = await render(code, host);
  if ("error" in out) return { error: "Fix the diagram first: " + out.error };
  let diagram: Awaited<ReturnType<typeof mermaid.mermaidAPI.getDiagramFromText>>;
  try {
    diagram = await mermaid.mermaidAPI.getDiagramFromText(code);
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!/^flowchart/.test(diagram.type)) return { error: "Only flowcharts can be turned into shapes for now." };
  const db = diagram.db as unknown as {
    getVertices(): Map<string, { id: string; domId: string; text?: string; type?: string }>;
    getEdges(): { start: string; end: string; text: string; type?: string; stroke?: string }[];
    getSubGraphs(): { id: string; title: string; nodes: string[] }[];
  };

  // Lay the SVG out off screen at its natural size to measure the nodes.
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:-20000px;top:0;visibility:hidden;pointer-events:none";
  box.innerHTML = out.svg;
  (host.closest(".cv-wrap") ?? document.body).appendChild(box);
  try {
    const svg = box.querySelector("svg");
    if (!svg) return { error: "Couldn't read the diagram." };
    const vb = svg.viewBox.baseVal;
    if (vb?.width) {
      svg.style.maxWidth = "none";
      svg.setAttribute("width", String(vb.width));
      svg.setAttribute("height", String(vb.height));
    }
    const sr = svg.getBoundingClientRect();
    const k = vb?.width ? vb.width / sr.width : 1;
    const measure = (el: Element | null): Box | null => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      return { x: (r.left - sr.left) * k, y: (r.top - sr.top) * k, w: r.width * k, h: r.height * k };
    };
    const find = (id: string, domId?: string, cls = "node") => {
      const esc = CSS.escape(id);
      return (
        svg.querySelector(`g.${cls}[data-id="${esc}"]`) ??
        (domId ? svg.querySelector(`g.${cls}[id="${CSS.escape(domId)}"], g.${cls}[id$="-${CSS.escape(domId)}"]`) : null) ??
        svg.querySelector(`g.${cls}[id="${esc}"], g.${cls}[id$="-${esc}"]`)
      );
    };

    const items: Item[] = [];
    const ids = new Map<string, Item>();
    let z = 0;
    for (const v of db.getVertices().values()) {
      const b = measure(find(v.id, v.domId)?.querySelector(".label-container, rect, polygon, circle, ellipse, path") ?? find(v.id, v.domId));
      if (!b) continue;
      const shape = SHAPE_OF[v.type ?? "square"] ?? "rect";
      const fill: Color = shape === "diamond" ? "sand" : "info";
      const it: Item = { id: newId(), kind: "shape", shape, text: plain(v.text ?? v.id), x: Math.round(b.x), y: Math.round(b.y), w: Math.max(24, Math.round(b.w)), h: Math.max(24, Math.round(b.h)), z: ++z, fill, stroke: fill, dash: false, size: 14 };
      items.push(it);
      ids.set(v.id, it);
    }
    if (!items.length) return { error: "This flowchart has no boxes to turn into shapes." };

    const frames: Item[] = [];
    for (const sg of db.getSubGraphs()) {
      const members = sg.nodes.map((n) => ids.get(n)).filter(Boolean) as Item[];
      const measured = measure(find(sg.id, undefined, "cluster")?.querySelector("rect") ?? null);
      const b = measured ?? (members.length ? padBox(members) : null);
      if (!b) continue;
      frames.push({ id: newId(), kind: "frame", title: plain(sg.title || sg.id), x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), z: -100 + frames.length, color: "muted" });
    }

    const edges: Edge[] = [];
    for (const e of db.getEdges()) {
      const a = ids.get(e.start), b = ids.get(e.end);
      if (!a || !b || e.stroke === "invisible") continue;
      const t = e.type ?? "arrow_point";
      edges.push({
        id: newId(),
        from: { item: a.id, side: facingSide(a, { x: b.x + b.w / 2, y: b.y + b.h / 2 }) },
        to: { item: b.id, side: facingSide(b, { x: a.x + a.w / 2, y: a.y + a.h / 2 }) },
        route: "elbow",
        startArrow: t.startsWith("double_"),
        endArrow: !t.includes("open"),
        label: plain(e.text).slice(0, 500),
        color: "muted",
        dash: e.stroke === "dotted",
        width: e.stroke === "thick" ? 4 : 2,
      });
    }
    const all = [...frames, ...items];
    const x0 = Math.min(...all.map((i) => i.x)), y0 = Math.min(...all.map((i) => i.y));
    const w = Math.max(...all.map((i) => i.x + i.w)) - x0, h = Math.max(...all.map((i) => i.y + i.h)) - y0;
    return { items: all.map((i) => ({ ...i, x: i.x - x0, y: i.y - y0 })), edges, w, h };
  } finally {
    box.remove();
  }
}

function padBox(items: Box[]): Box {
  const x = Math.min(...items.map((i) => i.x)) - 24, y = Math.min(...items.map((i) => i.y)) - 40;
  return { x, y, w: Math.max(...items.map((i) => i.x + i.w)) + 24 - x, h: Math.max(...items.map((i) => i.y + i.h)) + 24 - y };
}

/* ------------------------------------------------------------------ panel */

export const TEMPLATES: { label: string; code: string }[] = [
  { label: "Flowchart", code: "flowchart TD\n  A[Start] --> B{Decision}\n  B -- Yes --> C[Do the thing]\n  B -- No --> D[Skip it]\n  C --> E[End]\n  D --> E" },
  { label: "Sequence", code: "sequenceDiagram\n  participant You\n  participant App\n  participant Server\n  You->>App: Click save\n  App->>Server: PUT /boards/1\n  Server-->>App: 200 OK\n  App-->>You: Saved" },
  { label: "Mind map", code: "mindmap\n  root((Project))\n    Goals\n      Launch\n      Learn\n    People\n      Team\n      Users\n    Risks\n      Time\n      Budget" },
  { label: "Class", code: "classDiagram\n  class Board {\n    +String title\n    +Item[] items\n    +save()\n  }\n  class Item {\n    +String id\n    +int x\n    +int y\n  }\n  Board \"1\" --> \"*\" Item" },
  { label: "Entity relationship", code: "erDiagram\n  PERSON ||--o{ BOARD : owns\n  BOARD ||--|{ ITEM : contains\n  ITEM }o--o{ ITEM : connects" },
  { label: "Gantt", code: "gantt\n  title Plan\n  dateFormat YYYY-MM-DD\n  section Build\n    Design   :a1, 2026-01-05, 7d\n    Build    :after a1, 14d\n  section Ship\n    Test     :2026-01-26, 5d\n    Release  :milestone, 2026-02-02, 0d" },
  { label: "State", code: "stateDiagram-v2\n  [*] --> Idea\n  Idea --> Planned\n  Planned --> Doing\n  Doing --> Done\n  Doing --> Planned : blocked\n  Done --> [*]" },
  { label: "Timeline", code: "timeline\n  title Year\n  Q1 : Plan : Hire\n  Q2 : Build\n  Q3 : Launch\n  Q4 : Review" },
];

/** Side panel for one diagram: code, templates, live parse check and "Write with AI". */
export function MermaidPanel({ code, onChange, onClose, onConvert }: { code: string; onChange: (code: string) => void; onClose: () => void; onConvert: () => void }) {
  const [text, setText] = useState(code);
  const [error, setError] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const ai = useAiStatus().data?.available;
  const abort = useRef<AbortController | null>(null);

  // Live parse check and update, debounced.
  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        await mermaid.parse(text);
        setError(null);
      } catch (e) {
        setError(((e as Error)?.message ?? "Can't read this").split("\n").slice(0, 3).join("\n"));
      }
      if (text !== code) onChange(text);
    }, 350);
    return () => clearTimeout(t);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => abort.current?.abort(), []);

  const write = async () => {
    if (!prompt.trim()) return;
    setBusy(true);
    setAiError(null);
    abort.current = new AbortController();
    try {
      const r = await canvasApi.aiMermaid(prompt, text, abort.current.signal);
      setText(r.code);
      setPrompt("");
    } catch (e) {
      if ((e as Error).name !== "AbortError") setAiError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="cv-panel cv-mmd-panel" data-ui onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <header className="cv-panel__head">
        <span className="cx-label">Mermaid diagram</span>
        <Button size="sm" variant="ghost" icon="x" aria-label="Close" onClick={onClose} />
      </header>
      {ai && (
        <div className="cv-mmd-ai">
          <textarea
            className="cv-mmd-ai__input"
            placeholder={text.trim() ? "Describe a change, e.g. add a step for review" : "Describe a diagram, e.g. how a pull request gets merged"}
            value={prompt}
            rows={2}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void write();
              }
            }}
          />
          <Button size="sm" variant="secondary" icon="sparkle" onClick={write} disabled={busy || prompt.trim().length < 3}>
            {busy ? "Writing…" : "Write with AI"}
          </Button>
          {aiError && <p className="cv-error">{aiError}</p>}
        </div>
      )}
      <label className="cv-mmd-templates">
        <span className="cx-label">Start from</span>
        <select
          className="cv-select"
          value=""
          onChange={(e) => {
            const t = TEMPLATES.find((x) => x.label === e.target.value);
            if (t) setText(t.code);
          }}
        >
          <option value="">Template…</option>
          {TEMPLATES.map((t) => (
            <option key={t.label}>{t.label}</option>
          ))}
        </select>
      </label>
      <textarea className="cv-mmd-code" value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} aria-label="Mermaid code" />
      {error ? (
        <pre className="cv-mermaid__error">{error}</pre>
      ) : (
        <p className="cv-muted cv-small">
          <Icon name="check" size={12} /> Diagram reads fine.{" "}
          <a href="https://mermaid.js.org/intro/syntax-reference.html" target="_blank" rel="noreferrer">
            Syntax
          </a>
        </p>
      )}
      {/^\s*(flowchart|graph)\b/.test(text) && (
        <Button size="sm" variant="secondary" icon="square" onClick={onConvert} disabled={!!error}>
          Turn into shapes
        </Button>
      )}
    </aside>
  );
}
