import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useModulePrefs } from "@cortex/core";
import {
  dayKey,
  DEFAULT_PREFS,
  EXERCISE_IMG_BASE,
  type Appointment,
  type Doctor,
  type DoseLog,
  type Exercise,
  type ExerciseBest,
  type Food,
  type FoodHit,
  type HealthPrefs,
  type HealthRecord,
  type LoggedSet,
  type MealEntry,
  type Medication,
  type NewRecord,
  type Session,
  type SessionSummary,
  type Workout,
} from "../shared/types";
import { storedSrc } from "@cortex/core";

/* Health data: TanStack queries under ["health", …]; every write invalidates its family. */

export const BASE = "/health";
export const KEY = ["health"] as const;
const H = "/health";

export const today = () => dayKey(new Date());

export function usePrefs() {
  return useModulePrefs<HealthPrefs>("health", DEFAULT_PREFS);
}

/* ------------------------------------------------------------ exercises */

/** The built-in library (cached by the browser for a day) plus your own. */
export function useExercises() {
  const lib = useQuery({ queryKey: [...KEY, "library"], queryFn: () => api<{ exercises: Exercise[] }>(`${H}/exercises`).then((r) => r.exercises), staleTime: Infinity, gcTime: Infinity });
  const custom = useQuery({ queryKey: [...KEY, "exercises", "custom"], queryFn: () => api<{ exercises: Exercise[] }>(`${H}/exercises/custom`).then((r) => r.exercises) });
  const all = useMemo(() => [...(custom.data ?? []), ...(lib.data ?? [])], [lib.data, custom.data]);
  const byId = useMemo(() => new Map(all.map((e) => [e.id, e])), [all]);
  return { all, byId, custom: custom.data ?? [], isPending: lib.isPending || custom.isPending, isError: lib.isError };
}

export interface ExerciseDetail {
  exercise: Exercise;
  history: { best: ExerciseBest | null; sessions: { id: string; date: string; name: string; sets: LoggedSet[] }[] };
}

export function useExercise(id: string) {
  return useQuery({ queryKey: [...KEY, "exercises", "detail", id], queryFn: () => api<ExerciseDetail>(`${H}/exercises/${encodeURIComponent(id)}`), retry: 1 });
}

/** Photo `i` (0 or 1) of an exercise, or undefined when it has none. */
export function exercisePhoto(e: Pick<Exercise, "id" | "photos" | "photo" | "custom"> | undefined, i = 0): string | undefined {
  if (!e) return undefined;
  if (e.custom) return i === 0 ? storedSrc(e.photo) : undefined;
  return e.photos > i ? `${EXERCISE_IMG_BASE}/${e.id}/${i}.jpg` : undefined;
}

/* ------------------------------------------------------------- workouts */

export function useWorkouts() {
  return useQuery({ queryKey: [...KEY, "workouts"], queryFn: () => api<{ workouts: Workout[] }>(`${H}/workouts`).then((r) => r.workouts) });
}

export function usePlayData(id: string) {
  return useQuery({
    queryKey: [...KEY, "play", id],
    queryFn: () => api<{ workout: Workout; exercises: Exercise[]; last: Record<string, LoggedSet[]> }>(`${H}/workouts/${id}/play`),
    staleTime: 60_000,
    retry: 1,
  });
}

export function useSessions(opts: { from?: string; to?: string; workoutId?: string; limit?: number } = {}) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(opts)) if (v !== undefined) p.set(k, String(v));
  return useQuery({ queryKey: [...KEY, "sessions", p.toString()], queryFn: () => api<{ sessions: SessionSummary[] }>(`${H}/sessions?${p}`).then((r) => r.sessions) });
}

export function useSession(id: string) {
  return useQuery({ queryKey: [...KEY, "sessions", "one", id], queryFn: () => api<Session>(`${H}/sessions/${id}`), retry: 1 });
}

export interface Progress {
  weeks: { start: string; sessions: number; minutes: number; volume: number }[];
  bests: ExerciseBest[];
}

export function useProgress(weekStart: number) {
  const t = today();
  return useQuery({ queryKey: [...KEY, "sessions", "progress", t, weekStart], queryFn: () => api<Progress>(`${H}/progress?today=${t}&weekStart=${weekStart}`) });
}

/* ------------------------------------------------------------------ food */

export function useMeals(date: string) {
  return useQuery({ queryKey: [...KEY, "meals", date], queryFn: () => api<{ meals: MealEntry[] }>(`${H}/meals?date=${date}`).then((r) => r.meals) });
}

export function useMealTotals(from: string, to: string) {
  return useQuery({ queryKey: [...KEY, "meals", "totals", from, to], queryFn: () => api<{ days: { date: string; kcal: number; protein: number; carbs: number; fat: number }[] }>(`${H}/meals/totals?from=${from}&to=${to}`).then((r) => r.days) });
}

export function useFoods() {
  return useQuery({ queryKey: [...KEY, "foods"], queryFn: () => api<{ foods: Food[] }>(`${H}/foods`).then((r) => r.foods) });
}

export function useRecentFoods() {
  return useQuery({ queryKey: [...KEY, "meals", "recent"], queryFn: () => api<{ foods: Pick<MealEntry, "name" | "kcal" | "protein" | "carbs" | "fat" | "foodId">[] }>(`${H}/foods/recent`).then((r) => r.foods) });
}

export function useFoodSearch(q: string) {
  return useQuery({ queryKey: [...KEY, "foodsearch", q], queryFn: () => api<{ results: FoodHit[] }>(`${H}/foods/search?q=${encodeURIComponent(q)}`).then((r) => r.results), enabled: q.trim().length > 1, staleTime: 10 * 60_000, retry: 0 });
}

/* ------------------------------------------------------------------ care */

export function useMeds() {
  return useQuery({ queryKey: [...KEY, "meds"], queryFn: () => api<{ meds: Medication[] }>(`${H}/meds`).then((r) => r.meds) });
}

export function useDoses(from: string, to: string) {
  return useQuery({ queryKey: [...KEY, "doses", from, to], queryFn: () => api<{ doses: DoseLog[] }>(`${H}/doses?from=${from}&to=${to}`).then((r) => r.doses) });
}

export function useDoctors() {
  return useQuery({ queryKey: [...KEY, "doctors"], queryFn: () => api<{ doctors: Doctor[] }>(`${H}/doctors`).then((r) => r.doctors) });
}

export function useAppointments() {
  return useQuery({ queryKey: [...KEY, "appointments"], queryFn: () => api<{ appointments: Appointment[] }>(`${H}/appointments`).then((r) => r.appointments) });
}

export function useRecords() {
  return useQuery({ queryKey: [...KEY, "records"], queryFn: () => api<{ records: HealthRecord[] }>(`${H}/records`).then((r) => r.records) });
}

/* --------------------------------------------------------------- writes */

type Method = "POST" | "PATCH" | "DELETE";

/**
 * One mutation hook for every write: `run(method, path, json, families)`.
 * Families are query-key parts to refresh afterwards (["workouts"], ["meals"]).
 */
export function useWrite() {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: ({ method, path, json }: { method: Method; path: string; json?: unknown; families: string[] }) => api<any>(`${H}${path}`, { method, json }),
    onSettled: (_d, _e, v) => Promise.all(v.families.map((f) => qc.invalidateQueries({ queryKey: [...KEY, f] }))),
  });
  return {
    busy: m.isPending,
    run: <R = any>(method: Method, path: string, json: unknown, families: string[]) => m.mutateAsync({ method, path, json, families }) as Promise<R>,
  };
}

export type { NewRecord };
