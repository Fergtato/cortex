import { useState } from "react";
import { useDialog } from "@cortex/core";
import { Icon } from "hexium";
import type { Track } from "../shared/types";
import "./song.css";
import { errorText, useMusicActions, useMusicState } from "./data";

/** A track row's download button: the song's single, or its album if the person agrees. Only with Lidarr connected. */
export function RequestSong({ track }: { track: Track }) {
  const lidarr = useMusicState().data?.lidarr;
  const act = useMusicActions();
  const dialog = useDialog();
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const [note, setNote] = useState("");
  if (!lidarr || !track.artistId) return null;
  const artist = { artistDeezerId: track.artistId, artistName: track.artistName };
  const ask = async () => {
    setState("busy");
    setNote("");
    try {
      const r = await act.requestSong({ ...artist, title: track.title });
      if (r.result === "album-only") {
        if (!track.albumTitle) throw new Error(r.reason);
        if (!(await dialog.confirm(`${r.reason} Download the whole of "${track.albumTitle}" instead?`, { confirmLabel: "Download album" }))) return setState("idle");
        await act.requestAlbum({ ...artist, title: track.albumTitle, picture: null });
      }
      setState("done");
    } catch (e) {
      setState("error");
      setNote(errorText(e));
    }
  };
  const label = state === "done" ? `Requested ${track.title}` : state === "busy" ? "Requesting…" : `Download ${track.title}`;
  return (
    <>
      <button type="button" className={`mu-get is-${state}`} aria-label={label} title={note || label} disabled={state === "busy" || state === "done"} onClick={() => void ask()}>
        <Icon name={state === "done" ? "check" : "download"} size={14} />
      </button>
      {note && (
        <span className="mu-get__err mu-error" role="alert">
          {note}
        </span>
      )}
    </>
  );
}
