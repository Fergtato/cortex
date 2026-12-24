import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CAPTURE_EVENT, newId, registerSignOutCheck, useSettings, useUserId } from "@cortex/core";
import { CaptureBox } from "./CaptureBox";
import { CaptureToast, type Toast } from "./toast";
import { captureApi, KEY, useCaptures } from "./data";
import { createOutbox, type Draft, type KeyValue } from "./outbox";
import { isCaptureShortcut } from "./shortcut";

/*
 * Capture's state for the whole signed-in app: the device outbox, the inbox
 * count, the capture box and its toast. Mounted even when Capture is off
 * (then it only drains anything already waiting), so keep it cheap.
 */

export interface CaptureState {
  /** Opens the capture box. */
  open(): void;
  /** Captures waiting: on the server plus not yet sent. */
  count: number;
  /** Not yet sent (oldest first). */
  pending: Draft[];
  /** Puts text in the inbox (through the outbox) and shows the toast. */
  save(text: string): void;
  /** Drops a capture that hasn't been sent. */
  discard(id: string): void;
  /** Sends what's waiting now. */
  flush(): Promise<void>;
  online: boolean;
  toast(t: Toast): void;
}

const Ctx = createContext<CaptureState | null>(null);
export const useCapture = () => useContext(Ctx);

/** localStorage, or a stand-in when it's unavailable (private mode): captures then live for the visit. */
function deviceStore(): KeyValue {
  try {
    const k = "cortex.capture.probe";
    localStorage.setItem(k, "1");
    localStorage.removeItem(k);
    return localStorage;
  } catch {
    const m = new Map<string, string>();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
  }
}

function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

const RETRY_MS = 30_000;

export function CaptureProvider({ children }: { children: ReactNode }) {
  const userId = useUserId();
  const qc = useQueryClient();
  const { settings, loaded } = useSettings();
  const enabled = loaded && !settings.disabledModules.includes("capture");
  const online = useOnline();
  const items = useCaptures(enabled);
  const outbox = useMemo(() => (userId ? createOutbox(deviceStore(), userId, newId, () => new Date().toISOString()) : null), [userId]);
  const [pending, setPending] = useState<Draft[]>(() => outbox?.list() ?? []);
  const [boxOpen, setBoxOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);

  const reread = useCallback(() => setPending(outbox?.list() ?? []), [outbox]);
  useEffect(reread, [reread]);

  const flush = useCallback(async () => {
    if (!outbox || !outbox.list().length) return;
    const sent = await outbox.flush(async (d) => void (await captureApi.add(d)));
    reread();
    if (sent) void qc.invalidateQueries({ queryKey: KEY });
  }, [outbox, reread, qc]);

  // Send what's waiting: at start, back on the tab, back online, and every 30 s while anything waits.
  useEffect(() => {
    void flush();
    const visible = () => document.visibilityState === "visible" && void flush();
    const back = () => void flush();
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", back);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", back);
    };
  }, [flush]);
  useEffect(() => {
    if (!pending.length) return;
    const t = window.setInterval(() => void flush(), RETRY_MS);
    return () => window.clearInterval(t);
  }, [pending.length, flush]);

  // Signing out deletes what this device hasn't sent: Account asks first.
  useEffect(() => {
    if (!outbox) return;
    return registerSignOutCheck(() => {
      const n = outbox.list().length;
      return n ? { count: n, message: `${n} capture${n === 1 ? " hasn't" : "s haven't"} been saved yet. Signing out deletes ${n === 1 ? "it" : "them"} from this device.`, clear: () => outbox.clear() } : null;
    });
  }, [outbox]);

  const open = useCallback(() => {
    if (enabled) setBoxOpen(true);
  }, [enabled]);
  useEffect(() => {
    const onOpen = () => open();
    const onKey = (e: KeyboardEvent) => {
      if (!isCaptureShortcut(e)) return;
      e.preventDefault();
      open();
    };
    window.addEventListener(CAPTURE_EVENT, onOpen);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(CAPTURE_EVENT, onOpen);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const save = useCallback(
    (text: string) => {
      if (!outbox || !text.trim()) return;
      outbox.add(text);
      reread();
      // Offline it waits on the device; say so rather than claim the inbox has it.
      setToast({ text: navigator.onLine === false ? "Saved on this device" : "Saved to inbox" });
      void flush();
    },
    [outbox, reread, flush],
  );
  const discard = useCallback(
    (id: string) => {
      outbox?.remove(id);
      reread();
    },
    [outbox, reread],
  );

  const count = (items.data?.length ?? 0) + pending.length;
  const value = useMemo<CaptureState>(() => ({ open, count, pending, save, discard, flush, online, toast: setToast }), [open, count, pending, save, discard, flush, online]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {enabled && <CaptureBox open={boxOpen} onClose={() => setBoxOpen(false)} />}
      <CaptureToast toast={toast} onDone={() => setToast(null)} />
    </Ctx.Provider>
  );
}
