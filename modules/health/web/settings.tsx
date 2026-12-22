import { PageFrame } from "@cortex/core";
import { Grid, Panel, Segmented, Toggle } from "@cortex/ui";
import "./health.css";
import { NumberInput } from "./components";
import { usePrefs } from "./data";

/** Settings → Health: units, week start, workout and nutrition defaults. */
export function HealthSettings() {
  const { prefs, setPrefs, loaded } = usePrefs();
  const set = (p: Parameters<typeof setPrefs>[0]) => loaded && setPrefs(p);
  return (
    <PageFrame crumbs={["Settings", "Health"]} title="Health" subtitle="Units, your week, workout timers and nutrition targets.">
      <Grid>
        <Panel span={6} label="General">
          <div className="hl-settings">
            <div className="hl-setting">
              <span className="hl-setting__text">
                <span>Weight unit</span>
                <span className="hl-muted">Weights are stored in kilograms and shown in this unit.</span>
              </span>
              <Segmented size="sm" aria-label="Weight unit" value={prefs.units} onChange={(v) => set({ units: v as "kg" | "lb" })} options={[{ value: "kg", label: "kg" }, { value: "lb", label: "lb" }]} />
            </div>
            <div className="hl-setting">
              <span className="hl-setting__text">
                <span>Week starts on</span>
                <span className="hl-muted">For weekly targets, streaks and charts.</span>
              </span>
              <Segmented size="sm" aria-label="Week starts on" value={String(prefs.weekStart)} onChange={(v) => set({ weekStart: v === "0" ? 0 : 1 })} options={[{ value: "1", label: "Monday" }, { value: "0", label: "Sunday" }]} />
            </div>
          </div>
        </Panel>
        <Panel span={6} label="Workouts">
          <div className="hl-settings">
            <div className="hl-setting">
              <span className="hl-setting__text">
                <span>Weekly target</span>
                <span className="hl-muted">Active days a week the habit tracker aims for.</span>
              </span>
              <NumberInput stepper min={1} max={7} value={prefs.weeklyTarget} onChange={(v) => v && set({ weeklyTarget: v })} label="Weekly target" suffix="days" />
            </div>
            <div className="hl-setting">
              <span className="hl-setting__text">
                <span>Default rest</span>
                <span className="hl-muted">Between sets, for new exercises in a workout.</span>
              </span>
              <NumberInput stepper step={15} min={0} max={600} value={prefs.restSec} onChange={(v) => set({ restSec: v ?? 0 })} label="Default rest" suffix="s" />
            </div>
            <Toggle checked={prefs.sound} onChange={(v) => set({ sound: v })} label="Timer sounds" />
            <Toggle checked={prefs.vibrate} onChange={(v) => set({ vibrate: v })} label="Vibrate on phones" />
          </div>
        </Panel>
        <Panel span={6} label="Nutrition">
          <div className="hl-settings">
            <div className="hl-setting">
              <span className="hl-setting__text">
                <span>Daily calories</span>
              </span>
              <NumberInput stepper step={50} min={500} max={10000} value={prefs.kcalTarget} onChange={(v) => v && set({ kcalTarget: v })} label="Daily calories" suffix="kcal" />
            </div>
            {(
              [
                ["proteinTarget", "Protein"],
                ["carbsTarget", "Carbs"],
                ["fatTarget", "Fat"],
              ] as const
            ).map(([k, label]) => (
              <div key={k} className="hl-setting">
                <span className="hl-setting__text">
                  <span>{label}</span>
                  <span className="hl-muted">Optional daily target.</span>
                </span>
                <NumberInput step={5} max={1000} value={prefs[k]} onChange={(v) => set({ [k]: v })} label={`${label} target`} suffix="g" placeholder="—" />
              </div>
            ))}
          </div>
        </Panel>
      </Grid>
    </PageFrame>
  );
}
