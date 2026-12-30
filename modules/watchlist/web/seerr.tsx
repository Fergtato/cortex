import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@cortex/core";
import { Button } from "hexium";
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

/** One season's download button or state, on the show's season list. Nothing without Seerr. */
export function SeerrSeason({ id, season }: { id: number; season: number }) {
  const status = useSeerrStatus("tv", id);
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const s = status.data;
  if (!s?.configured || !s.state || s.state === "blocked") return null;
  // A show Seerr has in full may not list its seasons one by one.
  const state = s.seasons?.[season] ?? (s.state === "available" ? "available" : "none");
  if (!REQUESTABLE.includes(state))
    return (
      <span className="wl-seerr__state" data-state={state} title={`Season ${season} on Seerr: ${SEERR_LABELS[state]}`}>
        <span className="wl-seerr__dot" aria-hidden />
        {SEASON_LABELS[state] ?? SEERR_LABELS[state]}
      </span>
    );
  const request = async () => {
    setBusy(true);
    setError(null);
    try {
      const next = await api<SeerrStatus>(`/watchlist/integrations/seerr/request/tv/${id}`, { method: "POST", json: { seasons: season } });
      qc.setQueriesData({ queryKey: ["watchlist", "seerr", "tv", id] }, next);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="ghost" icon="download" onClick={request} disabled={busy} aria-label={`Request season ${season} on Seerr`} title={error ?? `Request season ${season} on Seerr`}>
        {busy ? "Requesting…" : error ? "Try again" : "Request"}
      </Button>
      {error && (
        <span className="wl-seerr__err" role="alert">
          {error}
        </span>
      )}
    </>
  );
}

const SEASON_LABELS: Partial<Record<SeerrState, string>> = { pending: "Awaiting approval", processing: "On its way", partial: "Partly available" };
