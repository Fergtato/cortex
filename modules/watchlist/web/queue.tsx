import { useEffect, useState } from "react";
import { useRouter } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";
import { useQueryClient } from "@tanstack/react-query";
import type { LibraryEntry, MediaType } from "../shared/types";
import { entryToMedia, Poster, titlePath, year } from "./components";
import { libApi, useQueue } from "./data";
import { Frame } from "./views";

/*
 * "Up next": the titles you mean to watch next, in your order. Drag a row (or
 * use the arrows) to reorder. Watching a queued film, finishing a show or
 * stopping it takes it off (the server does that).
 */

const keyOf = (e: { mediaType: MediaType; tmdbId: number }) => `${e.mediaType}:${e.tmdbId}`;

export function QueuePage() {
  const { navigate } = useRouter();
  const qc = useQueryClient();
  const queue = useQueue();
  // Local order while dragging, so rows move before the server answers.
  const [order, setOrder] = useState<string[]>(() => queue.map(keyOf));
  const [dragging, setDragging] = useState<string | null>(null);
  useEffect(() => setOrder(queue.map(keyOf)), [queue]);
  const byKey = new Map(queue.map((e) => [keyOf(e), e]));
  const rows = order.map((k) => byKey.get(k)).filter((e): e is LibraryEntry => !!e);

  const save = async (next: string[]) => {
    setOrder(next);
    await libApi.queueOrder(next);
    void qc.invalidateQueries({ queryKey: ["watchlist", "lib"] });
  };
  const move = (k: string, by: number) => {
    const i = order.indexOf(k);
    const j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    const next = [...order];
    next.splice(j, 0, next.splice(i, 1)[0]);
    void save(next);
  };
  const remove = (k: string) => void save(order.filter((x) => x !== k));

  return (
    <Frame crumbs={["Watchlist", "Up next"]}>
      {rows.length === 0 ? (
        <p className="wl-empty">Nothing queued. Use "Add to Up next" in a title's menu or on its page to line up what to watch next.</p>
      ) : (
        <ol className="wl-queue" aria-label="Up next">
          {rows.map((e, i) => {
            const k = keyOf(e);
            return (
              <li
                key={k}
                className={`wl-queue__row${dragging === k ? " is-dragging" : ""}`}
                draggable
                onDragStart={(ev) => {
                  ev.dataTransfer.effectAllowed = "move";
                  ev.dataTransfer.setData("text/plain", k);
                  setDragging(k);
                }}
                onDragEnd={() => {
                  setDragging(null);
                  if (order.join() !== queue.map(keyOf).join()) void save(order);
                }}
                onDragOver={(ev) => {
                  if (!dragging || dragging === k) return;
                  ev.preventDefault();
                  // Live reorder: the dragged row takes this row's place.
                  setOrder((o) => {
                    const next = o.filter((x) => x !== dragging);
                    next.splice(next.indexOf(k) + (o.indexOf(dragging) < o.indexOf(k) ? 1 : 0), 0, dragging);
                    return next;
                  });
                }}
                onDrop={(ev) => ev.preventDefault()}
              >
                <Icon name="grip" size={14} className="wl-queue__grip" aria-hidden />
                <span className="wl-queue__num">{i + 1}</span>
                <button type="button" className="wl-queue__open" onClick={() => navigate(titlePath(entryToMedia(e)))}>
                  <Poster path={e.posterPath} title={e.title} size="w185" className="wl-queue__poster" />
                  <span className="wl-queue__text">
                    <strong>{e.title}</strong>
                    <span className="wl-muted wl-small">
                      {e.mediaType === "movie" ? "Movie" : "TV"}
                      {year(e.releaseDate) && ` · ${year(e.releaseDate)}`}
                      {e.mediaType === "tv" && e.airedEpisodes ? ` · ${e.watchedCount} / ${e.airedEpisodes} episodes` : ""}
                    </span>
                  </span>
                </button>
                <span className="wl-queue__actions">
                  <Button size="sm" variant="ghost" icon="arrow-up" aria-label={`Move ${e.title} up`} disabled={i === 0} onClick={() => move(k, -1)} />
                  <Button size="sm" variant="ghost" icon="arrow-down" aria-label={`Move ${e.title} down`} disabled={i === rows.length - 1} onClick={() => move(k, 1)} />
                  <Button size="sm" variant="ghost" icon="x" aria-label={`Remove ${e.title} from Up next`} onClick={() => remove(k)} />
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </Frame>
  );
}
