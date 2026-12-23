import { useCallback, useEffect, useRef, useState } from "react";

/*
 * Feedback for timers: short tones through Web Audio, vibration where the
 * device has it, and keeping the screen awake (Wake Lock needs HTTPS, so it
 * is feature-detected). Browsers only allow audio after a tap, so the
 * context is created on the first `unlock()` (call it from a click).
 */

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  if (ctx) return ctx;
  try {
    const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    ctx = C ? new C() : null;
  } catch {
    ctx = null;
  }
  return ctx;
}

/** Call from a user gesture so later tones may play. */
export function unlockAudio() {
  const a = audio();
  if (a && a.state === "suspended") void a.resume().catch(() => {});
}

function tone(freq: number, at: number, length: number, gain = 0.22) {
  const a = audio();
  if (!a) return;
  if (a.state === "suspended") void a.resume().catch(() => {});
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = "sine";
  o.frequency.value = freq;
  const t = a.currentTime + at;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, t + length);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + length + 0.02);
}

export interface Feedback {
  sound: boolean;
  vibrate: boolean;
}

const buzz = (f: Feedback, pattern: number | number[]) => {
  if (f.vibrate && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate(pattern);
    } catch {
      /* not allowed here */
    }
  }
};

/** A short tick for the last seconds of a countdown. */
export function countTick(f: Feedback) {
  if (f.sound) tone(660, 0, 0.12, 0.16);
  buzz(f, 40);
}

/** Work starts. */
export function goSignal(f: Feedback) {
  if (f.sound) {
    tone(880, 0, 0.18);
    tone(1175, 0.16, 0.28);
  }
  buzz(f, [120, 60, 120]);
}

/** Rest starts, or a timer reached zero. */
export function doneSignal(f: Feedback) {
  if (f.sound) {
    tone(784, 0, 0.22);
    tone(523, 0.2, 0.36);
  }
  buzz(f, [220, 80, 220]);
}

/** The whole workout finished. */
export function finishSignal(f: Feedback) {
  if (f.sound) [523, 659, 784, 1046].forEach((hz, i) => tone(hz, i * 0.13, 0.3, 0.2));
  buzz(f, [150, 60, 150, 60, 300]);
}

type Lock = { release: () => Promise<void> };

/** Keeps the screen on while mounted (when the browser allows it). */
export function useWakeLock(enabled = true): "on" | "off" | "unsupported" {
  const [state, setState] = useState<"on" | "off" | "unsupported">("off");
  useEffect(() => {
    if (!enabled) return;
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<Lock> } }).wakeLock;
    if (!wl || !window.isSecureContext) {
      setState("unsupported");
      return;
    }
    let lock: Lock | null = null;
    let alive = true;
    const get = () =>
      wl
        .request("screen")
        .then((l) => {
          if (!alive) return void l.release();
          lock = l;
          setState("on");
        })
        .catch(() => setState("off"));
    void get();
    const onVis = () => document.visibilityState === "visible" && void get();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVis);
      void lock?.release().catch(() => {});
    };
  }, [enabled]);
  return state;
}

/**
 * A countdown driven by timestamps, so a throttled background tab still
 * lands on time. `onSecond` fires as each of the last seconds begins
 * (3, 2, 1); `onDone` once at zero.
 */
export function useCountdown(opts: { onDone?: () => void; onSecond?: (s: number) => void } = {}) {
  const [state, setState] = useState<{ total: number; endsAt: number; left: number | null } | null>(null);
  const [, setTick] = useState(0);
  const cb = useRef(opts);
  cb.current = opts;
  const lastSecond = useRef<number | null>(null);

  const running = !!state && state.left === null;
  useEffect(() => {
    if (!running || !state) return;
    const h = window.setInterval(() => {
      const left = state.endsAt - Date.now();
      const s = Math.ceil(left / 1000);
      if (left <= 0) {
        window.clearInterval(h);
        setState((st) => (st ? { ...st, left: 0 } : st));
        lastSecond.current = null;
        cb.current.onDone?.();
        return;
      }
      if (s <= 3 && s !== lastSecond.current) {
        lastSecond.current = s;
        cb.current.onSecond?.(s);
      }
      setTick((t) => t + 1);
    }, 100);
    return () => window.clearInterval(h);
  }, [running, state]);

  const start = useCallback((seconds: number) => {
    lastSecond.current = null;
    setState({ total: seconds * 1000, endsAt: Date.now() + seconds * 1000, left: null });
  }, []);
  const pause = useCallback(() => setState((s) => (s && s.left === null ? { ...s, left: Math.max(0, s.endsAt - Date.now()) } : s)), []);
  const resume = useCallback(() => setState((s) => (s && s.left !== null && s.left > 0 ? { ...s, endsAt: Date.now() + s.left, left: null } : s)), []);
  const add = useCallback(
    (seconds: number) =>
      setState((s) => {
        if (!s) return s;
        const d = seconds * 1000;
        if (s.left !== null) return { ...s, total: Math.max(1000, s.total + d), left: Math.max(1000, s.left + d) };
        return { ...s, total: Math.max(1000, s.total + d), endsAt: Math.max(Date.now() + 1000, s.endsAt + d) };
      }),
    [],
  );
  const stop = useCallback(() => setState(null), []);

  const remaining = !state ? 0 : state.left !== null ? state.left : Math.max(0, state.endsAt - Date.now());
  return { active: !!state, running, paused: !!state && state.left !== null && state.left > 0, finished: !!state && state.left === 0, remaining, total: state?.total ?? 0, start, pause, resume, add, stop };
}
