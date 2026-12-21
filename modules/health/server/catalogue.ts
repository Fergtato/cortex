import type { Exercise } from "../shared/types";
import raw from "../shared/exercises.json";

/*
 * The built-in exercise library: free-exercise-db (github.com/yuhonas/
 * free-exercise-db, public domain), trimmed to the fields we use and
 * bundled with the server. Photos load in the browser from the pinned
 * commit on raw.githubusercontent.com (EXERCISE_IMG_BASE).
 */

interface RawExercise {
  id: string;
  name: string;
  force: string | null;
  level: string | null;
  mechanic: string | null;
  equipment: string | null;
  category: string | null;
  primary: string[];
  secondary: string[];
  photos: number;
  steps: string[];
}

const ALL = raw as RawExercise[];
const BY_ID = new Map(ALL.map((e) => [e.id, e]));

/** The list without instructions (about a fifth of the size). */
export const CATALOGUE: Exercise[] = ALL.map(({ steps: _s, ...e }) => e);
/** A short version tag for caching the list in browsers. */
export const CATALOGUE_TAG = `"fedb-${ALL.length}-a304abf"`;

export const builtIn = (id: string): Exercise | undefined => {
  const e = BY_ID.get(id);
  return e ? { ...e } : undefined;
};

export const builtInName = (id: string): string | undefined => BY_ID.get(id)?.name;

/** Built-in exercises whose name contains every word of `q`. */
export function searchBuiltIn(q: string, limit: number): Exercise[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const out: Exercise[] = [];
  for (const e of CATALOGUE) {
    const n = e.name.toLowerCase();
    if (words.every((w) => n.includes(w))) out.push(e);
    if (out.length >= limit) break;
  }
  return out;
}
