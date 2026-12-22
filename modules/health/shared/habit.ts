import { addDays, weekStartOf } from "./types";

/*
 * The workout habit: a target number of active days a week. A week counts
 * when it reaches the target; the streak is the run of such weeks up to now.
 * The current week only breaks the streak once it's over, so Monday morning
 * never shows zero.
 */

export interface Habit {
  /** Active days so far this week. */
  thisWeek: number;
  /** Weekly streak in weeks. */
  streak: number;
  longest: number;
  /** Days with something logged, per week, oldest first (for charts). */
  weeks: { start: string; days: number; met: boolean }[];
  /** Total active days in the period. */
  activeDays: number;
}

export function habit(active: Iterable<string>, today: string, weekStart: number, target: number, weeksBack = 52): Habit {
  const set = new Set(active);
  const thisStart = weekStartOf(today, weekStart);
  const weeks: Habit["weeks"] = [];
  for (let w = weeksBack - 1; w >= 0; w--) {
    const start = addDays(thisStart, -7 * w);
    let days = 0;
    for (let d = 0; d < 7; d++) if (set.has(addDays(start, d))) days++;
    weeks.push({ start, days, met: days >= Math.max(1, target) });
  }
  const cur = weeks[weeks.length - 1];
  let streak = cur.met ? 1 : 0;
  for (let i = weeks.length - 2; i >= 0 && weeks[i].met; i--) streak++;
  let longest = 0;
  let run = 0;
  for (const w of weeks) {
    run = w.met ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  let activeDays = 0;
  for (const d of set) if (d >= weeks[0].start && d <= today) activeDays++;
  return { thisWeek: cur.days, streak, longest, weeks, activeDays };
}
