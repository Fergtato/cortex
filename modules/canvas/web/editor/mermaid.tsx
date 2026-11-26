import { useEffect, useRef, useState } from "react";
import mermaid from "mermaid";
import { useAiStatus } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import { canvasApi } from "../data";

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
export function MermaidPanel({ code, onChange, onClose }: { code: string; onChange: (code: string) => void; onClose: () => void }) {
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
    </aside>
  );
}
