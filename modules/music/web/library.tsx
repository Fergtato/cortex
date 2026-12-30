import { useEffect, useMemo, useState } from "react";
import { dateLocale } from "hexium";
import { useRouter } from "@cortex/core";
import { Button, Icon, Segmented } from "hexium";
import { share, type LibraryArtist } from "../shared/types";
import { Blank, Cover, Progress, artistPath } from "./cards";
import { BASE, bytes, errorText, useLibrary, useMusicActions, useMusicState } from "./data";
import { Frame } from "./views";

type Filter = "all" | "complete" | "partial" | "missing" | "local";
type Sort = "name" | "added" | "most" | "size";

const filters: Record<Filter, (a: LibraryArtist) => boolean> = {
  all: () => true,
  complete: (a) => !!a.lidarrId && a.downloaded.wanted > 0 && a.downloaded.files >= a.downloaded.wanted,
  partial: (a) => !!a.lidarrId && a.downloaded.files > 0 && a.downloaded.files < a.downloaded.wanted,
  missing: (a) => !!a.lidarrId && a.downloaded.files === 0,
  local: (a) => !a.lidarrId,
};
const sorts: Record<Sort, (a: LibraryArtist, b: LibraryArtist) => number> = {
  name: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  added: (a, b) => b.addedAt.localeCompare(a.addedAt),
  most: (a, b) => share(b.downloaded) - share(a.downloaded) || b.downloaded.files - a.downloaded.files,
  size: (a, b) => b.downloaded.size - a.downloaded.size,
};

function ago(iso: string) {
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" });
}

function LibraryCard({ a }: { a: LibraryArtist }) {
  const { navigate } = useRouter();
  return (
    <button type="button" className="mu-card mu-card--artist mu-card--lib" onClick={() => navigate(a.deezerId ? artistPath(a.deezerId) : `${BASE}/library/${a.id}`)}>
      <Cover src={a.picture} round icon="user" />
      <span className="mu-card__title">{a.name}</span>
      <Progress a={a} compact />
    </button>
  );
}

export function LibraryPage() {
  const lib = useLibrary();
  const state = useMusicState();
  const act = useMusicActions();
  const { search, navigate } = useRouter();
  const params = new URLSearchParams(search);
  const filter = (Object.keys(filters).includes(params.get("show") ?? "") ? params.get("show") : "all") as Filter;
  const sort = (Object.keys(sorts).includes(params.get("sort") ?? "") ? params.get("sort") : "name") as Sort;
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const connected = !!lib.data?.lidarr.connected;
  const artists = lib.data?.artists ?? [];

  const setParam = (k: string, v: string, def: string) => {
    const next = new URLSearchParams(search);
    if (v === def) next.delete(k);
    else next.set(k, v);
    const s = next.toString();
    navigate(`${BASE}/library${s ? `?${s}` : ""}`, { replace: true });
  };

  const sync = async () => {
    setSyncing(true);
    setError(null);
    try {
      await act.sync();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSyncing(false);
    }
  };
  // a stale library refreshes itself once on opening
  const last = lib.data?.lidarr.lastSyncAt;
  useEffect(() => {
    if (connected && (!last || Date.now() - Date.parse(last) > 5 * 60_000)) void sync();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected]);

  const shown = useMemo(() => artists.filter(filters[filter]).sort(sorts[sort]), [artists, filter, sort]);
  const inLidarr = artists.filter((a) => a.lidarrId);
  const files = inLidarr.reduce((n, a) => n + a.downloaded.files, 0);
  const wanted = inLidarr.reduce((n, a) => n + a.downloaded.wanted, 0);
  const size = inLidarr.reduce((n, a) => n + a.downloaded.size, 0);
  const count = (f: Filter) => artists.filter(filters[f]).length;

  return (
    <Frame
      crumbs={[{ label: "Music", to: BASE }, "Library"]}
      title="Library"
      actions={
        connected && (
          <Button size="sm" variant="ghost" icon="repeat" onClick={() => void sync()} disabled={syncing}>
            {syncing ? "Syncing…" : "Sync with Lidarr"}
          </Button>
        )
      }
    >
      {artists.length > 0 && (
        <dl className="mu-figures">
          <div>
            <dt className="cx-label">Artists</dt>
            <dd>{artists.length}</dd>
          </div>
          {connected && (
            <>
              <div>
                <dt className="cx-label">Tracks on disk</dt>
                <dd>
                  {files.toLocaleString(dateLocale())}
                  <span className="mu-sub"> of {wanted.toLocaleString(dateLocale())} monitored</span>
                </dd>
              </div>
              <div>
                <dt className="cx-label">Size</dt>
                <dd>{bytes(size)}</dd>
              </div>
              <div>
                <dt className="cx-label">Complete</dt>
                <dd>
                  {count("complete")}
                  <span className="mu-sub"> of {inLidarr.length}</span>
                </dd>
              </div>
            </>
          )}
        </dl>
      )}
      {(lib.data?.lidarr.lastError || error) && (
        <p className="mu-error" role="alert">
          {error ?? `Couldn't sync with Lidarr: ${lib.data?.lidarr.lastError}`}
        </p>
      )}
      {artists.length > 0 && (
        <div className="mu-toolbar">
          <Segmented
            size="sm"
            fold="always"
            aria-label="Show"
            value={filter}
            onChange={(v) => setParam("show", v, "all")}
            options={[
              { value: "all", label: `All ${artists.length}` },
              ...(connected
                ? [
                    { value: "complete", label: `Complete ${count("complete")}` },
                    { value: "partial", label: `Part way ${count("partial")}` },
                    { value: "missing", label: `Nothing yet ${count("missing")}` },
                  ]
                : []),
              ...(count("local") && connected ? [{ value: "local", label: `Not in Lidarr ${count("local")}` }] : []),
            ]}
          />
          <label className="mu-tool">
            <span className="cx-label">Sort</span>
            <select className="cx-select" value={sort} onChange={(e) => setParam("sort", e.target.value, "name")} aria-label="Sort">
              <option value="name">Name</option>
              <option value="added">Recently added</option>
              {connected && <option value="most">Most downloaded</option>}
              {connected && <option value="size">Size on disk</option>}
            </select>
          </label>
          {connected && last && <span className="mu-sub mu-toolbar__end">Synced {ago(last)}</span>}
        </div>
      )}
      {lib.isPending && <p className="mu-sub">Loading…</p>}
      {lib.data && !artists.length && (
        <Blank icon="user" title={connected ? (syncing ? "Reading Lidarr's library…" : "No artists yet") : "Your library is empty"}>
          <p>{connected ? "Artists you add, and every artist in Lidarr, show up here with how much of them is downloaded." : "Add artists from their pages. Connect Lidarr to download them and bring in the artists it already has."}</p>
          {!connected && state.data?.allowed && (
            <Button variant="secondary" icon="download" onClick={() => navigate("/settings/connections/music.lidarr")}>
              Connect Lidarr
            </Button>
          )}
        </Blank>
      )}
      {artists.length > 0 && !shown.length && <p className="mu-sub">No artists match this filter.</p>}
      <div className="mu-grid mu-grid--round">
        {shown.map((a) => (
          <LibraryCard key={a.id} a={a} />
        ))}
      </div>
      {connected && <p className="mu-credit"><Icon name="download" size={12} /> Downloads, counts and sizes from Lidarr, synced every 15 minutes.</p>}
    </Frame>
  );
}
