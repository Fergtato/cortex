import { useRouter, type EmbedProps } from "@cortex/core";
import { Button, dateLocale } from "@cortex/ui";
import "./canvas.css";
import { boardPath, useBoards } from "./data";
import { Thumb } from "./thumb";

/* A board as a thumbnail card in another app: the "canvas.thumb" embed, attrs `{ boardId }`. */

const edited = (iso: string) => new Date(iso).toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: "numeric" });

export function BoardThumbEmbed({ attrs, remove }: EmbedProps) {
  const { navigate } = useRouter();
  const boards = useBoards();
  const id = typeof attrs.boardId === "string" ? attrs.boardId : "";
  const board = boards.data?.find((b) => b.id === id);
  if (!boards.data) return <div className="cv-card--skeleton cv-embed" />;
  if (!board)
    return (
      <div className="cv-embed cv-embed--gone">
        <span>This board was deleted.</span>
        <Button size="sm" variant="ghost" onClick={remove}>
          Unlink
        </Button>
      </div>
    );
  return (
    <div className="cv-card cv-embed">
      <button type="button" className="cv-card__hit" onClick={() => navigate(boardPath(board.id))} aria-label={`Open ${board.title}`}>
        <Thumb board={board} />
      </button>
      <div className="cv-embed__meta">
        <span className="cv-embed__title">{board.title}</span>
        <span className="cv-muted cv-small">Edited {edited(board.updatedAt)}</span>
      </div>
    </div>
  );
}
