import type { ReactNode } from "react";
import type { GridSize, MediaSummary } from "../shared/types";
import { StreamCorner } from "./availability";
import { GridSizeControl } from "./components";
import { useAvailability, usePrefs } from "./data";

/*
 * Controls shared by the library and list pages: the "Streaming" filter,
 * streaming marks on posters, a sort menu and the poster size.
 */

export type StreamFilter = "all" | "on" | "off";

/**
 * Filters titles by whether they stream in the person's region, and gives
 * the corner mark for posters when the person shows streaming marks.
 * Nothing is fetched unless one of the two is in use.
 */
export function useStreaming(items: MediaSummary[], filter: StreamFilter) {
  const { prefs } = usePrefs();
  const enabled = filter !== "all" || !!prefs.streamBadges;
  const av = useAvailability(items, enabled);
  const keyOf = (m: MediaSummary) => `${m.mediaType}:${m.id}`;
  const shown =
    filter === "all"
      ? items
      : items.filter((m) => {
          const a = av.map.get(keyOf(m));
          if (!a) return false;
          return filter === "on" ? a.stream.length > 0 : a.stream.length === 0;
        });
  const corner = prefs.streamBadges && av.map.size ? (m: MediaSummary): ReactNode => <StreamCorner a={av.map.get(keyOf(m))} region={av.region} /> : undefined;
  return { items: shown, corner, region: av.region, loading: filter !== "all" && !av.ready };
}

export function StreamFilterSelect({ value, onChange, region }: { value: StreamFilter; onChange: (v: StreamFilter) => void; region: string }) {
  const where = region ? ` in ${region}` : "";
  return (
    <label className="wl-tool">
      <span className="cx-label">Streaming</span>
      <select className="wl-select" value={value} onChange={(e) => onChange(e.target.value as StreamFilter)} aria-label="Streaming">
        <option value="all">All titles</option>
        <option value="on">Streaming{where}</option>
        <option value="off">Not streaming{where}</option>
      </select>
    </label>
  );
}

export function SortSelect({ value, options, onChange }: { value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <label className="wl-tool">
      <span className="cx-label">Sort</span>
      <select className="wl-select" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Sort">
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Poster size, saved in the person's prefs (so every grid follows). */
export function GridSizePref() {
  const { prefs, setPrefs, loaded } = usePrefs();
  return <GridSizeControl value={(prefs.gridSize ?? "m") as GridSize} disabled={!loaded} onChange={(gridSize) => setPrefs({ gridSize })} />;
}
