import { useEffect, useMemo, useRef, useState } from "react";
import { PageFrame, useRouter } from "@cortex/core";
import { Button, Segmented } from "@cortex/ui";
import { clockTime } from "../shared/types";
import { Field, NumberInput, Ring } from "./components";
import { BASE, usePrefs } from "./data";
import { countTick, doneSignal, finishSignal, goSignal, unlockAudio, useCountdown, useWakeLock, type Feedback } from "./sound";

/*
 * Standalone timers: intervals (work/rest × rounds, with presets), a
 * stopwatch with laps, and a countdown. The mode lives in the address.
 * Settings are remembered on this device.
 */

type Mode = "interval" | "stopwatch" | "countdown";

const PRESETS = [
  { id: "tabata", label: "Tabata", work: 20, rest: 10, rounds: 8 },
  { id: "4020", label: "40 / 20", work: 40, rest: 20, rounds: 10 },
  { id: "3030", label: "30 / 30", work: 30, rest: 30, rounds: 10 },
  { id: "emom", label: "EMOM 10", work: 60, rest: 0, rounds: 10 },
];

const LS = "cortex.health.timers";
function readLocal<T>(fallback: T): T {
  try {
    return { ...fallback, ...(JSON.parse(localStorage.getItem(LS) ?? "{}") as Partial<T>) };
  } catch {
    return fallback;
  }
}
function writeLocal(v: unknown) {
  try {
    localStorage.setItem(LS, JSON.stringify(v));
  } catch {
    /* storage off */
  }
}

export function TimersPage() {
  const { search, navigate } = useRouter();
  const mode = (new URLSearchParams(search).get("mode") as Mode) || "interval";
  return (
    <PageFrame
      crumbs={["Health", "Timers"]}
      actions={
        <Segmented
          size="sm"
          aria-label="Timer"
          value={mode}
          onChange={(v) => navigate(`${BASE}/timers${v === "interval" ? "" : `?mode=${v}`}`, { replace: true })}
          options={[
            { value: "interval", label: "Intervals" },
            { value: "stopwatch", label: "Stopwatch" },
            { value: "countdown", label: "Countdown" },
          ]}
        />
      }
    >
      <div className="hl-root hl-timers">{mode === "stopwatch" ? <Stopwatch /> : mode === "countdown" ? <Countdown /> : <Intervals />}</div>
    </PageFrame>
  );
}

function useFeedback(): Feedback {
  const { prefs } = usePrefs();
  return { sound: prefs.sound, vibrate: prefs.vibrate };
}

interface Phase {
  kind: "prep" | "work" | "rest";
  seconds: number;
  round: number;
}

function phasesOf(work: number, rest: number, rounds: number, prep: number): Phase[] {
  const out: Phase[] = [];
  if (prep) out.push({ kind: "prep", seconds: prep, round: 1 });
  for (let r = 1; r <= rounds; r++) {
    out.push({ kind: "work", seconds: work, round: r });
    if (rest && r < rounds) out.push({ kind: "rest", seconds: rest, round: r });
  }
  return out;
}

function Intervals() {
  const fb = useFeedback();
  const [cfg, setCfg] = useState(() => readLocal({ work: 40, rest: 20, rounds: 8, prep: 10 }));
  const phases = useMemo(() => phasesOf(cfg.work, cfg.rest, cfg.rounds, cfg.prep), [cfg]);
  const [idx, setIdx] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  const idxRef = useRef<number | null>(null);
  idxRef.current = idx;
  const wake = useWakeLock(idx !== null);
  const cd = useCountdown({
    onSecond: () => countTick(fb),
    onDone: () => {
      const i = idxRef.current;
      if (i === null) return;
      const next = phases[i + 1];
      if (!next) {
        finishSignal(fb);
        setIdx(null);
        setDone(true);
        return;
      }
      if (next.kind === "work") goSignal(fb);
      else doneSignal(fb);
      setIdx(i + 1);
      cd.start(next.seconds);
    },
  });
  useEffect(() => writeLocal(cfg), [cfg]);
  const set = (patch: Partial<typeof cfg>) => setCfg({ ...cfg, ...patch });
  const start = () => {
    unlockAudio();
    setDone(false);
    setIdx(0);
    cd.start(phases[0].seconds);
    if (phases[0].kind === "work") goSignal(fb);
  };
  const reset = () => {
    cd.stop();
    setIdx(null);
  };
  const ph = idx !== null ? phases[idx] : null;
  const totalLeft = ph ? cd.remaining / 1000 + phases.slice((idx ?? 0) + 1).reduce((n, p) => n + p.seconds, 0) : phases.reduce((n, p) => n + p.seconds, 0);
  const tone = ph?.kind === "work" ? "accent" : "ink";

  return (
    <div className={`hl-timer hl-timer--${ph?.kind ?? "idle"}`}>
      <div className="hl-timer__face">
        <Ring value={ph ? cd.remaining / cd.total : 1} size={300} stroke={10} tone={tone} label={ph ? `${ph.kind}, ${Math.ceil(cd.remaining / 1000)} seconds` : "Interval timer"}>
          <span className="hl-timer__phase">{ph ? (ph.kind === "prep" ? "Get ready" : ph.kind === "work" ? "Work" : "Rest") : done ? "Done" : "Ready"}</span>
          <span className="hl-timer__big">{clockTime(ph ? cd.remaining / 1000 : cfg.work)}</span>
          <span className="hl-timer__sub">{ph ? `Round ${ph.round} of ${cfg.rounds}` : `${cfg.rounds} rounds`}</span>
        </Ring>
        <span className="hl-muted hl-timer__total">Total {clockTime(totalLeft)}</span>
        <div className="hl-row hl-timer__controls">
          {ph ? (
            <>
              <Button onClick={reset}>Reset</Button>
              <Button variant="primary" icon={cd.paused ? "play" : undefined} className="hl-timer__main" onClick={() => (cd.paused ? cd.resume() : cd.pause())}>
                {cd.paused ? "Resume" : "Pause"}
              </Button>
              <Button
                onClick={() => {
                  cd.stop();
                  const next = phases[(idx ?? 0) + 1];
                  if (!next) return reset();
                  setIdx((idx ?? 0) + 1);
                  cd.start(next.seconds);
                }}
              >
                Skip
              </Button>
            </>
          ) : (
            <Button variant="primary" bracket icon="play" className="hl-timer__main" onClick={start}>
              Start
            </Button>
          )}
        </div>
        {ph && wake === "unsupported" && <p className="hl-muted hl-small">Keep-awake needs HTTPS: your screen may dim.</p>}
      </div>
      <aside className="hl-timer__setup" aria-disabled={!!ph}>
        <span className="cx-label">Presets</span>
        <div className="hl-chips">
          {PRESETS.map((p) => (
            <button key={p.id} type="button" className={`hl-chip${cfg.work === p.work && cfg.rest === p.rest && cfg.rounds === p.rounds ? " is-on" : ""}`} disabled={!!ph} onClick={() => set({ work: p.work, rest: p.rest, rounds: p.rounds })}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="hl-timer__fields">
          <Field label="Work">
            <NumberInput stepper step={5} min={5} max={3600} value={cfg.work} onChange={(v) => set({ work: Math.max(5, v ?? 5) })} label="Work seconds" suffix="s" />
          </Field>
          <Field label="Rest">
            <NumberInput stepper step={5} max={3600} value={cfg.rest} onChange={(v) => set({ rest: v ?? 0 })} label="Rest seconds" suffix="s" />
          </Field>
          <Field label="Rounds">
            <NumberInput stepper min={1} max={100} value={cfg.rounds} onChange={(v) => set({ rounds: Math.max(1, v ?? 1) })} label="Rounds" />
          </Field>
          <Field label="Get ready">
            <NumberInput stepper step={5} max={60} value={cfg.prep} onChange={(v) => set({ prep: v ?? 0 })} label="Get ready seconds" suffix="s" />
          </Field>
        </div>
      </aside>
    </div>
  );
}

function Stopwatch() {
  const [startAt, setStartAt] = useState<number | null>(null);
  const [acc, setAcc] = useState(0);
  const [laps, setLaps] = useState<number[]>([]);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (startAt === null) return;
    const h = window.setInterval(() => setTick((t) => t + 1), 50);
    return () => window.clearInterval(h);
  }, [startAt]);
  const elapsed = acc + (startAt !== null ? Date.now() - startAt : 0);
  const fmt = (ms: number) => `${clockTime(Math.floor(ms / 1000))}.${String(Math.floor((ms % 1000) / 10)).padStart(2, "0")}`;
  const lastLapAt = laps.reduce((a, b) => a + b, 0);
  return (
    <div className="hl-timer hl-timer--stopwatch">
      <div className="hl-timer__face">
        <Ring value={(elapsed % 60_000) / 60_000} size={300} stroke={10} tone="accent" label="Stopwatch">
          <span className="hl-timer__phase">{startAt !== null ? "Running" : elapsed ? "Stopped" : "Ready"}</span>
          <span className="hl-timer__big hl-timer__big--ms">{fmt(elapsed)}</span>
          {laps.length > 0 && <span className="hl-timer__sub">Lap {laps.length + 1} · {fmt(elapsed - lastLapAt)}</span>}
        </Ring>
        <div className="hl-row hl-timer__controls">
          <Button disabled={!elapsed} onClick={() => (startAt !== null ? setLaps([...laps, elapsed - lastLapAt]) : (setAcc(0), setLaps([])))}>
            {startAt !== null ? "Lap" : "Reset"}
          </Button>
          <Button
            variant="primary"
            icon={startAt === null ? "play" : undefined}
            className="hl-timer__main"
            onClick={() => {
              if (startAt === null) setStartAt(Date.now());
              else {
                setAcc(elapsed);
                setStartAt(null);
              }
            }}
          >
            {startAt === null ? (elapsed ? "Resume" : "Start") : "Stop"}
          </Button>
        </div>
      </div>
      {laps.length > 0 && (
        <aside className="hl-timer__setup">
          <span className="cx-label">Laps</span>
          <ol className="hl-laps">
            {laps
              .map((l, i) => ({ l, i }))
              .reverse()
              .map(({ l, i }) => (
                <li key={i} className={l === Math.min(...laps) && laps.length > 1 ? "is-best" : ""}>
                  <span>Lap {i + 1}</span>
                  <span>{fmt(l)}</span>
                </li>
              ))}
          </ol>
        </aside>
      )}
    </div>
  );
}

function Countdown() {
  const fb = useFeedback();
  const [mins, setMins] = useState<number | null>(5);
  const [secs, setSecs] = useState<number | null>(0);
  const [over, setOver] = useState(false);
  const cd = useCountdown({ onSecond: () => countTick(fb), onDone: () => (doneSignal(fb), setOver(true)) });
  useWakeLock(cd.running);
  const total = (mins ?? 0) * 60 + (secs ?? 0);
  const start = (s = total) => {
    if (!s) return;
    unlockAudio();
    setOver(false);
    cd.start(s);
  };
  return (
    <div className="hl-timer hl-timer--countdown">
      <div className="hl-timer__face">
        <Ring value={cd.active && !cd.finished ? cd.remaining / cd.total : over ? 0 : 1} size={300} stroke={10} tone={over ? "negative" : "accent"} label="Countdown">
          <span className="hl-timer__phase">{over ? "Time" : cd.paused ? "Paused" : cd.running ? "Running" : "Ready"}</span>
          <span className="hl-timer__big">{clockTime(cd.active ? cd.remaining / 1000 : total)}</span>
        </Ring>
        <div className="hl-row hl-timer__controls">
          {cd.active && !cd.finished ? (
            <>
              <Button onClick={() => cd.stop()}>Reset</Button>
              <Button variant="primary" className="hl-timer__main" icon={cd.paused ? "play" : undefined} onClick={() => (cd.paused ? cd.resume() : cd.pause())}>
                {cd.paused ? "Resume" : "Pause"}
              </Button>
              <Button onClick={() => cd.add(60)}>+1 min</Button>
            </>
          ) : (
            <Button variant="primary" bracket icon="play" className="hl-timer__main" disabled={!total} onClick={() => start()}>
              {over ? "Again" : "Start"}
            </Button>
          )}
        </div>
      </div>
      <aside className="hl-timer__setup">
        <span className="cx-label">Quick</span>
        <div className="hl-chips">
          {[1, 2, 3, 5, 10, 15, 20, 30].map((m) => (
            <button key={m} type="button" className="hl-chip" onClick={() => (setMins(m), setSecs(0), start(m * 60))}>
              {m} min
            </button>
          ))}
        </div>
        <div className="hl-timer__fields">
          <Field label="Minutes">
            <NumberInput stepper max={600} value={mins} onChange={setMins} label="Minutes" />
          </Field>
          <Field label="Seconds">
            <NumberInput stepper step={5} max={59} value={secs} onChange={setSecs} label="Seconds" />
          </Field>
        </div>
      </aside>
    </div>
  );
}
