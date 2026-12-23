import { useRef, useState } from "react";
import { useRouter } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import type { TrailerItem } from "../shared/types";
import { titlePath, useGridColumns, useImg } from "./components";
import { useTrailers } from "./data";
import { ago, daysUntil, fmtDateShort } from "./format";
import { TrailerModal } from "./player";

/*
 * "New trailers" on Watchlist's home: the newest official trailers of films
 * coming soon or in cinemas and shows on the air (server: /tmdb/trailers).
 * Each card plays in place; the title opens the title's page.
 */

export function TrailerRow() {
  const q = useTrailers();
  const grid = useRef<HTMLDivElement>(null);
  const cols = useGridColumns(grid, true);
  const [expanded, setExpanded] = useState(false);
  const [playing, setPlaying] = useState<TrailerItem | null>(null);
  const items = q.data ?? [];
  if (q.isError || (q.data && !items.length)) return null;
  const shown = expanded ? items : items.slice(0, cols);
  return (
    <section className="wl-row">
      <header className="wl-row__head">
        <h2 className="cx-label">New trailers</h2>
        {items.length > cols && (
          <Button size="sm" variant="ghost" iconRight={expanded ? "arrow-up" : "chevron-down"} onClick={() => setExpanded((e) => !e)}>
            {expanded ? "Show less" : `See all ${items.length}`}
          </Button>
        )}
      </header>
      <div ref={grid} className="wl-trailers">
        {q.isPending && Array.from({ length: cols }, (_, i) => <div key={i} className="wl-tcard wl-tcard--skeleton" aria-hidden><span className="wl-skel wl-tcard__img" /><span className="wl-skel wl-skel--line" /></div>)}
        {shown.map((t) => (
          <TrailerCard key={`${t.media.mediaType}:${t.media.id}:${t.video.key}`} item={t} onPlay={() => setPlaying(t)} />
        ))}
      </div>
      {playing && <TrailerModal title={playing.media.title} videos={[playing.video]} onClose={() => setPlaying(null)} />}
    </section>
  );
}

function TrailerCard({ item, onPlay }: { item: TrailerItem; onPlay: () => void }) {
  const { navigate } = useRouter();
  const img = useImg();
  const [loaded, setLoaded] = useState(false);
  const { media, video } = item;
  const src = img(media.backdropPath, "w780") ?? img(media.posterPath, "w500");
  const days = media.releaseDate ? daysUntil(media.releaseDate) : null;
  const when = days === null ? null : days > 0 ? `Out ${fmtDateShort(media.releaseDate)}` : media.mediaType === "movie" && days > -45 ? "In cinemas" : null;
  return (
    <div className="wl-tcard">
      <button type="button" className={`wl-tcard__img${loaded ? " is-loaded" : ""}`} onClick={onPlay} aria-label={`Play ${video.name} for ${media.title}`}>
        {src && <img src={src} alt="" loading="lazy" decoding="async" onLoad={() => setLoaded(true)} />}
        <span className="wl-tcard__shade" />
        <span className="wl-tcard__play" aria-hidden>
          <Icon name="play" size={16} />
        </span>
        <span className="wl-tcard__kind">{video.type === "Teaser" ? "Teaser" : "Trailer"}</span>
      </button>
      <div className="wl-tcard__meta">
        <button type="button" className="wl-tcard__title" onClick={() => navigate(titlePath(media))}>
          {media.title}
        </button>
        <span className="wl-tcard__sub">
          {[media.mediaType === "movie" ? "Movie" : "TV", ago(video.publishedAt), when].filter(Boolean).join(" · ")}
        </span>
      </div>
    </div>
  );
}
