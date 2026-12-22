import { useRouter, type WidgetProps } from "@cortex/core";
import "./flows.css";
import { useRuns } from "./data";
import { RunList } from "./views";

/* Home widget: the latest flow runs, newest first. */
export function RecentRunsWidget({ editing }: WidgetProps) {
  const q = useRuns({ limit: 8 });
  const { navigate } = useRouter();
  return (
    <div className="fl-w">
      <div className="fl-w__head">
        <span className="cx-label">Flow runs</span>
        {!editing && (
          <button type="button" className="fl-link fl-w__all" onClick={() => navigate("/flows/runs")}>
            All
          </button>
        )}
      </div>
      <div className="fl-w__body">
        <RunList runs={q.data} loading={q.isPending} empty="No runs yet." compact />
      </div>
    </div>
  );
}
