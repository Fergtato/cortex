import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame } from "@cortex/core";
import { Badge, Button, Grid, Panel, Toggle } from "@cortex/ui";
import "./watchlist.css";
import { LANGUAGES, REGIONS } from "../shared/types";
import { useConfig, usePrefs } from "./data";
import { TmdbKeyForm } from "./views";
import { DisplayPanel } from "./display-settings";

/**
 * Settings → Watchlist. Everyone: their region, languages and what feeds
 * hide. Admins: the instance's TMDB key and default region.
 */
export function WatchlistSettings() {
  const qc = useQueryClient();
  const config = useConfig();
  const c = config.data;
  const { prefs, setPrefs, loaded } = usePrefs();
  const save = async (body: Record<string, unknown>) => {
    await api("/watchlist/config", { method: "PUT", json: body });
    await qc.invalidateQueries({ queryKey: ["watchlist"] });
  };
  const toggleLang = (code: string) => {
    const has = prefs.languages.includes(code);
    setPrefs({ languages: has ? prefs.languages.filter((l) => l !== code) : [...prefs.languages, code] });
  };
  const defaultName = REGIONS.find((r) => r.code === c?.region)?.name ?? c?.region ?? "";
  return (
    <PageFrame crumbs={["Settings", "Watchlist"]} title="Watchlist" subtitle="Your region and languages, and this Cortex's TMDB connection.">
      <Grid>
        <Panel span={7} label="Your feed">
          <div className="settings-stack">
            <label className="wl-setting">
              <span className="wl-setting__text">
                <span>Region</span>
                <span className="settings-muted">Release dates, "In cinemas" and where to watch.</span>
              </span>
              <select className="wl-select" value={prefs.region} disabled={!loaded} onChange={(e) => setPrefs({ region: e.target.value })} aria-label="Region">
                <option value="">Default{defaultName ? ` (${defaultName})` : ""}</option>
                {REGIONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="wl-setting wl-setting--col">
              <span className="wl-setting__text">
                <span>Your languages</span>
                <span className="settings-muted">Titles first made in these languages count as yours.</span>
              </span>
              <div className="wl-chips" role="group" aria-label="Your languages">
                {LANGUAGES.map((l) => (
                  <button key={l.code} type="button" className="wl-chip" aria-pressed={prefs.languages.includes(l.code)} disabled={!loaded} onClick={() => toggleLang(l.code)}>
                    {l.name}
                  </button>
                ))}
              </div>
            </div>
            <Toggle
              checked={prefs.hideForeign}
              disabled={!loaded || !prefs.languages.length}
              onChange={(v) => setPrefs({ hideForeign: v })}
              label="Hide titles in other languages from Home, Movies, TV, Discover and recommendations"
            />
            <p className="settings-muted">Search still finds everything, and Anime is always Japanese.</p>
            <Toggle checked={prefs.hideWatched} disabled={!loaded} onChange={(v) => setPrefs({ hideWatched: v })} label="Hide titles you've watched from feeds and rows" />
            <Toggle checked={!!prefs.hideWatchlist} disabled={!loaded} onChange={(v) => setPrefs({ hideWatchlist: v })} label="Hide titles on your watchlist from feeds and rows" />
          </div>
        </Panel>
        <Panel span={5} label="TMDB key" meta={c ? (c.configured ? "Connected" : "Not set") : undefined}>
          {!c ? null : c.fromEnv ? (
            <p className="settings-muted">The key is set by the server's TMDB_API_KEY environment variable.</p>
          ) : c.canConfigure ? (
            <div className="settings-stack">
              {c.configured && (
                <p className="settings-muted">
                  <Badge tone="positive">Key saved</Badge> Paste a new key to replace it.
                </p>
              )}
              <TmdbKeyForm />
              {c.configured && (
                <div>
                  <Button size="sm" variant="ghost" onClick={() => save({ apiKey: "" })}>
                    Remove key
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <p className="settings-muted">{c.configured ? "TMDB is connected. One key serves everyone on this Cortex." : "Ask an admin to add a TMDB key here."}</p>
          )}
        </Panel>
        <DisplayPanel />
        {c?.isAdmin && (
          <Panel span={5} label="Default region">
            <div className="settings-stack">
              <select className="wl-select" value={c.region} onChange={(e) => save({ region: e.target.value })} aria-label="Default region">
                {REGIONS.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.name}
                  </option>
                ))}
              </select>
              <p className="settings-muted">For everyone who hasn't chosen their own.</p>
            </div>
          </Panel>
        )}
      </Grid>
    </PageFrame>
  );
}
