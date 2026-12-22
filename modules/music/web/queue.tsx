import { useRouter } from "@cortex/core";
import { Button } from "@cortex/ui";
import { Blank } from "./cards";
import { BASE, bytes, errorText, useMusicState, useQueue } from "./data";
import { Frame } from "./views";

/** What Lidarr is downloading right now, refreshed every 10 seconds. */
export function QueuePage() {
  const state = useMusicState();
  const connected = !!state.data?.lidarr;
  const q = useQueue(connected);
  const { navigate } = useRouter();
  return (
    <Frame crumbs={[{ label: "Music", to: BASE }, "Downloads"]} title="Downloads" subtitle="What Lidarr is downloading now.">
      {!connected && state.data && (
        <Blank icon="download" title="Lidarr isn't connected">
          <Button variant="secondary" onClick={() => navigate("/settings/connections/music.lidarr")}>
            Connect Lidarr
          </Button>
        </Blank>
      )}
      {q.isError && <p className="mu-error">{errorText(q.error)}</p>}
      {q.data && !q.data.length && <Blank icon="download" title="Nothing downloading">Albums Lidarr finds show up here while they download.</Blank>}
      {q.data && q.data.length > 0 && (
        <ul className="mu-queue">
          {q.data.map((i) => (
            <li key={i.id} className={`mu-queue__item${i.error ? " is-bad" : ""}`}>
              <span className="mu-queue__text">
                <strong>{i.albumTitle || "Unknown album"}</strong>
                <span className="mu-sub">{[i.artistName, i.status, i.size ? bytes(i.size) : null, i.timeLeft ? `${i.timeLeft} left` : null].filter(Boolean).join(" · ")}</span>
                {i.error && <span className="mu-error">{i.error}</span>}
              </span>
              <span className="mu-queue__pct">{Math.round(i.progress * 100)}%</span>
              <span className="mu-progress__bar mu-queue__bar" aria-hidden>
                <span style={{ width: `${Math.round(i.progress * 100)}%` }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Frame>
  );
}
