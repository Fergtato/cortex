import { useEffect, useMemo, useState } from "react";
import { Button, Icon, Modal, Toggle } from "@cortex/ui";
import { MONITOR_OPTIONS, normName, type LidarrAlbum, type MonitorOption, type ReleaseGroup } from "../shared/types";
import { errorText, useLidarrOptions, useMusicActions, useMusicState, useReleaseGroups, year } from "./data";

/*
 * Adding an artist (or sending one already in the library to Lidarr): what
 * Lidarr should monitor, or exactly which albums, plus where it goes. The
 * album list comes from MusicBrainz, since Lidarr doesn't know the artist
 * yet. Managing an artist already in Lidarr ticks its own albums instead.
 */

type Kind = "Album" | "EP" | "Single" | "Other";
const KINDS: Kind[] = ["Album", "EP", "Single", "Other"];
const kindOf = (t: string): Kind => (t === "Album" || t === "EP" || t === "Single" ? t : "Other");
const LABEL: Record<Kind, string> = { Album: "Albums", EP: "EPs", Single: "Singles", Other: "Other" };
/** Live albums, compilations, remixes and the like: hidden until asked for. */
const extra = (secondary: string[]) => secondary.length > 0;

interface PickItem {
  key: string;
  title: string;
  type: Kind;
  secondary: string[];
  date: string;
  cover: string | null;
  note?: string;
}

function AlbumPicker({ items, picked, setPicked }: { items: PickItem[]; picked: Set<string>; setPicked: (s: Set<string>) => void }) {
  const [kinds, setKinds] = useState<Set<Kind>>(new Set(["Album", "EP"]));
  const [extras, setExtras] = useState(false);
  const counts = useMemo(() => Object.fromEntries(KINDS.map((k) => [k, items.filter((i) => i.type === k && (extras || !extra(i.secondary))).length])) as Record<Kind, number>, [items, extras]);
  const shown = items.filter((i) => kinds.has(i.type) && (extras || !extra(i.secondary) || picked.has(i.key)));
  const flip = (key: string) => {
    const next = new Set(picked);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setPicked(next);
  };
  return (
    <div className="mu-pick">
      <div className="mu-pick__bar">
        <div className="mu-chips">
          {KINDS.filter((k) => counts[k] > 0).map((k) => (
            <button
              key={k}
              type="button"
              className="mu-chip"
              aria-pressed={kinds.has(k)}
              onClick={() => {
                const next = new Set(kinds);
                if (next.has(k)) next.delete(k);
                else next.add(k);
                setKinds(next);
              }}
            >
              {LABEL[k]} <span className="mu-chip__n">{counts[k]}</span>
            </button>
          ))}
        </div>
        <Toggle checked={extras} onChange={setExtras} label="Live and compilations" />
      </div>
      <div className="mu-pick__tools">
        <span className="mu-sub">
          {picked.size} chosen of {items.length}
        </span>
        <Button size="sm" variant="ghost" onClick={() => setPicked(new Set([...picked, ...shown.map((i) => i.key)]))} disabled={!shown.length}>
          Choose all shown
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())} disabled={!picked.size}>
          Clear
        </Button>
      </div>
      <ul className="mu-pick__list">
        {shown.map((i) => (
          <li key={i.key}>
            <button type="button" role="checkbox" aria-checked={picked.has(i.key)} className={`mu-pick__item${picked.has(i.key) ? " is-on" : ""}`} onClick={() => flip(i.key)}>
              <span className="mu-pick__box" aria-hidden>
                {picked.has(i.key) && <Icon name="check" size={11} strokeWidth={2.5} />}
              </span>
              <span className="mu-pick__art">{i.cover ? <img src={i.cover} alt="" loading="lazy" onError={(e) => ((e.currentTarget.style.visibility = "hidden"))} /> : <Icon name="music" size={14} />}</span>
              <span className="mu-pick__text">
                <span className="mu-pick__title">{i.title}</span>
                <span className="mu-sub">{[year(i.date), i.type === "Other" ? null : i.type, ...i.secondary, i.note].filter(Boolean).join(" · ")}</span>
              </span>
            </button>
          </li>
        ))}
        {!shown.length && <li className="mu-sub mu-pick__none">Nothing of these kinds. Turn on another kind above.</li>}
      </ul>
    </div>
  );
}

const coverArt = (mbid: string) => `https://coverartarchive.org/release-group/${mbid}/front-250`;

/** Add an artist to the library and Lidarr, or send a library artist to Lidarr (`rowId`). */
export function AddArtistModal({ open, onClose, artist, mbid, rowId, onDone }: { open: boolean; onClose: () => void; artist: { deezerId: number | null; name: string; picture: string | null }; mbid: string | null; rowId?: string; onDone?: (msg: string) => void }) {
  const state = useMusicState();
  const lidarr = state.data?.lidarr ?? null;
  const act = useMusicActions();
  const options = useLidarrOptions(open && !!lidarr);
  const [monitor, setMonitor] = useState<MonitorOption>("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState(true);
  const [more, setMore] = useState(false);
  const [quality, setQuality] = useState<number | null>(null);
  const [metadata, setMetadata] = useState<number | null>(null);
  const [root, setRoot] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groups = useReleaseGroups(mbid, open && !!lidarr && monitor === "pick");

  useEffect(() => {
    if (!open || !lidarr) return;
    setMonitor(lidarr.monitor);
    setSearch(lidarr.searchOnAdd);
    setQuality(lidarr.qualityProfileId);
    setMetadata(lidarr.metadataProfileId);
    setRoot(lidarr.rootFolder);
    setPicked(new Set());
    setError(null);
  }, [open, lidarr]);

  const items: PickItem[] = useMemo(() => (groups.data ?? []).map((g: ReleaseGroup) => ({ key: g.mbid, title: g.title, type: kindOf(g.type), secondary: g.secondaryTypes, date: g.releaseDate, cover: coverArt(g.mbid) })), [groups.data]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { monitor, albums: monitor === "pick" ? [...picked] : [], search };
      if (rowId) await act.send(rowId, body);
      else await act.add({ ...artist, mbid, ...body, ...(quality ? { qualityProfileId: quality } : {}), ...(metadata ? { metadataProfileId: metadata } : {}), ...(root ? { rootFolder: root } : {}) });
      onDone?.(lidarr ? `${artist.name} is in Lidarr${search && monitor !== "none" ? "; it's searching now" : ""}.` : `${artist.name} is in your library.`);
      onClose();
    } catch (e) {
      setError(errorText(e));
      // a failed send can still have saved the artist to the library
      void act.refresh();
    } finally {
      setBusy(false);
    }
  };

  const noMbid = !!lidarr && !mbid;
  const ready = !lidarr || (!noMbid && (monitor !== "pick" || picked.size > 0) && (!!rowId || (!!quality && !!metadata && !!root)));
  return (
    <Modal
      open={open}
      onClose={onClose}
      size={monitor === "pick" ? "lg" : "md"}
      dismissable={!busy}
      title={rowId ? `Send ${artist.name} to Lidarr` : `Add ${artist.name}`}
      subtitle={lidarr ? "Lidarr downloads what it monitors." : "Saved to your library. Connect Lidarr in Settings → Connections to download."}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void submit()} disabled={busy || !ready}>
            {busy ? "Adding…" : rowId ? "Send to Lidarr" : lidarr ? (monitor === "pick" ? `Add with ${picked.size} ${picked.size === 1 ? "album" : "albums"}` : "Add to Lidarr") : "Add to library"}
          </Button>
        </>
      }
    >
      {lidarr ? (
        <div className="mu-add">
          {noMbid && <p className="mu-error">Couldn't match this artist on MusicBrainz, which Lidarr needs. You can still add it to Lidarr by searching there.</p>}
          <fieldset className="mu-add__monitor">
            <legend className="cx-label">Monitor</legend>
            {MONITOR_OPTIONS.map((o) => (
              <label key={o.id} className={`mu-radio${monitor === o.id ? " is-on" : ""}`}>
                <input type="radio" name="monitor" value={o.id} checked={monitor === o.id} onChange={() => setMonitor(o.id)} />
                <span className="mu-radio__dot" aria-hidden />
                <span className="mu-radio__text">
                  <span>{o.label}</span>
                  <span className="mu-sub">{o.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {monitor === "pick" &&
            (groups.isPending ? (
              <p className="mu-sub">Reading the discography from MusicBrainz…</p>
            ) : groups.isError ? (
              <p className="mu-error">{errorText(groups.error)}</p>
            ) : (
              <AlbumPicker items={items} picked={picked} setPicked={setPicked} />
            ))}
          {monitor !== "none" && <Toggle checked={search} onChange={setSearch} label="Start searching now" />}
          {!rowId && (
            <div className="mu-add__more">
              <button type="button" className="mu-link" aria-expanded={more} onClick={() => setMore(!more)}>
                <Icon name={more ? "chevron-down" : "chevron-right"} size={12} /> Where it goes
              </button>
              {more && options.data && (
                <div className="mu-add__selects">
                  <label className="mu-field">
                    <span className="cx-label">Quality profile</span>
                    <select className="cx-select" value={quality ?? ""} onChange={(e) => setQuality(Number(e.target.value) || null)}>
                      {options.data.qualityProfiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="mu-field">
                    <span className="cx-label">Metadata profile</span>
                    <select className="cx-select" value={metadata ?? ""} onChange={(e) => setMetadata(Number(e.target.value) || null)}>
                      {options.data.metadataProfiles.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="mu-field">
                    <span className="cx-label">Root folder</span>
                    <select className="cx-select" value={root ?? ""} onChange={(e) => setRoot(e.target.value || null)}>
                      {options.data.rootFolders.map((f) => (
                        <option key={f.path} value={f.path}>
                          {f.path}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
              {more && options.isError && <p className="mu-error">{errorText(options.error)}</p>}
            </div>
          )}
          {!rowId && (!quality || !metadata || !root) && options.data && <p className="mu-sub">Choose a quality profile, metadata profile and root folder under “Where it goes”.</p>}
        </div>
      ) : (
        <p className="mu-sub">{artist.name} goes into your library. When Lidarr is connected you can send it there and choose what to download.</p>
      )}
      {error && (
        <p className="mu-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}

/** Choose which of an artist's albums Lidarr monitors (artist already in Lidarr). */
export function ManageAlbumsModal({ open, onClose, rowId, name, albums, covers }: { open: boolean; onClose: () => void; rowId: string; name: string; albums: LidarrAlbum[]; covers: Map<string, string> }) {
  const act = useMusicActions();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setPicked(new Set(albums.filter((a) => a.monitored).map((a) => String(a.id))));
      setError(null);
    }
  }, [open, albums]);
  const items: PickItem[] = albums.map((a) => ({
    key: String(a.id),
    title: a.title,
    type: kindOf(a.type),
    secondary: a.secondaryTypes,
    date: a.releaseDate,
    cover: a.cover ?? covers.get(normName(a.title)) ?? null,
    note: a.downloaded.files ? `${a.downloaded.files} of ${a.downloaded.wanted || a.downloaded.total} tracks` : undefined,
  }));
  const on = albums.filter((a) => picked.has(String(a.id)) && !a.monitored).map((a) => a.id);
  const off = albums.filter((a) => !picked.has(String(a.id)) && a.monitored).map((a) => a.id);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      if (on.length) await act.setAlbums(rowId, on, true, search);
      if (off.length) await act.setAlbums(rowId, off, false, false);
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      dismissable={!busy}
      title={`${name}: albums to download`}
      subtitle="Lidarr downloads the albums it monitors. Files already downloaded stay when you stop monitoring."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy || (!on.length && !off.length)}>
            {busy ? "Saving…" : on.length || off.length ? `Save ${[on.length ? `${on.length} more` : "", off.length ? `${off.length} fewer` : ""].filter(Boolean).join(", ")}` : "Save"}
          </Button>
        </>
      }
    >
      <div className="mu-add">
        <AlbumPicker items={items} picked={picked} setPicked={setPicked} />
        {on.length > 0 && <Toggle checked={search} onChange={setSearch} label="Search for the newly chosen albums now" />}
        {error && (
          <p className="mu-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
