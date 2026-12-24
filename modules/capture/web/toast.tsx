import { useEffect, useState } from "react";
import { Button, Icon } from "@cortex/ui";

/* "Saved to inbox" / "Added to Groceries · Open", the shell's toast look. */

export interface Toast {
  text: string;
  open?: () => void;
}

const SHOW_MS = 5000;
const LEAVE_MS = 180;

export function CaptureToast({ toast, onDone }: { toast: Toast | null; onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  const [hover, setHover] = useState(false);
  useEffect(() => setLeaving(false), [toast]);
  useEffect(() => {
    if (!toast || hover) return;
    const t = setTimeout(() => setLeaving(true), SHOW_MS);
    return () => clearTimeout(t);
  }, [toast, hover]);
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(onDone, LEAVE_MS);
    return () => clearTimeout(t);
  }, [leaving, onDone]);
  if (!toast) return null;
  return (
    <div className={`cx-toast cx-floating cp-toast${leaving ? " is-leaving" : ""}`} role="status" aria-live="polite" onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}>
      <Icon name="check" size={15} className="cx-toast__icon" />
      <span className="cx-toast__text">{toast.text}</span>
      {toast.open && (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            toast.open?.();
            setLeaving(true);
          }}
        >
          Open
        </Button>
      )}
    </div>
  );
}
