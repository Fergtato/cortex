import { newId } from "@cortex/core";
import type { Block, Target, Workout, WorkItem } from "../shared/types";

/*
 * Starter workouts offered on an empty Workouts page, one of each block
 * type so people see what Health can do. Exercise ids are free-exercise-db's.
 */

const sets = (exerciseId: string, n: number, reps: number | null, restSec: number, seconds: number | null = null): Block => ({
  id: newId(),
  kind: "sets",
  exerciseId,
  sets: Array.from({ length: n }, (): Target => ({ reps, seconds, weight: null })),
  restSec,
});
const item = (exerciseId: string, reps: number | null = null, seconds: number | null = null): WorkItem => ({ exerciseId, reps, seconds, weight: null });

export type Starter = Pick<Workout, "name" | "notes" | "blocks">;

export const STARTERS: () => Starter[] = () => [
  {
    name: "Full body: beginner",
    notes: "No equipment beyond a table or bar for rows. Three times a week is a good start.",
    blocks: [sets("Bodyweight_Squat", 3, 12, 60), sets("Pushups", 3, 10, 60), sets("Inverted_Row", 3, 8, 60), sets("Bodyweight_Walking_Lunge", 3, 10, 60), sets("Plank", 3, null, 45, 30)],
  },
  {
    name: "Push",
    notes: "Chest, shoulders and triceps.",
    blocks: [sets("Barbell_Bench_Press_-_Medium_Grip", 4, 8, 120), sets("Standing_Military_Press", 3, 8, 90), sets("Incline_Dumbbell_Press", 3, 10, 90), sets("Side_Lateral_Raise", 3, 12, 60), sets("Triceps_Pushdown", 3, 12, 60)],
  },
  {
    name: "Pull",
    notes: "Back and biceps.",
    blocks: [sets("Barbell_Deadlift", 3, 5, 150), sets("Pullups", 3, 8, 90), sets("Bent_Over_Barbell_Row", 3, 8, 90), sets("Face_Pull", 3, 15, 60), sets("Barbell_Curl", 3, 10, 60), sets("Hammer_Curls", 3, 12, 60)],
  },
  {
    name: "Legs",
    notes: "",
    blocks: [sets("Barbell_Squat", 4, 6, 150), sets("Romanian_Deadlift", 3, 8, 120), sets("Leg_Press", 3, 10, 90), sets("Lying_Leg_Curls", 3, 12, 60), sets("Standing_Calf_Raises", 4, 12, 45)],
  },
  {
    name: "20-minute HIIT",
    notes: "40 seconds on, 20 off, three times round.",
    blocks: [{ id: newId(), kind: "interval", style: "hiit", workSec: 40, restSec: 20, rounds: 3, items: [item("Burpees"), item("Mountain_Climbers"), item("Star_Jump"), item("Bodyweight_Squat"), item("Pushups")] }],
  },
  {
    name: "Kettlebell circuit",
    notes: "",
    blocks: [{ id: newId(), kind: "circuit", rounds: 4, restItemSec: 15, restRoundSec: 60, items: [item("One-Arm_Kettlebell_Swings", 15), item("Goblet_Squat", 10), item("Pushups", 10), item("Mountain_Climbers", null, 30)] }],
  },
  {
    name: "Tabata core",
    notes: "Three Tabatas with a minute between.",
    blocks: [
      { id: newId(), kind: "interval", style: "tabata", workSec: 20, restSec: 10, rounds: 8, items: [item("Air_Bike")] },
      { id: newId(), kind: "rest", seconds: 60 },
      { id: newId(), kind: "interval", style: "tabata", workSec: 20, restSec: 10, rounds: 8, items: [item("Russian_Twist")] },
      { id: newId(), kind: "rest", seconds: 60 },
      { id: newId(), kind: "interval", style: "tabata", workSec: 20, restSec: 10, rounds: 8, items: [item("Mountain_Climbers")] },
    ],
  },
  {
    name: "EMOM 12",
    notes: "Start the next exercise at the top of every minute; whatever's left is rest.",
    blocks: [{ id: newId(), kind: "interval", style: "emom", workSec: 60, restSec: 0, rounds: 12, items: [item("Burpees", 10), item("Bodyweight_Squat", 15), item("Pushups", 10)] }],
  },
  {
    name: "AMRAP 15",
    notes: "As many rounds as you can in 15 minutes. Log your rounds at the end.",
    blocks: [{ id: newId(), kind: "interval", style: "amrap", workSec: 900, restSec: 0, rounds: 1, items: [item("Pullups", 5), item("Pushups", 10), item("Bodyweight_Squat", 15)] }],
  },
];
