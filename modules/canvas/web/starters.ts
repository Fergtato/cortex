import { newId } from "@cortex/core";
import { emptyBoard, type BoardData, type Color, type Edge, type Item, type ShapeKind } from "../shared/types";

/* Starter boards offered when making a new one. */

export type Starter = "blank" | "mindmap" | "flowchart" | "retro";

export const STARTERS: { id: Starter; label: string; hint: string }[] = [
  { id: "blank", label: "Blank", hint: "An empty board" },
  { id: "mindmap", label: "Mind map", hint: "One idea, branching out" },
  { id: "flowchart", label: "Flowchart", hint: "Steps, a decision, an end" },
  { id: "retro", label: "Retro", hint: "Went well, to improve, actions" },
];

let z = 0;
const shape = (shape: ShapeKind, text: string, x: number, y: number, w: number, h: number, fill: Color = "info"): Extract<Item, { kind: "shape" }> => ({ id: newId(), kind: "shape", shape, text, x, y, w, h, z: ++z, fill, stroke: fill, dash: false, size: 16 });
const link = (a: Item, b: Item, route: Edge["route"], label = ""): Edge => ({ id: newId(), from: { item: a.id }, to: { item: b.id }, route, startArrow: false, endArrow: true, label, color: "muted", dash: false, width: 2 });
const note = (text: string, x: number, y: number, color: Color): Item => ({ id: newId(), kind: "note", text, x, y, w: 180, h: 140, z: ++z, color, size: 16 });

export function starterData(s: Starter): BoardData {
  const d = emptyBoard();
  z = 0;
  if (s === "mindmap") {
    const root = shape("ellipse", "Main idea", -120, -60, 240, 120, "accent");
    root.size = 20;
    const branches = ["Goals", "People", "Questions", "Next steps", "Risks", "Resources"].map((t, i) => {
      const a = (i / 6) * Math.PI * 2 - Math.PI / 2;
      return shape("rounded", t, Math.cos(a) * 380 - 80, Math.sin(a) * 240 - 32, 160, 64, "info");
    });
    d.items = [root, ...branches];
    d.edges = branches.map((b) => ({ ...link(root, b, "curve"), endArrow: false }));
  } else if (s === "flowchart") {
    const start = shape("rounded", "Start", -80, -300, 160, 60, "positive");
    const step = shape("rect", "Do something", -100, -180, 200, 80);
    const decide = shape("diamond", "Did it work?", -100, -40, 200, 140, "sand");
    const yes = shape("rect", "Carry on", -100, 160, 200, 80);
    const no = shape("rect", "Try again", 220, -10, 180, 80, "negative");
    const end = shape("rounded", "End", -80, 300, 160, 60, "positive");
    d.items = [start, step, decide, yes, no, end];
    d.edges = [link(start, step, "elbow"), link(step, decide, "elbow"), link(decide, yes, "elbow", "Yes"), link(decide, no, "elbow", "No"), link(no, step, "elbow"), link(yes, end, "elbow")];
  } else if (s === "retro") {
    const cols: [string, Color][] = [["Went well", "positive"], ["To improve", "negative"], ["Actions", "info"]];
    d.items = cols.flatMap(([title, color], i) => {
      const x = -660 + i * 460;
      const frame: Item = { id: newId(), kind: "frame", title, x, y: -300, w: 420, h: 600, z: -10 + i, color };
      return [frame, note("Add a note", x + 30, -240, color === "info" ? "blue" : color)];
    });
  }
  return d;
}
