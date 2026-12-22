import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import { share, type AlbumSummary, type ArtistSummary, type LibraryArtist, type Track } from "../shared/types";
import { BASE, duration, fans, TYPE_LABEL, useLibraryIndex, year } from "./data";
import { PlayButton } from "./player";

export const artistPath = (id: number) => `${BASE}/artist/${id}`;
export const albumPath = (id: number) => `${BASE}/album/${id}`;

/** An image that fades in once loaded, over a quiet placeholder. */
export function Cover({ src, round, icon = "music", alt = "" }: { src: string | null; round?: boolean; icon?: "music" | "user"; alt?: string }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <span className={`mu-cover${round ? " is-round" : ""}${loaded ? " is-loaded" : ""}`}>
      {src && !failed ? (
        <img src={src} alt={alt} loading="lazy" decoding="async" ref={(el) => el?.complete && el.naturalWidth > 0 && !loaded && setLoaded(true)} onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
      ) : (
        <span className="mu-cover__ph" aria-hidden>
          <Icon name={icon} size={22} />
        </span>
      )}
    </span>
  );
}

/** How much of a library artist is on disk, as a thin bar plus words. */
export function Progress({ a, compact }: { a: LibraryArtist; compact?: boolean }) {
  const d = a.downloaded;
  if (!a.lidarrId) return compact ? <span className="mu-sub">Not in Lidarr</span> : null;
  const pct = Math.round(share(d) * 100);
  return (
    <span className={`mu-progress${pct >= 100 ? " is-done" : ""}`}>
      <span className="mu-progress__bar" aria-hidden>
        <span style={{ width: `${pct}%` }} />
      </span>
      <span className="mu-sub">{d.wanted ? `${d.files} of ${d.wanted} tracks` : a.monitored ? "Nothing monitored" : "Not monitored"}</span>
    </span>
  );
}

export function ArtistCard({ artist, entry }: { artist: ArtistSummary; entry?: LibraryArtist }) {
  const { navigate } = useRouter();
  // a library artist not matched to the catalogue yet opens through the library, which finds it
  const to = artist.id ? artistPath(artist.id) : entry ? `${BASE}/library/${entry.id}` : null;
  return (
    <button type="button" className="mu-card mu-card--artist" onClick={() => to && navigate(to)}>
      <Cover src={artist.picture} round icon="user" />
      {entry && (
        <span className="mu-card__mark" title={entry.lidarrId ? "In Lidarr" : "In your library"}>
          <Icon name="check" size={11} strokeWidth={2.5} />
        </span>
      )}
      <span className="mu-card__title">{artist.name}</span>
      <span className="mu-sub">{entry ? (entry.lidarrId ? `${Math.round(share(entry.downloaded) * 100)}% downloaded` : "In your library") : artist.fans ? fans(artist.fans) : "Artist"}</span>
    </button>
  );
}

export function AlbumCard({ album, sub }: { album: AlbumSummary; sub?: ReactNode }) {
  const { navigate } = useRouter();
  return (
    <button type="button" className="mu-card" onClick={() => navigate(albumPath(album.id))}>
      <Cover src={album.cover} />
      <span className="mu-card__title">
        {album.title}
        {album.explicit && <span className="mu-e" title="Explicit">E</span>}
      </span>
      <span className="mu-sub">{sub ?? [album.artistName, year(album.releaseDate), album.type !== "album" ? TYPE_LABEL[album.type] : null].filter(Boolean).join(" · ")}</span>
    </button>
  );
}

export function CardSkeleton({ round }: { round?: boolean }) {
  return (
    <div className="mu-card is-skeleton" aria-hidden>
      <span className={`mu-skel mu-skel--cover${round ? " is-round" : ""}`} />
      <span className="mu-skel mu-skel--line" />
      <span className="mu-skel mu-skel--line mu-skel--short" />
    </div>
  );
}

function useColumns(ref: React.RefObject<HTMLElement>) {
  const [cols, setCols] = useState(6);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const n = getComputedStyle(el).gridTemplateColumns.split(" ").filter(Boolean).length;
      if (n > 0) setCols(n);
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, [ref]);
  return cols;
}

/** A titled section of cards: one line, with "See all" expanding it in place or opening `to`. */
export function Row<T>({ title, items, render, loading, round, to, lines = 1, meta }: { title: string; items: T[] | undefined; render: (item: T) => ReactNode; loading?: boolean; round?: boolean; to?: string; lines?: number; meta?: ReactNode }) {
  const { navigate } = useRouter();
  const grid = useRef<HTMLDivElement>(null);
  const cols = useColumns(grid);
  const [open, setOpen] = useState(false);
  if (!loading && items && !items.length) return null;
  const limit = open ? Infinity : cols * lines;
  const more = (items?.length ?? 0) > cols * lines;
  return (
    <section className="mu-row">
      <header className="mu-row__head">
        <h2 className="cx-label">
          {title}
          {meta && <span className="mu-row__meta">{meta}</span>}
        </h2>
        {to ? (
          <Button size="sm" variant="ghost" iconRight="arrow-up-right" onClick={() => navigate(to)}>
            See all
          </Button>
        ) : (
          more && (
            <Button size="sm" variant="ghost" iconRight={open ? "arrow-up" : "chevron-down"} onClick={() => setOpen((o) => !o)}>
              {open ? "Show less" : `See all ${items!.length}`}
            </Button>
          )
        )}
      </header>
      <div ref={grid} className={`mu-grid${round ? " mu-grid--round" : ""}`}>
        {!items && loading && Array.from({ length: cols * lines }, (_, i) => <CardSkeleton key={i} round={round} />)}
        {items?.slice(0, limit).map(render)}
      </div>
    </section>
  );
}

/** Artist cards that know which artists are in the library. */
export function ArtistRow(props: { title: string; artists: ArtistSummary[] | undefined; loading?: boolean; to?: string; lines?: number }) {
  const index = useLibraryIndex();
  return <Row title={props.title} items={props.artists} loading={props.loading} round to={props.to} lines={props.lines} render={(a) => <ArtistCard key={a.id} artist={a} entry={index.get(a.id)} />} />;
}

export function AlbumRow(props: { title: string; albums: AlbumSummary[] | undefined; loading?: boolean; to?: string; lines?: number; meta?: ReactNode }) {
  return <Row title={props.title} items={props.albums} loading={props.loading} to={props.to} lines={props.lines} meta={props.meta} render={(a) => <AlbumCard key={a.id} album={a} />} />;
}

/**
 * Tracks as rows: number or cover, title, artist and album links, length,
 * and a preview button. `action` adds a button per row (request).
 */
export function TrackList({ tracks, numbered, showAlbum = true, showArtist = true, action }: { tracks: Track[]; numbered?: boolean; showAlbum?: boolean; showArtist?: boolean; action?: (t: Track) => ReactNode }) {
  const { navigate } = useRouter();
  const discs = new Set(tracks.map((t) => t.disc)).size > 1;
  let lastDisc = 0;
  return (
    <ol className={`mu-tracks${numbered ? " is-numbered" : ""}`}>
      {tracks.map((t, i) => {
        const disc = discs && t.disc !== lastDisc ? t.disc : 0;
        lastDisc = t.disc;
        return (
          <li key={`${t.id}-${i}`} className="mu-track">
            {disc > 0 && <span className="mu-track__disc cx-label">Disc {disc}</span>}
            <span className="mu-track__lead">
              {numbered ? <span className="mu-track__n">{t.position || i + 1}</span> : <Cover src={t.cover} />}
              <PlayButton track={t} className="mu-track__play" />
            </span>
            <span className="mu-track__main">
              <span className="mu-track__title">
                {t.title}
                {t.explicit && <span className="mu-e" title="Explicit">E</span>}
              </span>
              {(showArtist || showAlbum) && (
                <span className="mu-sub">
                  {showArtist && t.artistId ? (
                    <button type="button" className="mu-link" onClick={() => navigate(artistPath(t.artistId!))}>
                      {t.artistName}
                    </button>
                  ) : showArtist ? (
                    t.artistName
                  ) : null}
                  {showArtist && showAlbum && t.albumTitle ? " · " : ""}
                  {showAlbum && t.albumId ? (
                    <button type="button" className="mu-link" onClick={() => navigate(albumPath(t.albumId!))}>
                      {t.albumTitle}
                    </button>
                  ) : null}
                </span>
              )}
            </span>
            <span className="mu-track__time">{duration(t.duration)}</span>
            {action && <span className="mu-track__act">{action(t)}</span>}
          </li>
        );
      })}
    </ol>
  );
}

export function Blank({ icon = "music", title, children }: { icon?: "music" | "search" | "download" | "user"; title: string; children?: ReactNode }) {
  return (
    <div className="mu-blank">
      <Icon name={icon} size={20} />
      <strong>{title}</strong>
      {children}
    </div>
  );
}
