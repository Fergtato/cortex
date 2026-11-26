import { useRouter, type WidgetProps } from "@cortex/core";
import "./canvas.css";
import { boardPath, useBoards } from "./data";
import { Thumb } from "./thumb";

/* Canvas widgets for Home dashboards. */

export function RecentBoardsWidget({ widget }: WidgetProps) {
  const { navigate } = useRouter();
  const boards = useBoards();
  const limit = Number(widget.config.limit) || 4;
  if (boards.data && !boards.data.length) return <div className="dw-unconfigured">No boards yet.</div>;
  return (
    <div className="cv-w">
      <span className="cx-label">Boards</span>
      <div className="cv-w__list">
        {boards.data?.slice(0, limit).map((b) => (
          <button key={b.id} type="button" className="cv-w__item" onClick={() => navigate(boardPath(b.id))}>
            <span className="cv-w__thumb">
              <Thumb board={b} />
            </span>
            <span className="cv-w__title">{b.title}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
