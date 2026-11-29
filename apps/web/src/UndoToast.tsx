import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { restoreFromTrash, useRouter, type TrashedDetail } from "@cortex/core";
import { Button } from "@cortex/ui";

/*
 * "Moved to trash · Undo" after any delete the server kept (see core trash).
 * Shown for 8 seconds; Undo restores it and refreshes every query.
 */

const SHOW_MS = 8000;

export function UndoToast() {
  const qc = useQueryClient();
  const { navigate } = useRouter();
  const [item, setItem] = useState<TrashedDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const on = (e: Event) => {
      setItem((e as CustomEvent<TrashedDetail>).detail);
      setError(null);
    };
    window.addEventListener("cortex:trashed", on);
    return () => window.removeEventListener("cortex:trashed", on);
  }, []);
  useEffect(() => {
    if (!item || busy) return;
    const t = setTimeout(() => setItem(null), SHOW_MS);
    return () => clearTimeout(t);
  }, [item, busy]);

  if (!item) return null;
  const undo = async () => {
    setBusy(true);
    try {
      await restoreFromTrash(item.id);
      await qc.invalidateQueries();
      setItem(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cx-toast" role="status" aria-live="polite">
      <span className="cx-toast__text">{error ?? (item.title ? `Deleted "${item.title}"` : "Deleted")}</span>
      <Button size="sm" variant="ghost" onClick={undo} disabled={busy}>
        {busy ? "Restoring…" : "Undo"}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => (setItem(null), navigate("/settings/trash"))}>
        Trash
      </Button>
      <Button size="sm" variant="ghost" icon="x" aria-label="Dismiss" onClick={() => setItem(null)} />
    </div>
  );
}
