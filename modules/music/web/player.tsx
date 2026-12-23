import { useSyncExternalStore } from "react";
import { api } from "@cortex/core";
import { Icon } from "@cortex/ui";
import type { Track } from "../shared/types";

/*
 * Thirty-second previews. One audio element for the whole app, so starting
 * a track stops the last; the preview link is asked for at the moment of
 * playing because Deezer's links expire after a few minutes. Playback only
 * ever starts from a click.
 */

interface State {
  track: Track | null;
  status: "idle" | "loading" | "playing" | "error";
  progress: number;
}

let state: State = { track: null, status: "idle", progress: 0 };
const listeners = new Set<() => void>();
const set = (s: Partial<State>) => {
  state = { ...state, ...s };
  listeners.forEach((l) => l());
};
let audio: HTMLAudioElement | null = null;

function el() {
  if (audio) return audio;
  audio = new Audio();
  audio.preload = "none";
  audio.addEventListener("timeupdate", () => audio && audio.duration && set({ progress: audio.currentTime / audio.duration }));
  audio.addEventListener("ended", () => set({ status: "idle", progress: 0 }));
  audio.addEventListener("error", () => state.status !== "idle" && set({ status: "error" }));
  return audio;
}

export async function play(track: Track) {
  const a = el();
  if (state.track?.id === track.id && state.status === "playing") return stop();
  a.pause();
  set({ track, status: "loading", progress: 0 });
  try {
    const { url } = await api<{ url: string }>(`/music/preview/${track.id}`);
    if (state.track?.id !== track.id) return; // another track was pressed meanwhile
    a.src = url;
    await a.play();
    set({ status: "playing" });
  } catch {
    if (state.track?.id === track.id) set({ status: "error" });
  }
}

export function stop() {
  audio?.pause();
  set({ status: "idle", progress: 0 });
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function usePlayer() {
  return useSyncExternalStore(subscribe, () => state);
}

/** The play button on a track row: shows loading and playing, and toggles. */
export function PlayButton({ track, className }: { track: Track; className?: string }) {
  const p = usePlayer();
  const mine = p.track?.id === track.id;
  const on = mine && (p.status === "playing" || p.status === "loading");
  if (!track.hasPreview) return <span className={`mu-play is-none ${className ?? ""}`} aria-hidden />;
  return (
    <button
      type="button"
      className={`mu-play${on ? " is-on" : ""}${mine && p.status === "error" ? " is-error" : ""} ${className ?? ""}`}
      aria-label={on ? `Stop the preview of ${track.title}` : `Play a preview of ${track.title}`}
      title={mine && p.status === "error" ? "The preview didn't play" : on ? "Stop" : "Preview"}
      onClick={(e) => {
        e.stopPropagation();
        void play(track);
      }}
    >
      <Icon name={on ? "square" : "play"} size={on ? 10 : 12} />
    </button>
  );
}

/** A slim bar at the foot of Music while a preview plays. */
export function NowPlaying() {
  const p = usePlayer();
  if (!p.track || p.status === "idle") return null;
  const t = p.track;
  return (
    <div className="mu-now" role="status">
      {t.cover ? <img src={t.cover} alt="" /> : <span className="mu-now__ph" />}
      <span className="mu-now__text">
        <strong>{t.title}</strong>
        <span>{p.status === "error" ? "This preview didn't play" : `${t.artistName} · Preview`}</span>
      </span>
      <span className="mu-now__bar" aria-hidden>
        <span style={{ width: `${Math.round(p.progress * 100)}%` }} />
      </span>
      <button type="button" className="mu-play is-on" aria-label="Stop the preview" onClick={stop}>
        <Icon name="x" size={12} />
      </button>
    </div>
  );
}
