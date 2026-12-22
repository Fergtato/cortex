import { useState } from "react";
import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import { isFileRef, storedSrc, uploadFile } from "@cortex/core";
import { EIcon } from "./icons";
import { MediaPlaceholder, normalizeUrl } from "./MediaPlaceholder";

/*
 * Video and file blocks. Videos are YouTube or Vimeo (the only frame hosts
 * the CSP allows, see FRAME_HOSTS in apps/server/src/security.ts), a video
 * file uploaded to Cortex, or an https link to an .mp4/.webm. Stored HTML is
 * re-checked when it's read back, so a hand-edited page can't embed other
 * hosts. Players stay inert (a poster and a play button) until clicked, so
 * an iframe never swallows clicks meant for the page.
 */

const OWN = "[data-nx-own]";

/* ---------------------------------------------------------------- video */

export type VideoRef = { kind: "youtube" | "vimeo"; id: string; start?: number } | { kind: "file"; src: string };

export function parseVideo(raw: string | null | undefined): VideoRef | null {
  if (!raw) return null;
  if (isFileRef(raw)) return { kind: "file", src: raw };
  const u = normalizeUrl(raw);
  if (!u) return null;
  const host = u.hostname.replace(/^(www\.|m\.)/, "");
  const ytId = (s: string | null | undefined) => (s && /^[\w-]{11}$/.test(s) ? s : null);
  const start = Number.parseInt(u.searchParams.get("t") ?? u.searchParams.get("start") ?? "", 10);
  const withStart = Number.isFinite(start) && start > 0 ? { start } : {};
  if (host === "youtu.be") {
    const id = ytId(u.pathname.slice(1).split("/")[0]);
    return id ? { kind: "youtube", id, ...withStart } : null;
  }
  if (host === "youtube.com" || host === "youtube-nocookie.com" || host === "music.youtube.com") {
    const parts = u.pathname.split("/").filter(Boolean);
    const id = u.pathname === "/watch" ? ytId(u.searchParams.get("v")) : ["embed", "shorts", "live", "v"].includes(parts[0]) ? ytId(parts[1]) : null;
    return id ? { kind: "youtube", id, ...withStart } : null;
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const m = u.pathname.match(/(?:^|\/)(\d{5,12})(?:\/|$)/);
    return m ? { kind: "vimeo", id: m[1] } : null;
  }
  if (u.protocol === "https:" && /\.(mp4|webm|m4v|mov|ogv)$/i.test(u.pathname)) return { kind: "file", src: u.href };
  return null;
}

/** The canonical string kept in the page for a video. */
function videoSrc(v: VideoRef): string {
  if (v.kind === "file") return v.src;
  if (v.kind === "youtube") return `https://www.youtube.com/watch?v=${v.id}${v.start ? `&t=${v.start}` : ""}`;
  return `https://vimeo.com/${v.id}`;
}

function VideoView({ node, updateAttributes, deleteNode, selected, editor }: NodeViewProps) {
  const ref = parseVideo(node.attrs.src);
  const [playing, setPlaying] = useState(false);
  if (!ref) {
    return (
      <NodeViewWrapper className="nx-media" data-nx-own="" contentEditable={false}>
        <MediaPlaceholder
          icon="video"
          label="Video"
          accept="video/mp4,video/webm"
          uploadLabel="Upload video"
          linkPlaceholder="Paste a YouTube or Vimeo link"
          linkNote="YouTube, Vimeo, or an https link to an .mp4 or .webm file."
          onFile={async (file) => {
            if (!/^video\/(mp4|webm)$/.test(file.type)) return "Use an MP4 or WebM video";
            updateAttributes({ src: await uploadFile(file, file.name || "video") });
          }}
          onLink={(raw) => {
            const v = parseVideo(raw);
            if (!v) return "That link isn't a YouTube or Vimeo video, or a video file";
            updateAttributes({ src: videoSrc(v) });
          }}
          onRemove={deleteNode}
        />
      </NodeViewWrapper>
    );
  }
  const label = ref.kind === "youtube" ? "YouTube" : ref.kind === "vimeo" ? "Vimeo" : "Video";
  const fileSrc = ref.kind === "file" ? storedSrc(ref.src) : undefined;
  return (
    <NodeViewWrapper className={`nx-video${selected ? " is-selected" : ""}`} contentEditable={false}>
      <div className="nx-video__frame">
        {playing && ref.kind !== "file" ? (
          <iframe
            src={
              ref.kind === "youtube"
                ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(ref.id)}?autoplay=1&rel=0${ref.start ? `&start=${ref.start}` : ""}`
                : `https://player.vimeo.com/video/${encodeURIComponent(ref.id)}?autoplay=1&dnt=1`
            }
            title={label}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
            data-nx-own=""
          />
        ) : ref.kind === "file" ? (
          <video src={fileSrc} controls preload="metadata" data-nx-own="" />
        ) : (
          <>
            {ref.kind === "youtube" ? <img src={`https://i.ytimg.com/vi/${encodeURIComponent(ref.id)}/hqdefault.jpg`} alt="" draggable={false} /> : <span className="nx-video__blank" />}
            <button type="button" className="nx-video__play" aria-label={`Play ${label} video`} data-nx-own="" onClick={() => setPlaying(true)}>
              <EIcon name="play" size={22} />
            </button>
          </>
        )}
      </div>
      <div className="nx-video__meta">
        <EIcon name="video" size={13} />
        <span>{label}</span>
        {ref.kind !== "file" && (
          <a className="nx-video__link" href={videoSrc(ref)} target="_blank" rel="noopener noreferrer" data-nx-own="">
            Open
            <EIcon name="external" size={12} />
          </a>
        )}
        {playing && (
          <button type="button" className="nx-video__stop" data-nx-own="" onClick={() => setPlaying(false)}>
            Stop
          </button>
        )}
        {editor.isEditable && (
          <button type="button" className="nx-icon-btn nx-video__del" title="Delete video" aria-label="Delete video" data-nx-own="" onClick={() => deleteNode()}>
            <EIcon name="trash" size={14} />
          </button>
        )}
      </div>
    </NodeViewWrapper>
  );
}

export const VideoEmbed = Node.create({
  name: "videoEmbed",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      src: {
        default: null,
        parseHTML: (el) => {
          const v = parseVideo(el.getAttribute("data-src"));
          return v ? videoSrc(v) : null;
        },
        renderHTML: (attrs) => (attrs.src ? { "data-src": attrs.src } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-video]" }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", { "data-video": "", ...HTMLAttributes }];
  },

  addNodeView() {
    return ReactNodeViewRenderer(VideoView, { stopEvent: ({ event }) => !!(event.target as Element | null)?.closest?.(OWN) });
  },
});

/* ----------------------------------------------------------------- file */

export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n < 10 && i > 0 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

function FileView({ node, updateAttributes, deleteNode, selected, editor }: NodeViewProps) {
  const src = node.attrs.src as string | null;
  if (!src || !isFileRef(src)) {
    return (
      <NodeViewWrapper className="nx-media" data-nx-own="" contentEditable={false}>
        <MediaPlaceholder
          icon="paperclip"
          label="File"
          uploadLabel="Choose a file"
          onFile={async (file) => {
            const ref = await uploadFile(file, file.name || "file");
            updateAttributes({ src: ref, name: file.name || "file", size: file.size, type: file.type || "" });
          }}
          onRemove={deleteNode}
        />
      </NodeViewWrapper>
    );
  }
  const name = (node.attrs.name as string) || "File";
  const href = storedSrc(src);
  return (
    <NodeViewWrapper className={`nx-file${selected ? " is-selected" : ""}`} contentEditable={false}>
      <span className="nx-file__icon">
        <EIcon name="file" size={18} />
      </span>
      <span className="nx-file__text">
        <span className="nx-file__name">{name}</span>
        <span className="nx-file__meta">{[formatBytes(node.attrs.size), (node.attrs.type as string)?.split("/")[1]?.toUpperCase()].filter(Boolean).join(" · ")}</span>
      </span>
      <a className="nx-btn" href={href} download={name} data-nx-own="">
        <EIcon name="download" size={14} />
        Download
      </a>
      {editor.isEditable && (
        <button type="button" className="nx-icon-btn" title="Delete file" aria-label="Delete file" data-nx-own="" onClick={() => deleteNode()}>
          <EIcon name="trash" size={14} />
        </button>
      )}
    </NodeViewWrapper>
  );
}

export const FileBlock = Node.create({
  name: "fileBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      src: { default: null, parseHTML: (el) => (isFileRef(el.getAttribute("data-src")) ? el.getAttribute("data-src") : null), renderHTML: (a) => (a.src ? { "data-src": a.src } : {}) },
      name: { default: "", parseHTML: (el) => el.getAttribute("data-name") ?? "", renderHTML: (a) => (a.name ? { "data-name": a.name } : {}) },
      size: { default: 0, parseHTML: (el) => Number(el.getAttribute("data-size")) || 0, renderHTML: (a) => (a.size ? { "data-size": String(a.size) } : {}) },
      type: { default: "", parseHTML: (el) => el.getAttribute("data-type") ?? "", renderHTML: (a) => (a.type ? { "data-type": a.type } : {}) },
    };
  },

  parseHTML() {
    return [{ tag: "div[data-file]" }];
  },

  renderHTML({ node, HTMLAttributes }) {
    return ["div", { "data-file": "", ...HTMLAttributes }, node.attrs.name || "File"];
  },

  renderText({ node }) {
    return node.attrs.name || "";
  },

  addNodeView() {
    return ReactNodeViewRenderer(FileView, { stopEvent: ({ event }) => !!(event.target as Element | null)?.closest?.(OWN) });
  },
});
