import { useMemo } from "react";
import { boolConf, numConf, oneOf, SettingSegmented, SettingSelect, SettingToggle, useFitRows, useRouter, useWidgetChrome, useWidgetSize, useWidgetTitle, WidgetEmpty, WidgetHeader, WidgetSkeleton, type WidgetProps } from "@cortex/core";
import { dateLocale, Button } from "@cortex/ui";
import "./canvas.css";
import "./widgets.css";
import { boardPath, useBoards } from "./data";
import { Thumb } from "./thumb";

/* Canvas widgets for Home dashboards: boards as thumbnails or a list, as many as fit. */

const ago = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m`;
  if (min < 1440) return `${Math.round(min / 60)}h`;
  if (min < 43_200) return `${Math.round(min / 1440)}d`;
  return new Date(iso).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" });
};

export function RecentBoardsWidget({ widget }: WidgetProps) {
  const { navigate } = useRouter();
  const { preview } = useWidgetChrome();
  const boards = useBoards();
  const layout = oneOf(widget.config, "layout", ["grid", "list"] as const);
  const sort = oneOf(widget.config, "sort", ["recent", "title"] as const);
  const favs = boolConf(widget.config, "favourites", false);
  const limit = numConf(widget.config, "max", 0, 0, 24);
  const { width, height } = useWidgetSize();
  const showHead = useWidgetTitle("x") !== null;
  const list = useMemo(() => {
    const all = (boards.data ?? []).filter((b) => !favs || b.favourite);
    return [...all].sort((a, b) => (sort === "title" ? a.title.localeCompare(b.title) : b.updatedAt.localeCompare(a.updatedAt)));
  }, [boards.data, favs, sort]);
  const rowsFit = useFitRows(32, 36, list.length, { fallback: 5 });
  if (!boards.data) return <WidgetSkeleton />;
  const open = (id: string) => !preview && navigate(boardPath(id));
  const header = <WidgetHeader title={favs ? "Favourite boards" : "Boards"} to="/canvas" meta={list.length || undefined} />;
  if (!list.length)
    return (
      <>
        {header}
        <WidgetEmpty
          icon="canvas"
          title={favs ? "No favourite boards" : "No boards yet"}
          hint={favs ? "Star a board in Canvas to pin it here." : "Whiteboards you make in Canvas appear here."}
          action={!favs && !preview && <Button size="sm" onClick={() => navigate("/canvas")}>Open Canvas</Button>}
        />
      </>
    );

  if (layout === "list" || height < 130) {
    const shown = list.slice(0, Math.min(rowsFit, limit || Infinity));
    return (
      <>
        {header}
        <div className="wg-rows">
          {shown.map((b) => (
            <button key={b.id} type="button" className="wg-row" onClick={() => open(b.id)}>
              <span className="cvw-mini">
                <Thumb board={b} />
              </span>
              <span className="wg-row__main">{b.title || "Untitled"}</span>
              <span className="wg-row__sub">{ago(b.updatedAt)}</span>
            </button>
          ))}
          {list.length > shown.length && <span className="wg-more">+{list.length - shown.length} more</span>}
        </div>
      </>
    );
  }

  // Thumbnails at 16:10 plus a title line: as many whole cards as fit.
  const availW = Math.max(0, (width || 400) - 32);
  const availH = Math.max(0, (height || 240) - (showHead ? 36 : 12) - 12);
  const cols = Math.max(1, Math.floor((availW + 8) / (140 + 8)));
  const cardW = (availW - 8 * (cols - 1)) / cols;
  const cardH = cardW / 1.6 + 22;
  const rows = Math.max(1, Math.floor((availH + 8) / (cardH + 8)));
  const fitCols = cardH > availH ? Math.max(1, Math.floor((availW + 8) / (((availH - 22) * 1.6) + 8))) : cols;
  const shown = list.slice(0, Math.min(fitCols * (cardH > availH ? 1 : rows), limit || Infinity));
  return (
    <>
      {header}
      <div className="cvw-grid" style={{ gridTemplateColumns: cardH > availH ? `repeat(${fitCols}, ${Math.max(60, (availH - 22) * 1.6)}px)` : `repeat(${cols}, minmax(0, 1fr))` }}>
        {shown.map((b) => (
          <button key={b.id} type="button" className="cvw-card" onClick={() => open(b.id)} title={b.title}>
            <span className="cvw-card__thumb">
              <Thumb board={b} />
            </span>
            <span className="cvw-card__title">{b.title || "Untitled"}</span>
          </button>
        ))}
      </div>
    </>
  );
}

export function RecentBoardsConfig({ widget, dash }: WidgetProps) {
  const set = (patch: Record<string, unknown>) => dash.patchWidget(widget.id, patch);
  return (
    <>
      <SettingSegmented label="Layout" value={oneOf(widget.config, "layout", ["grid", "list"] as const)} onChange={(v) => set({ layout: v })} options={[{ value: "grid", label: "Thumbnails" }, { value: "list", label: "List" }]} />
      <SettingSegmented label="Order" value={oneOf(widget.config, "sort", ["recent", "title"] as const)} onChange={(v) => set({ sort: v })} options={[{ value: "recent", label: "Recently edited" }, { value: "title", label: "Name" }]} />
      <SettingToggle label="Favourites only" checked={boolConf(widget.config, "favourites", false)} onChange={(v) => set({ favourites: v })} />
      <SettingSelect label="Show" value={String(numConf(widget.config, "max", 0, 0, 24))} onChange={(v) => set({ max: Number(v) })} options={[{ value: "0", label: "As many as fit" }, ...[2, 4, 6, 8].map((n) => ({ value: String(n), label: `Up to ${n}` }))]} />
    </>
  );
}
