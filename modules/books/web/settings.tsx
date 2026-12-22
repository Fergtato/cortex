import { useRef, type KeyboardEvent } from "react";
import { PageFrame } from "@cortex/core";
import { Grid, Panel } from "@cortex/ui";
import "./books.css";
import { hash, PALETTES, spineColour, usePalette, type SpinePalette } from "./palettes";

/*
 * Settings → Books. The spine palette for My library, as a radio group of
 * cards, each showing a short shelf drawn in that palette. Sample titles are
 * made up; "From cover" previews with stand-in cover colours.
 */

const SAMPLES = ["Lanterns", "North Road", "Quiet Rooms", "Salt and Iron", "Field Notes", "The Long Year", "Paper Birds", "Glasshouse", "Tidewater", "Small Hours", "Orchard", "Second Light"];
const SAMPLE_COVERS = ["#2b4c7e", "#c8553d", "#f2d0a4", "#588b8b", "#3c2f2f", "#e9c46a", "#7a5c99", "#d9d9d9", "#264653", "#a3b18a", "#bc4749", "#efe6dd"];
const HEIGHTS = [64, 72, 58, 76, 68, 62, 74, 60, 70, 66, 78, 63];
const WIDTHS = [12, 16, 10, 18, 14, 11, 15, 13, 17, 12, 14, 16];

function Preview({ palette }: { palette: SpinePalette }) {
  return (
    <div className="bk-swatch-shelf" aria-hidden>
      {SAMPLES.map((t, i) => {
        const c = spineColour(palette, hash(`OL${i + 1}W${t}`), SAMPLE_COVERS[i]);
        return (
          <span
            key={t}
            className="bk-swatch-spine"
            style={{ height: HEIGHTS[i], width: WIDTHS[i], ["--spine" as string]: c.bg, ...(c.ink ? { ["--spine-ink" as string]: c.ink } : {}) }}
          >
            <i />
          </span>
        );
      })}
    </div>
  );
}

export function BooksSettings() {
  const { palette, setPalette, loaded } = usePalette();
  const group = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = PALETTES[(i + step + PALETTES.length) % PALETTES.length];
    setPalette(next.id);
    group.current?.querySelector<HTMLElement>(`[data-id="${next.id}"]`)?.focus();
  };
  return (
    <PageFrame crumbs={["Settings", "Books"]} title="Books" subtitle="How My library looks.">
      <Grid>
        <Panel span={12} label="Spine colours" meta={PALETTES.find((p) => p.id === palette)?.label}>
          <div className="settings-stack">
            <p className="settings-muted">Each book keeps the same colour within a palette, picked from its title. Theme accent and Monochrome follow your theme.</p>
            <div ref={group} className="bk-palettes" role="radiogroup" aria-label="Spine colours">
              {PALETTES.map((p, i) => {
                const on = p.id === palette;
                return (
                  <button
                    key={p.id}
                    data-id={p.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    tabIndex={on ? 0 : -1}
                    disabled={!loaded}
                    className="bk-palette"
                    onClick={() => setPalette(p.id)}
                    onKeyDown={(e) => move(e, i)}
                  >
                    <Preview palette={p.id} />
                    <span className="bk-palette__text">
                      <span className="bk-palette__name">{p.label}</span>
                      <span className="bk-palette__hint">{p.hint}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {palette === "cover" && <p className="settings-muted">Cover colours are worked out in your browser the first time a shelf shows them. Books without a cover use Muted.</p>}
          </div>
        </Panel>
      </Grid>
    </PageFrame>
  );
}
