import type { ServerContext } from "./index";

/*
 * Automation: the contract Flows is built on. Modules say what can happen in
 * them (triggers, fired with `ctx.events.emit`) and what they can do
 * (actions, run by Flows with the person's own user id). Neither side
 * imports the other: Flows reads the catalogue through `ctx.automation`.
 *
 * Conventions for event data (a trigger's `outputs`):
 * - flat keys, camelCase, plain values (string, number, boolean, null);
 * - `title` for the thing's name where there is one, `url` for its app path
 *   (`/lists/l/<id>`), dates as `YYYY-MM-DD`, times as `HH:MM`;
 * - ids of things the person can pick (a list, a calendar) under the same key
 *   as the trigger's matching `params` field, so a flow can narrow on them.
 */

/** A choice in a `select` field. */
export interface AutomationOption {
  value: string;
  label: string;
}

/** A value a trigger carries, or a setting an action takes. */
export interface AutomationField {
  key: string;
  label: string;
  type: "text" | "longtext" | "number" | "date" | "time" | "boolean" | "select";
  /** For `select`: fixed choices. */
  options?: AutomationOption[];
  /**
   * For `select`: choices that depend on the person (their lists, their
   * calendars). Runs as the person; the editor loads them on demand. The
   * catalogue never sends this function to the browser: it sends `dynamic: true`.
   */
  choices?: (ctx: ServerContext, userId: string) => Promise<AutomationOption[]>;
  required?: boolean;
  placeholder?: string;
  /** One line of help under the field. */
  hint?: string;
  /** Value a new step starts with. */
  default?: string | number | boolean;
}

/** A field as the browser sees it (no functions). */
export type AutomationFieldInfo = Omit<AutomationField, "choices"> & { dynamic?: boolean };

/** Something that can happen in a module ("an episode was watched"). */
export interface TriggerDef {
  /** Namespaced `<module>.<event>`, e.g. `watchlist.episode_watched`. */
  type: string;
  /** Short name for pickers: "Episode watched". */
  label: string;
  /** Reads after "When": "an episode is watched". Falls back to the label. */
  phrase?: string;
  description?: string;
  /** What the event's `data` holds: usable in conditions and as `{{trigger.key}}` in action fields. */
  outputs: AutomationField[];
  /**
   * Optional settings that narrow which events start a flow. A param that is
   * set must equal the event data's value under the same key (an empty param
   * matches everything), e.g. `listId` on "list item done".
   */
  params?: AutomationField[];
}

/** Something a module can do for a flow ("add a list item"). */
export interface AutomationActionDef {
  /** Namespaced `<module>.<action>`, e.g. `lists.add_item`. */
  id: string;
  /** Short name for pickers: "Add list item". */
  label: string;
  /** Reads after "then": "add a list item". Falls back to the label. */
  phrase?: string;
  description?: string;
  params: AutomationField[];
  /** Values it hands to later steps (optional), as `{{step.<node id>.key}}`. */
  outputs?: AutomationField[];
  /** Hidden from, and refused for, shared demo accounts (anything that reaches other sites). */
  noDemo?: boolean;
  /**
   * Runs inside `ctx.asUser(userId)`. Params arrive with tokens filled in, as
   * strings (numbers and booleans as typed); `date` fields are `YYYY-MM-DD`.
   * Throw an Error with a readable message to fail the step.
   */
  run: (ctx: ServerContext, userId: string, input: Record<string, unknown>) => Promise<Record<string, unknown> | void>;
}

export interface CortexEvent {
  type: string;
  userId: string;
  data: Record<string, unknown>;
  /** ms since epoch */
  at: number;
}

export interface EventBus {
  /**
   * Fire-and-forget: listeners run after the current tick, and a failing
   * listener never breaks the request that emitted. Emit only after the
   * change is written. Listeners run in the emitter's async context, so a
   * listener can tell (with its own AsyncLocalStorage) that its own work
   * caused the event: Flows uses that to stop loops.
   */
  emit: (userId: string, type: string, data?: Record<string, unknown>) => void;
  /**
   * Emits only the first time for `(userId, type, key)`, remembered in the
   * `automation_fired` table, for events found by polling ("a film on the
   * watchlist came out": key `movie:<id>`). Resolves true when it emitted.
   */
  emitOnce: (userId: string, type: string, key: string, data?: Record<string, unknown>) => Promise<boolean>;
  /** Returns an unsubscribe function. */
  subscribe: (fn: (e: CortexEvent) => void | Promise<void>) => () => void;
}

export type TriggerInfo = Omit<TriggerDef, "outputs" | "params"> & { module: string; outputs: AutomationFieldInfo[]; params: AutomationFieldInfo[] };
export type ActionInfo = Omit<AutomationActionDef, "run" | "params" | "outputs"> & { module: string; params: AutomationFieldInfo[]; outputs: AutomationFieldInfo[] };

export interface AutomationCatalog {
  triggers: () => TriggerInfo[];
  actions: () => ActionInfo[];
  /** The person's choices for a dynamic `select` field of a trigger or action. */
  choices: (kind: "trigger" | "action", id: string, key: string, userId: string) => Promise<AutomationOption[]>;
  /** Runs an action as the person (their network policy and demo limits apply). */
  run: (actionId: string, userId: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  /**
   * People with an enabled flow starting from `type`. Modules whose triggers
   * need polling (release dates) do that work only for them. Answered by the
   * module that runs automations (`CortexServerModule.automationWatchers`).
   */
  watchers: (type: string) => Promise<string[]>;
}

/** Fills `{{key}}` tokens from an event's data (unknown keys become empty). */
export function fillTokens(template: string, data: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
    const v = key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k) ? (o as Record<string, unknown>)[k] : undefined), data);
    return v === undefined || v === null ? "" : String(v);
  });
}
