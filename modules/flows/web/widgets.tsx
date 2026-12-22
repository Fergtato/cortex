import type { WidgetProps } from "@cortex/core";
import "./flows.css";
import { useRuns } from "./data";
import { RunList } from "./views";

/* Home widget: the latest flow runs, newest first. */
export function RecentRunsWidget(_: WidgetProps) {
  const q = useRuns({ limit: 6 });
  return <RunList runs={q.data} loading={q.isPending} empty="No runs yet." compact />;
}
