import { DEFAULT_SCHEDULE, nodeId, type FlowGraph, type FlowNode, type NodeKind } from "../shared/types";

/*
 * Quick starts. A template is a simple flow with some settings filled in;
 * `match` names a choice to pick by label when the person has one (their
 * "To do" list), otherwise the field is left for them to choose.
 */

export interface Template {
  id: string;
  title: string;
  description: string;
  graph: () => FlowGraph;
  /** Node index → field → choice label to look for. */
  match?: Record<number, Record<string, string>>;
}

const line = (steps: [NodeKind, string, Record<string, unknown>][]): FlowGraph => {
  const nodes: FlowNode[] = steps.map(([kind, type, params], i) => ({ id: nodeId(), kind, type, params, x: i * 320, y: 0 }));
  return { nodes, edges: nodes.slice(1).map((n, i) => ({ id: `e${i}${n.id}`, from: nodes[i].id, port: "next", to: n.id })) };
};

export const TEMPLATES: Template[] = [
  {
    id: "release-calendar",
    title: "Film releases on my calendar",
    description: "When a film on my watchlist is released, add a calendar event.",
    graph: () =>
      line([
        ["trigger", "watchlist.movie_released", {}],
        ["action", "calendar.add_event", { title: "{{trigger.title}} is out", date: "{{trigger.releaseDate}}", allDay: true, duration: "60" }],
      ]),
  },
  {
    id: "plan-meals",
    title: "Plan meals on Sundays",
    description: "Every Sunday at 18:00, add “Plan meals” to my To do list.",
    graph: () =>
      line([
        ["trigger", "flows.schedule", { ...DEFAULT_SCHEDULE, mode: "weekly", days: [0], time: "18:00" }],
        ["action", "lists.add_item", { listId: "", title: "Plan meals", dueDate: "today", priority: "0" }],
      ]),
    match: { 1: { listId: "to do" } },
  },
  {
    id: "workout-log",
    title: "Log workouts",
    description: "When I finish a workout, log it to a list.",
    graph: () =>
      line([
        ["trigger", "health.workout_completed", {}],
        ["action", "lists.add_item", { listId: "", title: "{{trigger.title}}", dueDate: "today", priority: "0" }],
      ]),
    match: { 1: { listId: "workouts" } },
  },
  {
    id: "episode-log",
    title: "Episode diary",
    description: "When an episode is watched, add it to a list.",
    graph: () =>
      line([
        ["trigger", "watchlist.episode_watched", {}],
        ["action", "lists.add_item", { listId: "", title: "{{trigger.title}} {{trigger.label}}", dueDate: "today", priority: "0" }],
      ]),
    match: { 1: { listId: "watched" } },
  },
  {
    id: "cooked-note",
    title: "Cooking journal",
    description: "When I cook a meal, start a note page for how it went.",
    graph: () =>
      line([
        ["trigger", "recipes.meal_cooked", {}],
        ["action", "notes.create_page", { title: "{{trigger.title}} · {{trigger.date}}", content: "Cooked {{trigger.title}} for the {{trigger.cookCount}} time.\n\nHow it went:" }],
      ]),
  },
  {
    id: "new-episode",
    title: "New episode alerts",
    description: "When a new episode of a show I'm watching airs, notify me.",
    graph: () =>
      line([
        ["trigger", "watchlist.episode_aired", {}],
        ["action", "flows.notify", { title: "New {{trigger.title}}: {{trigger.label}}", body: "{{trigger.episodeTitle}}" }],
      ]),
  },
  {
    id: "bookmark-read-later",
    title: "Read it later",
    description: "When I save a bookmark, add it to my Read later list.",
    graph: () =>
      line([
        ["trigger", "bookmarks.saved", {}],
        ["action", "lists.add_item", { listId: "", title: "{{trigger.title}}", notes: "{{trigger.url}}", priority: "0" }],
      ]),
    match: { 1: { listId: "read later" } },
  },
  {
    id: "done-calendar",
    title: "Done items on my calendar",
    description: "When I finish a list item, mark it on my calendar for today.",
    graph: () =>
      line([
        ["trigger", "lists.item_done", {}],
        ["action", "calendar.add_event", { title: "Done: {{trigger.title}}", date: "today", allDay: true, duration: "60" }],
      ]),
  },
  {
    id: "webhook-list",
    title: "Add items from anywhere",
    description: "When another service calls a webhook, add a list item from its JSON.",
    graph: () =>
      line([
        ["trigger", "flows.webhook", {}],
        ["action", "lists.add_item", { listId: "", title: "{{trigger.json.title}}", priority: "0" }],
      ]),
    match: { 1: { listId: "to do" } },
  },
];

/** The trigger and action types a template uses. */
export const typesOf = (t: Template) => {
  const g = t.graph();
  return g.nodes.map((n) => ({ kind: n.kind, type: n.type }));
};
