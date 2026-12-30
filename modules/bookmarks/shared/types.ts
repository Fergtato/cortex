/*
 * Bookmarks: types shared by the server and the web app. Pure (no React,
 * no DOM, no Node), so both halves import it.
 */

/** What a saved thing is. Detected when it's saved; the person can change it. */
export const KINDS = ["website", "article", "video", "image", "pin", "tiktok", "reel", "post", "product"] as const;
export type Kind = (typeof KINDS)[number];

export const KIND_LABELS: Record<Kind, { one: string; many: string }> = {
  website: { one: "Website", many: "Websites" },
  article: { one: "Article", many: "Articles" },
  video: { one: "Video", many: "Videos" },
  image: { one: "Image", many: "Images" },
  pin: { one: "Pin", many: "Pins" },
  tiktok: { one: "TikTok", many: "TikToks" },
  reel: { one: "Reel", many: "Reels" },
  post: { one: "Post", many: "Posts" },
  product: { one: "Product", many: "Products" },
};

/** Where an item sits: the inbox (waiting to be sorted), the main library, the read-later pile, or put away. */
export const STATUSES = ["inbox", "saved", "later", "archived"] as const;
export type Status = (typeof STATUSES)[number];

/**
 * A local copy: `image` keeps the picture, `page` keeps the readable text
 * of a page (with its pictures), `video` downloads the video with yt-dlp.
 */
export const COPY_MODES = ["image", "page", "video"] as const;
export type CopyMode = (typeof COPY_MODES)[number];
export type CopyStatus = "queued" | "saving" | "done" | "failed";

export interface LocalCopy {
  mode: CopyMode;
  status: CopyStatus;
  /** `cortex-file:` ref of the image or video (page copies live in their own table). */
  file: string | null;
  error: string | null;
  /** 0–1 while saving, when known. */
  progress: number | null;
  /** Bytes stored. */
  size: number | null;
  at: string | null;
}

export interface GalleryPhoto {
  /** `cortex-file:` ref, or an https link when it couldn't be stored. */
  image: string;
  ratio: number | null;
}

export interface Bookmark {
  id: string;
  /** Empty for an uploaded picture that came from nowhere in particular. */
  url: string;
  /** Where a pin points (its own page is `url`), or null. */
  originUrl: string | null;
  title: string;
  description: string;
  kind: Kind;
  /** Display name of the site ("YouTube", "The Verge"). */
  site: string;
  /** Bare host without www. */
  host: string;
  /** Preview picture (`cortex-file:` ref). */
  image: string | null;
  /** Width / height of the preview, so the grid can lay out before it loads. */
  imageRatio: number | null;
  /** A post's other pictures after the preview, in order (an Instagram gallery). */
  gallery: GalleryPhoto[];
  favicon: string | null;
  author: string;
  publishedAt: string | null;
  note: string;
  favourite: boolean;
  status: Status;
  tags: string[];
  categoryIds: string[];
  copy: LocalCopy | null;
  /** Imported, and its page is still to be read (title and picture to come). */
  reading: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Category {
  id: string;
  name: string;
  /** One level of nesting: a sub-collection names its parent. */
  parentId: string | null;
  /** Icon from the shared catalogue (kebab-case), or empty. */
  icon: string;
  /** A palette colour name (SELECT_COLORS), or empty. */
  color: string;
  position: number;
  /** The download schedule saves local copies of what's in it. */
  download: boolean;
  createdAt: string;
}

/** What the server read from a link before it's saved. */
export interface Unfurled {
  url: string;
  title: string;
  description: string;
  kind: Kind;
  site: string;
  host: string;
  /** Remote preview picture (shown in the add dialog; stored when saved). */
  imageUrl: string | null;
  faviconUrl: string | null;
  author: string;
  publishedAt: string | null;
  /** The link points straight at a picture. */
  isImage: boolean;
  /** Already in the library under this id. */
  existingId: string | null;
}

export interface Capabilities {
  /** yt-dlp was found, so videos can be downloaded. */
  video: boolean;
  /** ffmpeg was found: separate video and audio streams can be merged (YouTube above 360p). */
  merge: boolean;
  /** Largest video download, in MB. */
  videoMaxMb: number;
  /** The demo account can't download videos. */
  demo: boolean;
}

/* ------------------------------------------------------------ helpers */

/** Tags are lower case, single-spaced, without a leading #. */
export function normTag(t: string): string {
  return t.replace(/^#+/, "").replace(/\s+/g, " ").trim().toLowerCase().slice(0, 40);
}

const TRACKING = /^(utm_\w+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|igsh|si|feature|ref|ref_src|ref_url|share_id|_r|s|t|is_from_webapp|sender_device|_t|mibextid|rdt|xmt|wt_mc|cmpid|spm)$/i;

/**
 * A stable key for spotting the same link twice: lower-case host without
 * www, no hash, no trailing slash, tracking parameters dropped (YouTube's
 * `t`/`si`, Instagram's `igsh`, every `utm_*`), remaining parameters sorted.
 */
export function urlKey(raw: string): string {
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, "");
    // Instagram's query is only share extras (igsh, img_index, bqrl…), never which post it is.
    const params = onDomain(host, "instagram.com") ? [] : [...u.searchParams.entries()].filter(([k]) => !(TRACKING.test(k) && !(host.includes("youtube.com") && k === "v")));
    params.sort(([a], [b]) => a.localeCompare(b));
    const q = params.length ? `?${params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&")}` : "";
    return `${host}${u.pathname.replace(/\/+$/, "")}${q}`.slice(0, 2000);
  } catch {
    return raw.trim().toLowerCase().slice(0, 2000);
  }
}

export function hostOf(raw: string): string {
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** Whether `host` is `domain` or one of its subdomains. */
export const onDomain = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/**
 * Public video sites yt-dlp may download from, each with the only
 * extractors allowed for it. Anything else is refused before yt-dlp runs,
 * and its generic extractor is never enabled, so it can't be pointed at an
 * arbitrary page or a private address.
 */
export const VIDEO_HOSTS: { domains: string[]; extractors: string[] }[] = [
  { domains: ["youtube.com", "youtu.be", "youtube-nocookie.com"], extractors: ["youtube", "YoutubeYtBe"] },
  { domains: ["tiktok.com"], extractors: ["TikTok", "vm\\.tiktok"] },
  { domains: ["instagram.com"], extractors: ["Instagram"] },
  { domains: ["pinterest.com", "pinterest.co.uk", "pinterest.ca", "pinterest.com.au", "pinterest.de", "pinterest.fr", "pinterest.es", "pinterest.it", "pinterest.jp", "pinterest.nz", "pinterest.ie", "pin.it"], extractors: ["Pinterest"] },
  { domains: ["vimeo.com"], extractors: ["vimeo"] },
  { domains: ["x.com", "twitter.com"], extractors: ["twitter"] },
  { domains: ["reddit.com", "redd.it"], extractors: ["Reddit"] },
  { domains: ["facebook.com", "fb.watch"], extractors: ["facebook", "facebook:reel"] },
  { domains: ["dailymotion.com", "dai.ly"], extractors: ["dailymotion"] },
  { domains: ["streamable.com"], extractors: ["Streamable"] },
  { domains: ["bsky.app"], extractors: ["Bluesky"] },
  { domains: ["twitch.tv"], extractors: ["twitch:clips", "twitch:vod"] },
];

/** The allowed site entry for a URL, or null (only https/http links on a listed domain). */
export function videoHost(raw: string): { domains: string[]; extractors: string[] } | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || (u.port && u.port !== "443" && u.port !== "80")) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  return VIDEO_HOSTS.find((h) => h.domains.some((d) => onDomain(host, d))) ?? null;
}

/** Which copies make sense for an item, best first. */
export function copyModes(b: Pick<Bookmark, "kind" | "url" | "image">, video: boolean): CopyMode[] {
  const canVideo = video && !!b.url && !!videoHost(b.url);
  const out: CopyMode[] = [];
  if (["video", "tiktok", "reel"].includes(b.kind)) {
    if (canVideo) out.push("video");
    if (b.image) out.push("image");
    return out;
  }
  if (b.kind === "image" || b.kind === "pin") {
    if (b.image || b.url) out.push("image");
    if (canVideo) out.push("video");
    return out;
  }
  if (b.url) out.push("page");
  if (canVideo && b.kind === "post") out.push("video");
  if (b.image) out.push("image");
  return out;
}

/** YouTube video id from any of its link shapes, for the inline player. */
export function youtubeId(raw: string): string | null {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\.|^m\./, "");
    if (host === "youtu.be") return /^[\w-]{11}$/.test(u.pathname.slice(1)) ? u.pathname.slice(1) : null;
    if (!onDomain(host, "youtube.com") && !onDomain(host, "youtube-nocookie.com")) return null;
    const v = u.searchParams.get("v");
    if (v && /^[\w-]{11}$/.test(v)) return v;
    const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/** Vimeo video id, for the inline player. */
export function vimeoId(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (!onDomain(u.hostname.toLowerCase(), "vimeo.com")) return null;
    const m = u.pathname.match(/^\/(?:video\/)?(\d{5,12})(?:\/|$)/);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

/** Plain text of everything searchable on an item (the web app filters with it). */
export function searchText(b: Bookmark, categoryNames: string[] = []): string {
  return [b.title, b.description, b.url, b.originUrl ?? "", b.site, b.author, b.note, ...b.tags, ...categoryNames].join(" ").toLowerCase();
}

/* ------------------------------------------------------------ pinterest */

export interface PinterestBoard {
  id: string;
  name: string;
  description: string;
  privacy: string;
  pinCount: number;
  cover: string | null;
  selected: boolean;
  /** Pins from this board already in Bookmarks. */
  imported: number;
  collectionId: string | null;
  collectionName: string | null;
  lastSyncedAt: string | null;
  firstSeenAt: string;
}

export interface PinterestState {
  /** An app (ID and secret) is saved. */
  configured: boolean;
  clientId: string;
  connected: boolean;
  username: string | null;
  accountType: string | null;
  connectedAt: string | null;
  boardsAt: string | null;
  callsToday: number;
  sync: {
    status: "idle" | "running" | "waiting" | "failed";
    error: string | null;
    /** The board being read. */
    board: string | null;
    boardsLeft: number;
    seen: number;
    added: number;
    total: number;
    resumeAt: string | null;
  };
  /** The daily check for new pins (selected boards, plus new boards when `newBoards`). */
  daily: { on: boolean; newBoards: boolean; lastAt: string | null; nextAt: string | null };
  lastSyncAt: string | null;
  lastSyncAdded: number | null;
}

/* ------------------------------------------------------------ downloads */

/** Presets for the download schedule: how many copies a batch queues, and how often. */
export const DOWNLOAD_PACES = [
  { id: "gentle", label: "Gentle", batch: 30, everyMinutes: 30 },
  { id: "steady", label: "Steady", batch: 60, everyMinutes: 15 },
  { id: "quick", label: "Quick", batch: 120, everyMinutes: 10 },
] as const;
export type DownloadPace = (typeof DOWNLOAD_PACES)[number]["id"];
/** Videos are heavier on the site: at most this many per batch. */
export const VIDEOS_PER_BATCH = 5;

export interface DownloadPlan {
  enabled: boolean;
  pace: DownloadPace;
  batch: number;
  everyMinutes: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  /** In collections marked for download. */
  total: number;
  done: number;
  waiting: number;
  inFlight: number;
  failed: number;
}

export interface StorageUse {
  /** Preview pictures and site icons. */
  previews: number;
  /** Downloaded pictures, videos and saved pages. */
  copies: number;
  total: number;
  copiesCount: number;
  /** Everything this person has stored in Cortex (all apps). */
  account: number;
  /** Free space on the server's data disk, when it can tell. */
  diskFree: number | null;
}
