import { Panel, Toggle } from "@cortex/ui";
import { LIBRARY_SORTS, type GridSize } from "../shared/types";
import { GridSizeControl } from "./components";
import { usePrefs } from "./data";

/** Settings → Watchlist: how the library looks by default (poster size, sort, streaming marks). */
export function DisplayPanel() {
  const { prefs, setPrefs, loaded } = usePrefs();
  return (
    <Panel span={7} label="Library display">
      <div className="settings-stack">
        <div className="wl-setting">
          <span className="wl-setting__text">
            <span>Poster size</span>
            <span className="settings-muted">Every poster grid in Watchlist. Also on the library and list pages.</span>
          </span>
          <GridSizeControl value={(prefs.gridSize ?? "m") as GridSize} disabled={!loaded} onChange={(gridSize) => setPrefs({ gridSize })} />
        </div>
        <label className="wl-setting">
          <span className="wl-setting__text">
            <span>Default sort</span>
            <span className="settings-muted">How the library and lists open. Sorting on the page still overrides it.</span>
          </span>
          <select className="wl-select" value={prefs.defaultSort ?? "updated"} disabled={!loaded} onChange={(e) => setPrefs({ defaultSort: e.target.value })} aria-label="Default sort">
            {LIBRARY_SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <Toggle checked={!!prefs.streamBadges} disabled={!loaded} onChange={(v) => setPrefs({ streamBadges: v })} label="Mark posters in the library and lists with where they stream in your region" />
        <p className="settings-muted">Streaming data from JustWatch, via TMDB.</p>
      </div>
    </Panel>
  );
}
