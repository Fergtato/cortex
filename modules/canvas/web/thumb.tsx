import type { BoardSummary } from "../shared/types";

/* A board's thumbnail, drawn from its outline (no images rendered). */

const FILL: Record<string, string> = {
  ink: "var(--ink-100)",
  muted: "var(--ink-300)",
  accent: "var(--accent)",
  positive: "var(--positive)",
  negative: "var(--negative)",
  info: "var(--info)",
  blue: "var(--data-3)",
  sand: "var(--data-4)",
  image: "var(--ink-300)",
  link: "var(--info)",
  mermaid: "var(--data-3)",
};

export function Thumb({ board }: { board: BoardSummary }) {
  const shapes = board.preview;
  if (!shapes.length) return <svg className="cv-thumb" viewBox="0 0 160 100" aria-hidden />;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const s of shapes) {
    x1 = Math.min(x1, s.x);
    y1 = Math.min(y1, s.y);
    x2 = Math.max(x2, s.x + s.w);
    y2 = Math.max(y2, s.y + s.h);
  }
  const w = Math.max(1, x2 - x1), h = Math.max(1, y2 - y1);
  const pad = Math.max(w, h) * 0.08;
  // Keep a 16:10 frame so cards line up.
  let vw = w + pad * 2, vh = h + pad * 2;
  if (vw / vh > 1.6) vh = vw / 1.6;
  else vw = vh * 1.6;
  const vx = x1 + w / 2 - vw / 2, vy = y1 + h / 2 - vh / 2;
  const sw = vw / 200;
  return (
    <svg className="cv-thumb" viewBox={`${vx} ${vy} ${vw} ${vh}`} preserveAspectRatio="xMidYMid meet" aria-hidden>
      {shapes.map((s, i) =>
        s.kind === "frame" ? (
          <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} style={{ fill: "none", stroke: FILL[s.color] ?? FILL.muted }} strokeWidth={sw} strokeDasharray={`${sw * 4} ${sw * 3}`} opacity={0.6} />
        ) : s.kind === "text" || s.kind === "draw" ? (
          <rect key={i} x={s.x} y={s.y + s.h * 0.3} width={s.w * 0.8} height={Math.max(sw * 2, s.h * 0.35)} style={{ fill: FILL[s.color] ?? FILL.muted }} opacity={0.55} rx={sw} />
        ) : (
          <rect key={i} x={s.x} y={s.y} width={s.w} height={s.h} rx={s.kind === "note" ? 0 : sw * 3} style={{ fill: FILL[s.color] ?? FILL.muted }} opacity={s.kind === "note" ? 0.55 : 0.35} />
        ),
      )}
      {board.lines.map((l, i) => (
        <line key={`l${i}`} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} style={{ stroke: "var(--ink-300)" }} strokeWidth={sw} opacity={0.7} />
      ))}
    </svg>
  );
}
