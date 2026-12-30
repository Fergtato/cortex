import { useMemo, useState } from "react";
import { useDialog, useRouter } from "@cortex/core";
import { Badge, Button, Icon, Menu, MenuItem, MenuSeparator, Segmented } from "hexium";
import { normName, share, type AlbumSummary, type LidarrAlbum } from "../shared/types";
import { AddArtistModal, ManageAlbumsModal } from "./add";
import { AlbumCard, AlbumRow, ArtistRow, Blank, Cover, TrackList, albumPath } from "./cards";
import { BASE, bytes, errorText, fans, useArtist, useArtistAlbums, useArtistLibrary, useArtistTop, useMusicActions, useMusicState, useRelated, year } from "./data";
import { Frame } from "./views";

const STATE_LABEL: Record<LidarrAlbum["state"], string> = { downloaded: "Downloaded", partial: "Part downloaded", wanted: "Wanted", unmonitored: "Not monitored" };

/** Lidarr's albums for an artist, with what's on disk; click one to change whether it's monitored. */
function LidarrDiscography({ albums, covers, deezer, rowId, onManage }: { albums: LidarrAlbum[]; covers: Map<string, string>; deezer: Map<string, AlbumSummary>; rowId: string; onManage: () => void }) {
  const { navigate } = useRouter();
  const act = useMusicActions();
  const [kind, setKind] = useState("all");
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const kindOf = (a: LidarrAlbum) => (a.secondaryTypes.length ? "other" : a.type === "Album" ? "album" : a.type === "EP" ? "ep" : a.type === "Single" ? "single" : "other");
  const counts = albums.reduce<Record<string, number>>((m, a) => ((m[kindOf(a)] = (m[kindOf(a)] ?? 0) + 1), m), {});
  const shown = albums.filter((a) => kind === "all" || kindOf(a) === kind);
  const toggle = async (a: LidarrAlbum) => {
    setBusy(a.id);
    setError(null);
    try {
      await act.setAlbums(rowId, [a.id], !a.monitored, !a.monitored);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="mu-row">
      <header className="mu-row__head">
        <h2 className="cx-label">
          Discography <span className="mu-row__meta">from Lidarr</span>
        </h2>
        <div className="mu-inline">
          <Segmented
            fold="always"
            size="sm"
            value={kind}
            onChange={setKind}
            options={[
              { value: "all", label: `All ${albums.length}` },
              ...(["album", "ep", "single", "other"] as const).filter((k) => counts[k]).map((k) => ({ value: k, label: `${{ album: "Albums", ep: "EPs", single: "Singles", other: "Other" }[k]} ${counts[k]}` })),
            ]}
          />
          <Button size="sm" variant="secondary" icon="check-square" onClick={onManage}>
            Choose albums
          </Button>
        </div>
      </header>
      {error && <p className="mu-error">{error}</p>}
      <div className="mu-grid">
        {shown.map((a) => {
          const dz = deezer.get(normName(a.title));
          const pct = a.downloaded.wanted ? Math.round((a.downloaded.files / a.downloaded.wanted) * 100) : 0;
          return (
            <div key={a.id} className={`mu-card mu-card--lidarr is-${a.state}`}>
              <button type="button" className="mu-card__hit" onClick={() => (dz ? navigate(albumPath(dz.id)) : undefined)} disabled={!dz} title={dz ? undefined : "Not in the catalogue"}>
                <Cover src={a.cover ?? covers.get(normName(a.title)) ?? null} />
              </button>
              <button type="button" className={`mu-card__mon${a.monitored ? " is-on" : ""}`} onClick={() => void toggle(a)} disabled={busy === a.id} aria-label={a.monitored ? `Stop monitoring ${a.title}` : `Monitor ${a.title}`} title={a.monitored ? "Monitored: click to stop" : "Not monitored: click to monitor and search"}>
                <Icon name={a.monitored ? "bookmark" : "plus"} size={12} />
              </button>
              {a.state !== "unmonitored" && (
                <span className="mu-card__bar" aria-hidden>
                  <span style={{ width: `${a.state === "downloaded" ? 100 : pct}%` }} />
                </span>
              )}
              <span className="mu-card__title">{a.title}</span>
              <span className="mu-sub">
                {[year(a.releaseDate), a.type !== "Album" ? a.type : null, a.state === "partial" ? `${a.downloaded.files} of ${a.downloaded.wanted} tracks` : STATE_LABEL[a.state]].filter(Boolean).join(" · ")}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const GROUPS: { type: AlbumSummary["type"]; label: string }[] = [
  { type: "album", label: "Albums" },
  { type: "ep", label: "EPs" },
  { type: "single", label: "Singles" },
  { type: "compile", label: "Compilations" },
];

export function ArtistPage({ id }: { id: number }) {
  const artist = useArtist(id);
  const top = useArtistTop(id);
  const albums = useArtistAlbums(id);
  const related = useRelated(id);
  const a = artist.data;
  const view = useArtistLibrary(id, a?.name);
  const state = useMusicState();
  const act = useMusicActions();
  const dialog = useDialog();
  const { navigate } = useRouter();
  const [adding, setAdding] = useState(false);
  const [managing, setManaging] = useState(false);
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const entry = view.data?.entry ?? null;
  const lidarr = state.data?.lidarr ?? null;
  const lAlbums = view.data?.albums ?? null;

  const deezerByTitle = useMemo(() => new Map((albums.data ?? []).map((x) => [normName(x.title), x])), [albums.data]);
  // catalogue covers by plain title, for Lidarr albums without their own; the first (newest) edition wins
  const covers = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of albums.data ?? []) if (x.cover && !m.has(normName(x.title))) m.set(normName(x.title), x.cover);
    return m;
  }, [albums.data]);

  if (artist.isError) return <Frame crumbs={[{ label: "Music", to: BASE }, "Artist"]}><Blank icon="user" title="Couldn't load this artist">{errorText(artist.error)}</Blank></Frame>;

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setNote(null);
    try {
      await fn();
      if (ok) setNote({ ok: true, text: ok });
      await view.refetch();
    } catch (e) {
      setNote({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!entry) return;
    if (entry.lidarrId) {
      const yes = await dialog.confirm(`Remove ${entry.name} from Lidarr and your library? Lidarr stops downloading it. Files already downloaded stay on disk.`, { confirmLabel: "Remove", danger: true });
      if (yes) await run(() => act.remove(entry.id, true));
    } else await run(() => act.remove(entry.id, false));
  };

  const d = entry?.downloaded;
  const pct = d ? Math.round(share(d) * 100) : 0;
  return (
    <Frame crumbs={[{ label: "Music", to: BASE }, a?.name ?? "Artist"]} bleed>
      <section className="mu-artist">
        {a?.pictureXl && <img className="mu-artist__wash" src={a.pictureXl} alt="" aria-hidden />}
        <span className="mu-artist__portrait">
          <Cover src={a?.pictureXl ?? null} round icon="user" alt={a?.name ?? ""} />
        </span>
        <div className="mu-artist__body">
          <span className="cx-label">Artist</span>
          <h1 className="mu-artist__name">{a?.name ?? " "}</h1>
          <span className="mu-sub">{a ? [a.fans ? fans(a.fans) : null, a.albums ? `${a.albums} releases` : null, entry?.status === "ended" ? "Ended" : null].filter(Boolean).join(" · ") : ""}</span>
          <div className="mu-artist__actions">
            {!entry && (
              <Button variant="primary" icon="plus" onClick={() => (lidarr ? setAdding(true) : void run(() => act.add({ deezerId: id, name: a!.name, picture: a!.picture, mbid: view.data?.mbid ?? null, monitor: "none", albums: [], search: false }), `${a!.name} is in your library.`))} disabled={!a || busy || view.isPending}>
                {lidarr ? "Add to Lidarr" : "Add to library"}
              </Button>
            )}
            {entry && !entry.lidarrId && lidarr && (
              <Button variant="primary" icon="download" onClick={() => setAdding(true)} disabled={busy}>
                Send to Lidarr
              </Button>
            )}
            {entry?.lidarrId && lAlbums && (
              <Button variant="primary" icon="check-square" onClick={() => setManaging(true)} disabled={busy}>
                Choose albums
              </Button>
            )}
            {entry?.lidarrId && (
              <Button variant="secondary" icon="search" onClick={() => void run(() => act.searchArtist(entry.id), "Lidarr is searching for the missing albums.")} disabled={busy}>
                Search for missing
              </Button>
            )}
            {entry && (
              <Button variant="ghost" icon="more" aria-label="More" aria-haspopup="menu" onClick={(e) => setMenu(e.currentTarget)} />
            )}
            {a && (
              <a className="mu-ext" href={a.link} target="_blank" rel="noreferrer">
                Deezer <Icon name="arrow-up-right" size={12} />
              </a>
            )}
          </div>
          {note && <p className={note.ok ? "mu-ok" : "mu-error"} role={note.ok ? "status" : "alert"}>{note.text}</p>}
        </div>
        {entry?.lidarrId && d && (
          <dl className="mu-artist__stats">
            <div>
              <dt className="cx-label">On disk</dt>
              <dd>
                <strong>{pct}%</strong>
                <span className="mu-progress__bar" aria-hidden>
                  <span style={{ width: `${pct}%` }} />
                </span>
                <span className="mu-sub">
                  {d.files} of {d.wanted} monitored tracks
                </span>
              </dd>
            </div>
            <div>
              <dt className="cx-label">Albums</dt>
              <dd>
                <strong>{lAlbums ? lAlbums.filter((x) => x.monitored).length : entry.albums}</strong>
                <span className="mu-sub">monitored{lAlbums ? ` of ${lAlbums.length}` : ""}</span>
              </dd>
            </div>
            <div>
              <dt className="cx-label">Size</dt>
              <dd>
                <strong>{bytes(d.size)}</strong>
                <span className="mu-sub">{entry.monitored ? "Monitored" : "Not monitored"}</span>
              </dd>
            </div>
          </dl>
        )}
        {entry && !entry.lidarrId && (
          <div className="mu-artist__stats is-note">
            <Badge tone="neutral">In your library</Badge>
            <span className="mu-sub">{lidarr ? "Not in Lidarr yet." : "Connect Lidarr to download this artist."}</span>
          </div>
        )}
      </section>

      {top.data && top.data.length > 0 && (
        <section className="mu-row">
          <header className="mu-row__head">
            <h2 className="cx-label">Popular</h2>
          </header>
          <div className="mu-cols">
            <TrackList tracks={top.data.slice(0, 5)} showArtist={false} />
            <TrackList tracks={top.data.slice(5, 10)} showArtist={false} />
          </div>
        </section>
      )}

      {entry?.lidarrId && lAlbums && lAlbums.length > 0 ? (
        <LidarrDiscography albums={lAlbums} covers={covers} deezer={deezerByTitle} rowId={entry.id} onManage={() => setManaging(true)} />
      ) : (
        <>
          {albums.isPending && <AlbumRow title="Albums" albums={undefined} loading />}
          {GROUPS.map((g) => {
            const list = (albums.data ?? []).filter((x) => x.type === g.type);
            return list.length ? <AlbumRow key={g.type} title={g.label} albums={list} meta={list.length} /> : null;
          })}
          {entry?.lidarrId && lAlbums && !lAlbums.length && <p className="mu-sub">Lidarr hasn't listed this artist's albums yet. They appear here once it has.</p>}
        </>
      )}

      <ArtistRow title="Fans also like" artists={related.data} loading={related.isPending} />
      <p className="mu-credit">Artist details, pictures and previews from Deezer{entry?.lidarrId ? "; library and downloads from Lidarr" : ""}.</p>

      {a && <AddArtistModal open={adding} onClose={() => setAdding(false)} artist={{ deezerId: id, name: a.name, picture: a.picture }} mbid={view.data?.mbid ?? null} rowId={entry && !entry.lidarrId ? entry.id : undefined} onDone={(text) => setNote({ ok: true, text })} />}
      {entry?.lidarrId && lAlbums && <ManageAlbumsModal open={managing} onClose={() => setManaging(false)} rowId={entry.id} name={entry.name} albums={lAlbums} covers={covers} />}
      {menu && entry && (
        <Menu open anchor={menu} onClose={() => setMenu(null)} placement="bottom-end" aria-label="Artist">
            {entry.lidarrId && (
              <MenuItem
                icon={entry.monitored ? "eye-off" : "eye"}
                onClick={() => {
                  setMenu(null);
                  void run(() => act.monitorArtist(entry.id, !entry.monitored), entry.monitored ? "Lidarr stopped monitoring this artist." : "Lidarr is monitoring this artist again.");
                }}
              >
                {entry.monitored ? "Stop monitoring" : "Monitor again"}
              </MenuItem>
            )}
            <MenuItem icon="user" onClick={() => navigate(`${BASE}/library`)}>
              Open the library
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon="trash"
              danger
              onClick={() => {
                setMenu(null);
                void remove();
              }}
            >
              {entry.lidarrId ? "Remove from Lidarr…" : "Remove from library"}
            </MenuItem>
        </Menu>
      )}
    </Frame>
  );
}

export { AlbumCard };
