import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { videoHost } from "../shared/types";

/*
 * Video downloads with yt-dlp. Cortex runs on the public internet, so this
 * is locked down:
 * - only links on a fixed list of public video sites (`VIDEO_HOSTS`), and
 *   only those sites' extractors (`--use-extractors`): the generic
 *   extractor never runs, so yt-dlp can't be pointed at an arbitrary page;
 * - every request it makes goes through `ctx.publicProxy()` (public
 *   addresses, ports 80/443), because a site can still name any media
 *   address (a Bluesky author chooses their own media host);
 * - `execFile` with a fixed argument list (no shell), the URL after `--`;
 * - no config files, plugins, cookies, cache or exec hooks; a clean
 *   environment whose HOME is the job's own temp dir;
 * - one video (`--no-playlist`; playlist and channel extractors are never
 *   enabled), no live streams, at most 720p on the short side, a size cap enforced both by
 *   yt-dlp and by watching the bytes, and a wall-clock timeout;
 * - output only inside a fresh temp dir, which is always removed.
 * Callers refuse demo accounts and run one download at a time per person.
 */

const env = process.env;
export const VIDEO_MAX_MB = Math.max(10, Math.min(4096, Number(env.VIDEO_DOWNLOAD_MAX_MB) || 300));
const TIMEOUT_MS = Math.max(60, Number(env.VIDEO_DOWNLOAD_TIMEOUT_S) || 900) * 1000;

export interface Tools {
  ytdlp: string | null;
  ffmpeg: string | null;
  version: string;
  /** Flags this yt-dlp knows (older builds lack some). */
  flags: Set<string>;
}

async function executable(p: string): Promise<boolean> {
  try {
    await access(p, constants.X_OK);
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
}

async function onPath(name: string): Promise<string | null> {
  for (const dir of (env.PATH ?? "").split(delimiter)) {
    if (!dir) continue;
    const p = join(dir, name);
    if (await executable(p)) return p;
  }
  return null;
}

function run(file: string, args: string[], timeout = 15_000): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout, maxBuffer: 2 * 1024 * 1024, env: cleanEnv(tmpdir()) }, (_err, stdout) => resolve(String(stdout ?? "")));
  });
}

function cleanEnv(home: string): NodeJS.ProcessEnv {
  return { PATH: env.PATH ?? "/usr/local/bin:/usr/bin:/bin", HOME: home, XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home, LANG: "C.UTF-8", LC_ALL: "C.UTF-8", PYTHONDONTWRITEBYTECODE: "1", PYTHONNOUSERSITE: "1" };
}

let tools: Promise<Tools> | null = null;

/** Finds yt-dlp (YTDLP_PATH or PATH) and ffmpeg (FFMPEG_PATH or PATH) once. */
export function findTools(): Promise<Tools> {
  tools ??= (async () => {
    const ytdlp = env.YTDLP_PATH ? ((await executable(env.YTDLP_PATH)) ? env.YTDLP_PATH : null) : await onPath("yt-dlp");
    const ffmpeg = env.FFMPEG_PATH ? ((await executable(env.FFMPEG_PATH)) ? env.FFMPEG_PATH : null) : await onPath("ffmpeg");
    if (!ytdlp) return { ytdlp: null, ffmpeg, version: "", flags: new Set<string>() };
    const version = (await run(ytdlp, ["--version"])).trim().split("\n")[0] ?? "";
    const help = await run(ytdlp, ["--help"]);
    const flags = new Set([...help.matchAll(/--[a-z][a-z-]+/g)].map((m) => m[0]));
    if (!version) console.warn(`[bookmarks] ${ytdlp} didn't answer --version; video downloads are off`);
    return { ytdlp: version ? ytdlp : null, ffmpeg, version, flags };
  })();
  return tools;
}

export class VideoError extends Error {}

/** A readable reason from yt-dlp's output. */
function reason(out: string): string {
  const err = out.match(/ERROR:\s*(.+)/g)?.pop()?.replace(/^ERROR:\s*(\[[^\]]+\]\s*)?([\w-]+:\s*)?/, "") ?? "";
  if (/larger than max-filesize|File is larger/i.test(out)) return `The video is larger than the ${VIDEO_MAX_MB} MB limit.`;
  if (/does not pass filter|is_live|live event|is live/i.test(out)) return "Live streams can't be saved.";
  if (/unsupported url/i.test(err)) return "That link isn't a video that can be saved.";
  if (/private/i.test(err)) return "This video is private.";
  if (/sign in|log ?in|cookies|age|confirm your/i.test(err)) return "The site wants you to sign in to see this video.";
  if (/no video formats|no video could be found|there's no video/i.test(err)) return "No video found at this link.";
  if (/not available|removed|unavailable|404/i.test(err)) return "The video isn't available any more.";
  if (/requested format is not available/i.test(err)) return "No downloadable format for this video.";
  return err ? err.slice(0, 240) : "The download failed.";
}

export interface Downloaded {
  bytes: Buffer;
  type: "video/mp4" | "video/webm";
  ext: "mp4" | "webm";
}

/**
 * Downloads one video into memory (then the caller stores it with
 * ctx.files.save). `onProgress` gets 0–1 when the size is known.
 */
export async function downloadVideo(url: string, proxy: string, onProgress: (share: number | null) => void, signal?: AbortSignal): Promise<Downloaded> {
  const t = await findTools();
  if (!t.ytdlp) throw new VideoError("Video downloads aren't set up on this server.");
  const site = videoHost(url);
  if (!site) throw new VideoError("Videos can only be saved from YouTube, TikTok, Instagram, Pinterest, Vimeo, X, Reddit, Facebook and a few other video sites.");

  const dir = await mkdtemp(join(tmpdir(), "cortex-video-"));
  const cap = VIDEO_MAX_MB * 1024 * 1024;
  // Best up to 720 on the short side (portrait TikToks and reels are 720 wide,
  // 1280 tall; a height filter refused them all), preferring H.264/AAC in mp4
  // because browsers can't all play H.265. `res:720` falls back to the
  // smallest format above when nothing is that small.
  const format = t.ffmpeg ? "bv*+ba/b" : "b";
  const sort = "vcodec:h264,res:720,acodec:aac,ext:mp4:m4a";
  const has = (f: string) => t.flags.has(f);
  const args = [
    "--ignore-config",
    ...(has("--no-plugin-dirs") ? ["--no-plugin-dirs"] : []),
    "--no-cache-dir",
    "--no-cookies",
    ...(has("--no-cookies-from-browser") ? ["--no-cookies-from-browser"] : []),
    ...(has("--no-exec") ? ["--no-exec"] : []),
    // Every request yt-dlp makes goes through Cortex's public-only proxy: a site
    // can name any media address, and yt-dlp's own requests skip ctx.outbound.
    "--proxy",
    proxy,
    // Its own downloader for every protocol, so ffmpeg never fetches anything.
    ...(has("--downloader") ? ["--downloader", "native"] : []),
    "--use-extractors",
    site.extractors.join(","),
    "--no-playlist",
    "--match-filters",
    "!is_live & !was_live",
    "--max-filesize",
    `${VIDEO_MAX_MB}M`,
    "--socket-timeout",
    "20",
    "--retries",
    "2",
    "--fragment-retries",
    "3",
    "--no-mtime",
    "--restrict-filenames",
    "--no-warnings",
    "--newline",
    "--progress",
    "--progress-template",
    "download:BMPROG %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s",
    "-f",
    format,
    "-S",
    sort,
    ...(t.ffmpeg ? ["--ffmpeg-location", t.ffmpeg, "--merge-output-format", "mp4"] : []),
    "-P",
    dir,
    "-P",
    `temp:${dir}`,
    "-o",
    "video.%(ext)s",
    "--",
    url,
  ];

  try {
    let output = "";
    await new Promise<void>((resolve, reject) => {
      const child = execFile(t.ytdlp!, args, { cwd: dir, env: cleanEnv(dir), timeout: TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err) => {
        signal?.removeEventListener("abort", onAbort);
        if (err) {
          if (!tooBig) console.warn(`[bookmarks] yt-dlp exited ${(err as NodeJS.ErrnoException).code ?? ""}: ${output.slice(-600).replace(/BMPROG[^\n]*\n/g, "")}`);
          const killed = (err as NodeJS.ErrnoException & { killed?: boolean }).killed;
          reject(new VideoError(tooBig ? `The video is larger than the ${VIDEO_MAX_MB} MB limit.` : killed ? "The download took too long and was stopped." : reason(output)));
        } else resolve();
      });
      let tooBig = false;
      const onAbort = () => child.kill("SIGKILL");
      signal?.addEventListener("abort", onAbort, { once: true });
      let partial = "";
      const onData = (chunk: Buffer | string) => {
        const s = String(chunk);
        output = (output + s).slice(-20_000);
        partial += s;
        const lines = partial.split("\n");
        partial = lines.pop() ?? "";
        for (const line of lines) {
          const m = line.match(/BMPROG (\d+) (\S+) (\S+)/);
          if (!m) continue;
          const done = Number(m[1]);
          const total = Number(m[2]) || Number(m[3]) || 0;
          // belt and braces: yt-dlp can't always know the size up front (HLS)
          if (done > cap * 1.05 || total > cap * 1.05) {
            tooBig = true;
            child.kill("SIGKILL");
          }
          onProgress(total > 0 ? Math.min(1, done / total) : null);
        }
      };
      child.stdout?.on("data", onData);
      child.stderr?.on("data", onData);
    });
    const files = (await readdir(dir)).filter((f) => /^video\.(mp4|webm)$/.test(f));
    if (!files.length) throw new VideoError(/does not pass filter/i.test(output) ? "Live streams can't be saved." : reason(output));
    const file = join(dir, files[0]);
    const { size } = await stat(file);
    if (size > cap * 1.05) throw new VideoError(`The video is larger than the ${VIDEO_MAX_MB} MB limit.`);
    if (size < 1024) throw new VideoError("The download came back empty.");
    const ext = files[0].endsWith(".webm") ? "webm" : "mp4";
    return { bytes: await readFile(file), type: ext === "webm" ? "video/webm" : "video/mp4", ext };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
