import { useMemo, useState } from "react";
import { useRouter } from "@cortex/core";
import { Badge, Button, Icon } from "@cortex/ui";
import { normName } from "../shared/types";
import { AlbumRow, Blank, Cover, TrackList, artistPath } from "./cards";
import { BASE, errorText, longDuration, TYPE_LABEL, useAlbum, useArtistAlbums, useArtistLibrary, useMusicActions, useMusicState, year } from "./data";
import { play } from "./player";
import { Frame } from "./views";

export function AlbumPage({ id }: { id: number }) {
  const album = useAlbum(id);
  const a = album.data;
  const { navigate } = useRouter();
  const state = useMusicState();
  const lidarr = state.data?.lidarr ?? null;
  const view = useArtistLibrary(a?.artistId ?? 0, a?.artistId ? a.artistName : undefined);
  const more = useArtistAlbums(a?.artistId ?? 0);
  const act = useMusicActions();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const match = useMemo(() => {
    if (!a || !view.data?.albums) return null;
    const want = normName(a.title);
    return view.data.albums.find((x) => normName(x.title) === want) ?? view.data.albums.find((x) => normName(x.title).startsWith(want) || want.startsWith(normName(x.title))) ?? null;
  }, [a, view.data?.albums]);

  if (album.isError) return <Frame crumbs={[{ label: "Music", to: BASE }, "Album"]}><Blank title="Couldn't load this album">{errorText(album.error)}</Blank></Frame>;

  const request = async () => {
    if (!a?.artistId) return;
    setBusy(true);
    setNote(null);
    try {
      await act.requestAlbum({ artistDeezerId: a.artistId, artistName: a.artistName, title: a.title, picture: null });
      setNote({ ok: true, text: view.data?.entry?.lidarrId ? "Lidarr is monitoring this album and searching for it." : `${a.artistName} is in Lidarr with this album monitored; it's searching now.` });
      await view.refetch();
    } catch (e) {
      setNote({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  const status = match
    ? match.state === "downloaded"
      ? { tone: "positive" as const, text: "Downloaded" }
      : match.state === "partial"
        ? { tone: "accent" as const, text: `${match.downloaded.files} of ${match.downloaded.wanted} tracks downloaded` }
        : match.state === "wanted"
          ? { tone: "accent" as const, text: "Wanted: Lidarr is looking for it" }
          : { tone: "neutral" as const, text: "In Lidarr, not monitored" }
    : null;
  const others = (more.data ?? []).filter((x) => x.id !== id && x.type === "album").slice(0, 12);
  const firstPlayable = a?.tracks.find((t) => t.hasPreview);

  return (
    <Frame crumbs={[{ label: "Music", to: BASE }, ...(a?.artistId ? [{ label: a.artistName, to: artistPath(a.artistId) }] : []), a?.title ?? "Album"]}>
      <section className="mu-album">
        <span className="mu-album__cover">
          <Cover src={a?.coverXl ?? null} alt={a ? `${a.title} cover` : ""} />
        </span>
        <div className="mu-album__body">
          <span className="cx-label">{a ? TYPE_LABEL[a.type] : "Album"}</span>
          <h1 className="mu-album__title">
            {a?.title ?? " "}
            {a?.explicit && <span className="mu-e" title="Explicit">E</span>}
          </h1>
          {a && (
            <span className="mu-album__facts">
              {a.artistId ? (
                <button type="button" className="mu-link mu-album__artist" onClick={() => navigate(artistPath(a.artistId!))}>
                  {a.artistName}
                </button>
              ) : (
                a.artistName
              )}
              <span className="mu-sub">{[year(a.releaseDate), `${a.tracks.length} ${a.tracks.length === 1 ? "song" : "songs"}`, a.duration ? longDuration(a.duration) : null, a.genres.join(", ") || null].filter(Boolean).join(" · ")}</span>
            </span>
          )}
          {status && <Badge tone={status.tone} dot>{status.text}</Badge>}
          <div className="mu-artist__actions">
            {firstPlayable && (
              <Button variant="secondary" icon="play" onClick={() => void play(firstPlayable)}>
                Preview
              </Button>
            )}
            {lidarr && a?.artistId && (!match || !match.monitored) && (
              <Button variant="primary" icon="download" onClick={() => void request()} disabled={busy || view.isPending}>
                {busy ? "Requesting…" : "Request album"}
              </Button>
            )}
            {!lidarr && state.data?.allowed && (
              <Button variant="ghost" icon="download" onClick={() => navigate("/settings/connections/music.lidarr")}>
                Connect Lidarr to download
              </Button>
            )}
            {a && (
              <a className="mu-ext" href={a.link} target="_blank" rel="noreferrer">
                Deezer <Icon name="arrow-up-right" size={12} />
              </a>
            )}
          </div>
          {note && <p className={note.ok ? "mu-ok" : "mu-error"} role={note.ok ? "status" : "alert"}>{note.text}</p>}
          {a?.label && <span className="mu-sub mu-album__label">{a.label}</span>}
        </div>
      </section>
      {a && <TrackList tracks={a.tracks} numbered showAlbum={false} showArtist={a.tracks.some((t) => t.artistId && t.artistId !== a.artistId)} />}
      {album.isPending && <p className="mu-sub">Loading…</p>}
      {a?.artistId && <AlbumRow title={`More from ${a.artistName}`} albums={others} to={artistPath(a.artistId)} />}
      <p className="mu-credit">Album details, covers and previews from Deezer.</p>
    </Frame>
  );
}
