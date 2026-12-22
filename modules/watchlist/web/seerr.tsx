import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@cortex/core";
import { Button } from "@cortex/ui";
import { SEERR_LABELS, type SeerrState } from "../shared/integrations";
import type { MediaType } from "../shared/types";
import { errorMessage, useSeerrStatus, type SeerrStatus } from "./media";
import "./integrations.css";

/*
 * A title on Seerr: its request/availability state, and a Request button
 * when nothing is requested yet. Renders nothing unless Seerr is connected
 * (so never for demo accounts).
 */

/** States where asking again makes sense. */
const REQUESTABLE: SeerrState[] = ["none", "declined", "failed"];

export function SeerrRequest({ type, id, size = "md" }: { type: MediaType; id: number; size?: "sm" | "md" }) {
  const status = useSeerrStatus(type, id);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = status.data;
  if (!s?.configured || !s.state) {
    // Seerr connected but unreachable: say so quietly rather than hiding the feature.
    return status.isError ? <span className="wl-seerr__err">Seerr: {errorMessage(status.error)}</span> : null;
  }

  const request = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await api<SeerrStatus>(`/watchlist/integrations/seerr/request/${type}/${id}`, { method: "POST", json: {} });
      qc.setQueriesData({ queryKey: ["watchlist", "seerr", type, id] }, next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <span className="wl-seerr">
      {REQUESTABLE.includes(s.state) && (
        <Button size={size} variant="secondary" icon="download" onClick={request} disabled={busy}>
          {busy ? "Requesting…" : s.state === "none" ? "Request on Seerr" : "Request again"}
        </Button>
      )}
      {s.state !== "none" && (
        <span className="wl-seerr__state" data-state={s.state}>
          <span className="wl-seerr__dot" aria-hidden />
          {s.link ? (
            <a href={s.link} target="_blank" rel="noreferrer" title="Open in Seerr">
              Seerr · {SEERR_LABELS[s.state]}
            </a>
          ) : (
            `Seerr · ${SEERR_LABELS[s.state]}`
          )}
        </span>
      )}
      {error && (
        <span className="wl-seerr__err" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
