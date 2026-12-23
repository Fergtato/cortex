import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@cortex/core";
import { Button, Input } from "@cortex/ui";

/** Saves the instance's TMDB key (the server checks it first). */
export function TmdbKeyForm({ onSaved }: { onSaved?: () => void }) {
  const qc = useQueryClient();
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="wl-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api("/watchlist/config", { method: "PUT", json: { apiKey: key.trim() } });
          await qc.invalidateQueries({ queryKey: ["watchlist"] });
          setKey("");
          onSaved?.();
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <Input label="TMDB API key or read access token" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} invalid={!!error} hint={error ?? "Stored encrypted on this server. It's never sent to browsers."} />
      <div>
        <Button type="submit" variant="primary" disabled={!key.trim() || busy}>
          {busy ? "Checking…" : "Save key"}
        </Button>
      </div>
    </form>
  );
}
