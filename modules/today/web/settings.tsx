import { PageFrame, useSettings } from "@cortex/core";
import { Grid, Panel, Toggle } from "@cortex/ui";
import { DEFAULT_HIDDEN, TODAY_SOURCES } from "../shared/types";
import { useTodayPrefs } from "./data";

/** Settings → Today: which apps' things show on the page. */
export function TodaySettings() {
  const { settings } = useSettings();
  const { prefs, setPrefs, loaded } = useTodayPrefs();
  const hidden = prefs.hidden ?? DEFAULT_HIDDEN;
  const installed = TODAY_SOURCES.filter((s) => !settings.disabledModules.includes(s.id));
  const set = (id: string, on: boolean) => setPrefs({ hidden: on ? hidden.filter((h) => h !== id) : [...new Set([...hidden, id])] });
  return (
    <PageFrame crumbs={["Settings", "Today"]} title="Today" subtitle="What shows on the Today page.">
      <Grid>
        <Panel span={7} label="Show">
          <div className="settings-stack">
            {installed.map((s) => (
              <Toggle key={s.id} checked={!hidden.includes(s.id)} disabled={!loaded} onChange={(v) => set(s.id, v)} label={s.label} />
            ))}
            <p className="settings-muted">Overdue to-dos come from Lists and show while Lists does.</p>
          </div>
        </Panel>
      </Grid>
    </PageFrame>
  );
}
