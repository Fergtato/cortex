import { Meter } from "@cortex/ui";
import type { TaskProgress } from "../shared/integrations";
import "./integrations.css";

/** A step and its count; a determinate meter once the total is known. */
export function TaskMeter({ progress }: { progress: TaskProgress | null }) {
  const p = progress ?? { step: "Starting", done: 0, total: 0 };
  return (
    <div className="wl-task" aria-live="polite">
      <Meter value={p.total ? p.done : 0} max={p.total || 1} segments={40} tone="accent" label={p.step} valueLabel={p.total ? `${p.done.toLocaleString()} of ${p.total.toLocaleString()}` : p.done ? p.done.toLocaleString() : "…"} className={p.total ? undefined : "wl-task--busy"} />
    </div>
  );
}
