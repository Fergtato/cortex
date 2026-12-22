import { useLayoutEffect, useMemo, useRef } from "react";
import { PageFrame, useRouter } from "@cortex/core";
import { dateLocale, BarChart, Button } from "@cortex/ui";
import { habit } from "../shared/habit";
import { addDays, formatWeight, weekStartOf } from "../shared/types";
import { dayLabel, Empty, NumberInput, SectionHead } from "./components";
import { BASE, today, usePrefs, useProgress, useSessions } from "./data";
import { dayMap, Heatmap, WeekDots } from "./heatmap";

/* Progress: the workout habit (target days a week, streaks, heatmap), weekly charts and your records. */

const shortDate = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(dateLocale(), { day: "numeric", month: "short" });

export function useHabit() {
  const { prefs } = usePrefs();
  const t = today();
  const from = addDays(weekStartOf(t, prefs.weekStart), -7 * 52);
  const sessions = useSessions({ from });
  const days = useMemo(() => dayMap(sessions.data ?? []), [sessions.data]);
  const h = useMemo(() => habit(days.keys(), t, prefs.weekStart, prefs.weeklyTarget, 52), [days, t, prefs.weekStart, prefs.weeklyTarget]);
  return { habit: h, days, sessions, today: t, prefs };
}

function WeekChart({ title, weeks, value, format, t, weekStart }: { title: string; weeks: { start: string }[]; value: (i: number) => number; format: (v: number) => string; t: string; weekStart: number }) {
  const cur = weekStartOf(t, weekStart);
  const bars = weeks.map((w, i) => ({ key: w.start, label: shortDate(w.start), value: value(i), highlight: w.start === cur }));
  return (
    <section className="hl-chartcard">
      <SectionHead title={title} meta="Last 12 weeks" />
      <BarChart bars={bars} format={format} formatTick={format} height={180} label={title} />
      <table className="cx-sr">
        <caption>{title}</caption>
        <tbody>
          {weeks.map((w, i) => (
            <tr key={w.start}>
              <th>Week of {shortDate(w.start)}</th>
              <td>{format(value(i))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function ProgressPage() {
  const { navigate } = useRouter();
  const { habit: h, days, today: t, prefs, sessions } = useHabit();
  // On a narrow screen the year scrolls sideways: open on the recent weeks.
  const heatRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = heatRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [days.size]);
  const { setPrefs, loaded } = usePrefs();
  const p = useProgress(prefs.weekStart);
  const weeks12 = (p.data?.weeks ?? []).slice(-12);
  const u = prefs.units;
  const thisWeekSet = useMemo(() => new Set(days.keys()), [days]);
  const target = prefs.weeklyTarget;
  return (
    <PageFrame crumbs={["Health", "Progress"]}>
      <div className="hl-root">
        <section className="hl-habit">
          <div className="hl-habit__week">
            <span className="cx-label">This week</span>
            <div className="hl-habit__count">
              <span className="hl-habit__big">{h.thisWeek}</span>
              <span className="hl-muted">of {target} days</span>
            </div>
            <WeekDots days={thisWeekSet} today={t} weekStart={prefs.weekStart} />
          </div>
          <div className="hl-habit__stat">
            <span className="cx-label">Streak</span>
            <span className="hl-habit__big">{h.streak}</span>
            <span className="hl-muted">{h.streak === 1 ? "week" : "weeks"} on target</span>
          </div>
          <div className="hl-habit__stat">
            <span className="cx-label">Longest</span>
            <span className="hl-habit__big">{h.longest}</span>
            <span className="hl-muted">{h.longest === 1 ? "week" : "weeks"}</span>
          </div>
          <div className="hl-habit__stat">
            <span className="cx-label">Active days</span>
            <span className="hl-habit__big">{h.activeDays}</span>
            <span className="hl-muted">last 12 months</span>
          </div>
          <label className="hl-habit__target">
            <span className="cx-label">Weekly target</span>
            <NumberInput stepper value={target} min={1} max={7} onChange={(v) => loaded && v && setPrefs({ weeklyTarget: v })} label="Workout days a week" suffix="days" />
          </label>
        </section>

        <section className="hl-heatcard">
          <SectionHead title="Activity" meta="Last 12 months" />
          <div className="hl-heatscroll" ref={heatRef}>
            <Heatmap days={days} today={t} weekStart={prefs.weekStart} weeks={52} />
          </div>
          <div className="hl-heat__legend" aria-hidden>
            <span>Less</span>
            {[0, 1, 2, 3, 4].map((l) => (
              <span key={l} className={`hl-heat__cell lv-${l}`} />
            ))}
            <span>More</span>
          </div>
        </section>

        {sessions.isSuccess && !sessions.data?.length ? (
          <Empty icon="flame" title="No progress to show yet" action={<Button variant="primary" icon="dumbbell" onClick={() => navigate(`${BASE}/workouts`)}>Go to workouts</Button>}>
            Finish a workout or log an activity and your streaks, weekly totals and records build up here.
          </Empty>
        ) : (
          <>
            <div className="hl-charts">
              <WeekChart title="Workouts" weeks={weeks12} value={(i) => weeks12[i].sessions} format={(v) => String(Math.round(v))} t={t} weekStart={prefs.weekStart} />
              <WeekChart title="Minutes" weeks={weeks12} value={(i) => weeks12[i].minutes} format={(v) => `${Math.round(v)}`} t={t} weekStart={prefs.weekStart} />
              <WeekChart title={`Volume (${u})`} weeks={weeks12} value={(i) => Math.round(u === "lb" ? weeks12[i].volume * 2.2046 : weeks12[i].volume)} format={(v) => (v >= 10000 ? `${Math.round(v / 1000)}k` : Math.round(v).toLocaleString())} t={t} weekStart={prefs.weekStart} />
            </div>
            <section>
              <SectionHead title="Records" meta={p.data?.bests.length ? `${p.data.bests.length} exercises` : undefined} />
              {p.data?.bests.length ? (
                <div className="hl-tablewrap">
                  <table className="hl-table">
                    <thead>
                      <tr>
                        <th>Exercise</th>
                        <th className="is-num">Heaviest</th>
                        <th className="is-num">Est. 1RM</th>
                        <th className="is-num">Most reps</th>
                        <th className="is-num">Sessions</th>
                        <th className="is-num">Last</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.data.bests.map((b) => (
                        <tr key={b.exerciseId} onClick={() => navigate(`${BASE}/exercises/${b.exerciseId}`)} className="is-link">
                          <td>{b.name}</td>
                          <td className="is-num">{b.weight !== null ? formatWeight(b.weight, u) : "—"}</td>
                          <td className="is-num">{b.e1rm !== null ? formatWeight(b.e1rm, u) : "—"}</td>
                          <td className="is-num">{b.reps ?? (b.seconds ? `${b.seconds} s` : "—")}</td>
                          <td className="is-num">{b.sessions}</td>
                          <td className="is-num">{b.lastDate ? dayLabel(b.lastDate, t, { weekday: false }) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="hl-muted hl-small">Records appear once you've logged sets with reps and weights.</p>
              )}
            </section>
          </>
        )}
      </div>
    </PageFrame>
  );
}
