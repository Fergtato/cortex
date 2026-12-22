import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { restoreFromTrash, useRouter, type TrashedDetail } from "@cortex/core";
import { Button, Icon } from "@cortex/ui";

/*
 * "Moved to trash · Undo" after any delete the server kept (see core trash).
 * Shown for 8 seconds (paused while the pointer is on it); Undo restores it
 * and refreshes every query.
 */

const SHOW_MS = 8000;
const LEAVE_MS = 180;

export function UndoToast() {
  const qc = useQueryClient();
  const { navigate } = useRouter();
  const [item, setItem] = useState<TrashedDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const dismiss = () => setLeaving(true);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => (setItem(null), setLeaving(false)), LEAVE_MS);
    return () => clearTimeout(t);
  }, [leaving]);

  useEffect(() => {
    const on = (e: Event) => {
      setItem((e as CustomEvent<TrashedDetail>).detail);
      setError(null);
      setLeaving(false);
    };
    window.addEventListener("cortex:trashed", on);
    return () => window.removeEventListener("cortex:trashed", on);
  }, []);
  useEffect(() => {
    if (!item || busy || hover) return;
    const t = setTimeout(dismiss, SHOW_MS);
    return () => clearTimeout(t);
  }, [item, busy, hover]);

  if (!item) return null;
  const undo = async () => {
    setBusy(true);
    try {
      await restoreFromTrash(item.id);
      await qc.invalidateQueries();
      dismiss();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      className={`cx-toast cx-floating${leaving ? " is-leaving" : ""}`}
      role="status"
      aria-live="polite"
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
    >
      <Icon name={error ? "x" : "trash"} size={15} className="cx-toast__icon" />
      <span className="cx-toast__text">{error ?? (item.title ? `Deleted "${item.title}"` : "Deleted")}</span>
      <Button size="sm" variant="ghost" onClick={undo} disabled={busy}>
        {busy ? "Restoring…" : "Undo"}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => (dismiss(), navigate("/settings/trash"))}>
        Trash
      </Button>
      <Button size="sm" variant="ghost" icon="x" aria-label="Dismiss" onClick={dismiss} />
    </div>
  );
}
