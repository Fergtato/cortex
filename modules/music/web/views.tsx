import { useEffect, useState, type ReactNode } from "react";
import { PageFrame, useRouter, type Crumb, type ModuleViewProps } from "@cortex/core";
import { Button, Icon, Input, Segmented, Sidebar } from "hexium";
import "hexium/media.css";
import { AlbumCard, AlbumRow, ArtistCard, ArtistRow, artistPath, Blank, Cover, Row, TrackList } from "./cards";
import { BASE, fans, useArtistTop, useCharts, useGenre, useGenres, useLibrary, useLibraryIndex, useMusicActions, useMusicState, useSearch } from "./data";
import { NowPlaying, play } from "./player";
import { ArtistPage } from "./artist";
import { AlbumPage } from "./album";
import { LibraryPage } from "./library";
import { QueuePage } from "./queue";

const NAV = [
  { id: "/", label: "Home", icon: "home" as const },
  { id: "/search", label: "Search", icon: "search" as const },
  { id: "/genres", label: "Genres", icon: "grid" as const },
];

export function MusicSidebar({ subpath }: ModuleViewProps) {
  const { navigate } = useRouter();
  const lib = useLibrary();
  const state = useMusicState();
  const artists = lib.data?.artists ?? [];
  const connected = !!state.data?.lidarr;
  const done = artists.filter((a) => a.lidarrId && a.downloaded.wanted > 0 && a.downloaded.files >= a.downloaded.wanted).length;
  const active = subpath.startsWith("/library") ? "/library" : subpath.startsWith("/downloads") ? "/downloads" : (NAV.find((n) => n.id !== "/" && subpath.startsWith(n.id))?.id ?? (subpath === "/" || subpath === "" ? "/" : ""));
  return (
    <Sidebar
      title="Music"
      sections={[
        { items: NAV },
        {
          label: "Library",
          items: [
            { id: "/library", label: "Artists", icon: "user" as const, count: artists.length },
            ...(connected ? [{ id: "/downloads", label: "Downloads", icon: "download" as const }] : []),
          ],
        },
      ]}
      active={active}
      onSelect={(id) => navigate(id === "/" ? BASE : BASE + id)}
      footer={
        connected ? (
          <span className="mu-side-foot">
            <Icon name="check" size={12} /> Lidarr · {done} of {artists.filter((a) => a.lidarrId).length} complete
          </span>
        ) : (
          <button type="button" className="mu-side-foot is-link" onClick={() => navigate("/settings/connections/music.lidarr")}>
            <Icon name="download" size={12} /> Connect Lidarr to download
          </button>
        )
      }
    />
  );
}

/** The topbar search: Enter opens the search page. */
function SearchBox() {
  const { navigate, path, search } = useRouter();
  const onSearch = path.startsWith(`${BASE}/search`);
  const [q, setQ] = useState(onSearch ? (new URLSearchParams(search).get("q") ?? "") : "");
  if (onSearch) return null;
  return (
    <form
      className="mu-searchbox"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        navigate(`${BASE}/search?q=${encodeURIComponent(q.trim())}`);
      }}
    >
      <Input icon="search" placeholder="Artists, albums, songs" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search music" />
    </form>
  );
}

export function Frame({ crumbs, title, subtitle, actions, children, bleed }: { crumbs: Crumb[]; title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; bleed?: boolean }) {
  return (
    <PageFrame
      crumbs={crumbs}
      title={title}
      subtitle={subtitle}
      actions={
        <>
          {actions}
          <SearchBox />
        </>
      }
    >
      <div className={`mu-root${bleed ? " is-bleed" : ""}`}>{children}</div>
      <NowPlaying />
    </PageFrame>
  );
}

export function MusicPage({ subpath }: ModuleViewProps) {
  const artist = /^\/artist\/(\d+)/.exec(subpath);
  if (artist) return <ArtistPage key={subpath} id={Number(artist[1])} />;
  const album = /^\/album\/(\d+)/.exec(subpath);
  if (album) return <AlbumPage key={subpath} id={Number(album[1])} />;
  const libArtist = /^\/library\/([\w-]{1,64})$/.exec(subpath);
  if (libArtist) return <LibraryRedirect id={libArtist[1]} />;
  if (subpath.startsWith("/library")) return <LibraryPage />;
  if (subpath.startsWith("/downloads")) return <QueuePage />;
  const genre = /^\/genres\/(\d+)/.exec(subpath);
  if (genre) return <GenrePage key={subpath} id={Number(genre[1])} />;
  if (subpath.startsWith("/genres")) return <GenresPage />;
  if (subpath.startsWith("/search")) return <SearchPage />;
  return <Home />;
}

/** A library artist that came from Lidarr has no catalogue page yet: find it, then go there. */
function LibraryRedirect({ id }: { id: string }) {
  const { navigate } = useRouter();
  const act = useMusicActions();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    act
      .deezerFor(id)
      .then((r) => live && navigate(artistPath(r.deezerId), { replace: true }))
      .catch((e) => live && setError(e instanceof Error ? e.message : "Couldn't find this artist."));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return (
    <Frame crumbs={[{ label: "Music", to: BASE }, { label: "Library", to: `${BASE}/library` }, "Artist"]}>
      {error ? <Blank icon="search" title={error}>Its Lidarr details are still on the library page.</Blank> : <p className="mu-sub">Finding this artist…</p>}
    </Frame>
  );
}

/* ------------------------------------------------------------------ home */

function Hero() {
  const charts = useCharts();
  const { navigate } = useRouter();
  const index = useLibraryIndex();
  const top = charts.data?.artists[0];
  // The number one artist often has no song in the song chart: theirs then comes from their own top songs, never from someone else.
  const charted = charts.data?.tracks.find((t) => t.artistId === top?.id && t.hasPreview);
  const own = useArtistTop(top && !charted ? top.id : 0);
  const song = charted ?? own.data?.find((t) => t.hasPreview);
  if (!top)
    return charts.isPending ? (
      <section className="mu-hero is-skeleton" aria-hidden>
        <span className="mu-skel mu-hero__skel" />
      </section>
    ) : null;
  const entry = index.get(top.id);
  return (
    <section className="mu-hero">
      {top.picture && <img className="mu-hero__wash" src={top.picture} alt="" aria-hidden />}
      <div className="mu-hero__body">
        <span className="cx-label mu-hero__kicker">Number one in the charts</span>
        <h1 className="mu-hero__title">{top.name}</h1>
        <span className="mu-sub">{[top.fans ? fans(top.fans) : null, top.albums ? `${top.albums} releases` : null, entry ? (entry.lidarrId ? "In Lidarr" : "In your library") : null].filter(Boolean).join(" · ")}</span>
        <div className="mu-hero__actions">
          <Button variant="primary" onClick={() => navigate(artistPath(top.id))}>
            Open artist
          </Button>
          {song?.hasPreview && (
            <Button variant="secondary" icon="play" onClick={() => void play(song)}>
              {song.title}
            </Button>
          )}
        </div>
      </div>
      <span className="mu-hero__portrait">
        <Cover src={top.picture} round icon="user" alt={top.name} />
      </span>
    </section>
  );
}

function Home() {
  const charts = useCharts();
  const lib = useLibrary();
  const genres = useGenres();
  const { navigate } = useRouter();
  const recent = [...(lib.data?.artists ?? [])].sort((a, b) => b.addedAt.localeCompare(a.addedAt)).slice(0, 12);
  return (
    <Frame crumbs={["Music"]}>
      <Hero />
      {charts.isError && <Blank icon="music" title="Couldn't load the charts">{charts.error instanceof Error ? charts.error.message : null}</Blank>}
      {recent.length > 0 && (
        <Row
          title="In your library"
          items={recent}
          round
          to={`${BASE}/library`}
          render={(a) => <ArtistCard key={a.id} artist={{ id: a.deezerId ?? 0, name: a.name, picture: a.picture, fans: 0, albums: a.albums }} entry={a} />}
        />
      )}
      <AlbumRow title="New releases" albums={charts.data?.releases} loading={charts.isPending} />
      <ArtistRow title="Top artists" artists={charts.data?.artists.slice(1)} loading={charts.isPending} />
      <AlbumRow title="Top albums" albums={charts.data?.albums} loading={charts.isPending} />
      {charts.data && charts.data.tracks.length > 0 && (
        <section className="mu-row">
          <header className="mu-row__head">
            <h2 className="cx-label">Top songs</h2>
          </header>
          <div className="mu-cols">
            <TrackList tracks={charts.data.tracks.slice(0, 10)} />
            <TrackList tracks={charts.data.tracks.slice(10, 20)} />
          </div>
        </section>
      )}
      {genres.data && genres.data.length > 0 && (
        <section className="mu-row">
          <header className="mu-row__head">
            <h2 className="cx-label">Genres</h2>
            <Button size="sm" variant="ghost" iconRight="arrow-up-right" onClick={() => navigate(`${BASE}/genres`)}>
              See all
            </Button>
          </header>
          <div className="mu-chips">
            {genres.data.map((g) => (
              <button key={g.id} type="button" className="mu-chip" onClick={() => navigate(`${BASE}/genres/${g.id}`)}>
                {g.name}
              </button>
            ))}
          </div>
        </section>
      )}
      <p className="mu-credit">Artist, album and song details, pictures and previews from Deezer.</p>
    </Frame>
  );
}

/* ---------------------------------------------------------------- search */

type Kind = "all" | "artist" | "album" | "track";

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function SearchPage() {
  const { search, navigate } = useRouter();
  const params = new URLSearchParams(search);
  const [q, setQ] = useState(params.get("q") ?? "");
  const kind = (["all", "artist", "album", "track"].includes(params.get("type") ?? "") ? params.get("type") : "all") as Kind;
  const dq = useDebounced(q.trim(), 300);
  const results = useSearch(dq, kind);
  const index = useLibraryIndex();
  // keep the address in step, so going back returns to these results
  useEffect(() => {
    const next = new URLSearchParams();
    if (dq) next.set("q", dq);
    if (kind !== "all") next.set("type", kind);
    const s = next.toString();
    if (s !== search.replace(/^\?/, "")) navigate(`${BASE}/search${s ? `?${s}` : ""}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dq, kind]);
  const setKind = (k: string) => {
    const next = new URLSearchParams(search);
    if (k === "all") next.delete("type");
    else next.set("type", k);
    navigate(`${BASE}/search?${next.toString()}`, { replace: true });
  };
  const r = results.data;
  const empty = r && !r.artists.length && !r.albums.length && !r.tracks.length;
  return (
    <Frame crumbs={[{ label: "Music", to: BASE }, "Search"]}>
      <div className="mu-search">
        <Input icon="search" placeholder="Search for an artist, album or song" value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label="Search music" />
        <Segmented
          size="sm"
          value={kind}
          onChange={setKind}
          options={[
            { value: "all", label: "All" },
            { value: "artist", label: "Artists" },
            { value: "album", label: "Albums" },
            { value: "track", label: "Songs" },
          ]}
        />
      </div>
      {!dq && <Blank icon="search" title="Search the whole catalogue">Find any artist, album or song, then add artists to your library.</Blank>}
      {dq && results.isError && <Blank icon="search" title="Search didn't work">{results.error instanceof Error ? results.error.message : null}</Blank>}
      {dq && empty && <Blank icon="search" title={`Nothing found for “${dq}”`}>Check the spelling, or try fewer words.</Blank>}
      {dq && r && kind === "all" && (
        <>
          {r.artists.length > 0 && <ArtistRow title="Artists" artists={r.artists} />}
          {r.tracks.length > 0 && (
            <section className="mu-row">
              <header className="mu-row__head">
                <h2 className="cx-label">Songs</h2>
                <Button size="sm" variant="ghost" iconRight="arrow-up-right" onClick={() => setKind("track")}>
                  See all
                </Button>
              </header>
              <TrackList tracks={r.tracks.slice(0, 6)} />
            </section>
          )}
          {r.albums.length > 0 && <AlbumRow title="Albums" albums={r.albums} lines={2} />}
        </>
      )}
      {dq && r && kind === "artist" && (
        <div className="mu-grid mu-grid--round">
          {r.artists.map((a) => (
            <ArtistCard key={a.id} artist={a} entry={index.get(a.id)} />
          ))}
        </div>
      )}
      {dq && r && kind === "album" && (
        <div className="mu-grid">
          {r.albums.map((a) => (
            <AlbumCard key={a.id} album={a} />
          ))}
        </div>
      )}
      {dq && r && kind === "track" && <TrackList tracks={r.tracks} />}
    </Frame>
  );
}

/* ---------------------------------------------------------------- genres */

function GenresPage() {
  const genres = useGenres();
  const { navigate } = useRouter();
  return (
    <Frame crumbs={[{ label: "Music", to: BASE }, "Genres"]} title="Genres">
      {genres.isError && <Blank title="Couldn't load genres" />}
      <div className="mu-genres">
        {(genres.data ?? []).map((g) => (
          <button key={g.id} type="button" className="mu-genre" onClick={() => navigate(`${BASE}/genres/${g.id}`)}>
            {g.picture && <img src={g.picture} alt="" loading="lazy" />}
            <span>{g.name}</span>
          </button>
        ))}
      </div>
    </Frame>
  );
}

function GenrePage({ id }: { id: number }) {
  const g = useGenre(id);
  return (
    <Frame crumbs={[{ label: "Music", to: BASE }, { label: "Genres", to: `${BASE}/genres` }, g.data?.name ?? "Genre"]} title={g.data?.name ?? " "}>
      {g.isError && <Blank title="Couldn't load this genre" />}
      <AlbumRow title="New releases" albums={g.data?.releases} loading={g.isPending} />
      <ArtistRow title="Artists" artists={g.data?.artists} loading={g.isPending} lines={2} />
      <AlbumRow title="Top albums" albums={g.data?.albums} loading={g.isPending} lines={2} />
    </Frame>
  );
}
