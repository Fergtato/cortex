import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@cortex/ui";
import type { Video } from "../shared/types";
import { ago } from "./format";

/*
 * The trailer player: YouTube's privacy-enhanced embed (youtube-nocookie,
 * allowed in FRAME_HOSTS) in a modal, with the title's other videos one
 * click away. Nothing loads from YouTube until it opens.
 */

export function TrailerModal({ title, videos, initial, onClose }: { title: string; videos: Video[]; initial?: string; onClose: () => void }) {
  const [key, setKey] = useState(initial ?? videos[0]?.key ?? "");
  const current = videos.find((v) => v.key === key) ?? videos[0];
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    // Capture, so an open peek underneath doesn't close too.
    window.addEventListener("keydown", onKey, true);
    close.current?.focus();
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  if (!current) return null;
  const others = videos.slice(0, 8);
  return createPortal(
    <div className="wl-modal-scrim wl-player-scrim" onMouseDown={onClose}>
      <div className="wl-player" role="dialog" aria-modal="true" aria-label={`${title}: ${current.name}`} onMouseDown={(e) => e.stopPropagation()}>
        <header className="wl-player__head">
          <span className="wl-player__titles">
            <strong>{title}</strong>
            <span>
              {current.name}
              {current.publishedAt ? ` · ${ago(current.publishedAt)}` : ""}
            </span>
          </span>
          <a className="cx-btn cx-btn--ghost cx-btn--sm" href={`https://www.youtube.com/watch?v=${encodeURIComponent(current.key)}`} target="_blank" rel="noreferrer">
            <Icon name="arrow-up-right" size={14} />
            <span className="cx-btn__label">YouTube</span>
          </a>
          <button ref={close} type="button" className="cx-btn cx-btn--ghost cx-btn--sm cx-btn--icon" aria-label="Close" onClick={onClose}>
            <Icon name="x" size={14} />
          </button>
        </header>
        <div className="wl-player__frame">
          <iframe
            key={current.key}
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(current.key)}?autoplay=1&rel=0&modestbranding=1&playsinline=1`}
            title={`${title}: ${current.name}`}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
          />
        </div>
        {others.length > 1 && (
          <div className="wl-player__list" role="tablist" aria-label="Videos">
            {others.map((v) => (
              <button key={v.key} type="button" role="tab" aria-selected={v.key === current.key} className="wl-player__item" onClick={() => setKey(v.key)}>
                <Icon name="play" size={12} />
                <span className="wl-player__name">{v.name}</span>
                <span className="wl-player__type">{v.type}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
