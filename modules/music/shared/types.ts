/*
 * Music: shapes shared by the server and the browser. Catalogue data
 * (artists, albums, tracks, charts) comes from Deezer, mapped here so the
 * pages never see Deezer's own fields; MusicBrainz ids (`mbid`) link an
 * artist or album to Lidarr, which knows music by those ids.
 */

export interface ArtistSummary {
  /** Deezer artist id. */
  id: number;
  name: string;
  /** Square picture, 500px. */
  picture: string | null;
  fans: number;
  albums: number;
}

export interface ArtistDetails extends ArtistSummary {
  /** The 1000px picture, for the banner. */
  pictureXl: string | null;
  link: string;
}

export type RecordType = "album" | "ep" | "single" | "compile";

export interface AlbumSummary {
  /** Deezer album id. */
  id: number;
  title: string;
  cover: string | null;
  artistId: number | null;
  artistName: string;
  /** YYYY-MM-DD, or "" when unknown. */
  releaseDate: string;
  type: RecordType;
  explicit: boolean;
}

export interface Track {
  id: number;
  title: string;
  /** Seconds. */
  duration: number;
  /** Position on the album (1-based); 0 when unknown. */
  position: number;
  disc: number;
  explicit: boolean;
  /** A 30-second preview can be asked for (`/music/preview/:id`). */
  hasPreview: boolean;
  artistId: number | null;
  artistName: string;
  albumId: number | null;
  albumTitle: string;
  cover: string | null;
}

export interface AlbumDetails extends AlbumSummary {
  coverXl: string | null;
  label: string;
  genres: string[];
  tracks: Track[];
  /** Seconds, all tracks. */
  duration: number;
  link: string;
}

export interface Genre {
  id: number;
  name: string;
  picture: string | null;
}

export interface SearchResults {
  artists: ArtistSummary[];
  albums: AlbumSummary[];
  tracks: Track[];
}

/* ------------------------------------------------------------------ Lidarr */

/** What Lidarr monitors when an artist is added (Lidarr's own option names). */
export const MONITOR_OPTIONS = [
  { id: "all", label: "Everything", hint: "Every album the metadata profile allows, past and future" },
  { id: "future", label: "New releases only", hint: "Albums released from now on" },
  { id: "latest", label: "Latest album", hint: "The newest album, and nothing else" },
  { id: "first", label: "First album", hint: "The first album, and nothing else" },
  { id: "missing", label: "Missing albums", hint: "Albums with no files yet" },
  { id: "pick", label: "Choose albums", hint: "Tick the albums you want" },
  { id: "none", label: "Nothing yet", hint: "Track the artist; choose albums later" },
] as const;
export type MonitorOption = (typeof MONITOR_OPTIONS)[number]["id"];

export interface LidarrOption {
  id: number;
  name: string;
}

export interface LidarrInfo {
  url: string;
  version: string | null;
  lastSyncAt: string | null;
  lastError: string | null;
  qualityProfileId: number | null;
  metadataProfileId: number | null;
  rootFolder: string | null;
  monitor: Exclude<MonitorOption, "pick">;
  searchOnAdd: boolean;
}

export interface MusicState {
  /** False for the demo account: no Lidarr. */
  allowed: boolean;
  lidarr: LidarrInfo | null;
}

export interface LidarrOptions {
  qualityProfiles: LidarrOption[];
  metadataProfiles: LidarrOption[];
  rootFolders: { path: string; freeSpace: number | null }[];
}

/** Download counts for an artist or album, from Lidarr. */
export interface Downloaded {
  /** Track files on disk. */
  files: number;
  /** Tracks in monitored albums (what Lidarr is trying to get). */
  wanted: number;
  /** Every track Lidarr knows of for this artist. */
  total: number;
  /** Bytes on disk. */
  size: number;
}

/** One artist in the library: added in Cortex, or found in Lidarr. */
export interface LibraryArtist {
  id: string;
  name: string;
  mbid: string | null;
  deezerId: number | null;
  picture: string | null;
  banner: string | null;
  /** Lidarr's id, once the artist is in Lidarr. */
  lidarrId: number | null;
  monitored: boolean;
  /** Lidarr's status ("continuing", "ended"), when known. */
  status: string | null;
  albums: number;
  downloaded: Downloaded;
  addedAt: string;
  syncedAt: string | null;
}

export interface LibraryState {
  artists: LibraryArtist[];
  lidarr: { connected: boolean; lastSyncAt: string | null; lastError: string | null };
}

export type AlbumState = "downloaded" | "partial" | "wanted" | "unmonitored";

/** An album as Lidarr has it, for an artist in the library. */
export interface LidarrAlbum {
  id: number;
  mbid: string;
  title: string;
  type: string;
  secondaryTypes: string[];
  releaseDate: string;
  cover: string | null;
  monitored: boolean;
  downloaded: Downloaded;
  state: AlbumState;
}

/** A release group from MusicBrainz, for choosing albums before the artist is in Lidarr. */
export interface ReleaseGroup {
  mbid: string;
  title: string;
  type: string;
  secondaryTypes: string[];
  releaseDate: string;
}

/** Everything the artist page needs about the library side. */
export interface ArtistLibraryView {
  mbid: string | null;
  entry: LibraryArtist | null;
  /** Lidarr's albums, when the artist is in Lidarr. */
  albums: LidarrAlbum[] | null;
}

export interface QueueItem {
  id: number;
  artistName: string;
  albumTitle: string;
  status: string;
  /** 0–1. */
  progress: number;
  size: number;
  timeLeft: string | null;
  error: string | null;
}

export function albumState(monitored: boolean, d: Downloaded): AlbumState {
  if (d.wanted > 0 && d.files >= d.wanted) return "downloaded";
  if (d.files > 0) return "partial";
  return monitored ? "wanted" : "unmonitored";
}

/** How much of an artist is downloaded, 0–1 (of the monitored tracks). */
export const share = (d: Downloaded) => (d.wanted > 0 ? Math.min(1, d.files / d.wanted) : 0);

/** Lower case, no accents, "and" for "&", punctuation and a leading "the" dropped: for matching names across services. */
export function normName(s: string): string {
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/^the /, "")
    .trim();
}
