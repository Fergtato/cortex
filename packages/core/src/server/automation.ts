import type { ServerContext } from "./index";

/*
 * Automation: the contract Flows is built on. Modules say what can happen in
 * them (triggers, fired with `ctx.events.emit`) and what they can do
 * (actions, run by Flows with the person's own user id). Neither side
 * imports the other: Flows reads the catalogue through `ctx.automation`.
 */

/** A value a trigger carries, or a setting an action takes. */
export interface AutomationField {
  key: string;
  label: string;
  type: "text" | "longtext" | "number" | "date" | "time" | "boolean" | "select";
  /** For `select`: fixed choices. */
  options?: { value: string; label: string }[];
  required?: boolean;
  placeholder?: string;
}

/** Something that can happen in a module ("an episode was watched"). */
export interface TriggerDef {
  /** Namespaced `<module>.<event>`, e.g. `watchlist.episode_watched`. */
  type: string;
  label: string;
  description?: string;
  /** What the event's `data` holds: usable in conditions and as `{{key}}` in action fields. */
  outputs: AutomationField[];
}

/** Something a module can do for a flow ("add a list item"). */
export interface AutomationActionDef {
  /** Namespaced `<module>.<action>`, e.g. `lists.add_item`. */
  id: string;
  label: string;
  description?: string;
  params: AutomationField[];
  /** Values it hands to later steps (optional). */
  outputs?: AutomationField[];
  /** Runs inside `ctx.asUser(userId)`. Throw an Error with a readable message to fail the step. */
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
   * change is written.
   */
  emit: (userId: string, type: string, data?: Record<string, unknown>) => void;
  /** Returns an unsubscribe function. */
  subscribe: (fn: (e: CortexEvent) => void | Promise<void>) => () => void;
}

export interface AutomationCatalog {
  triggers: () => (TriggerDef & { module: string })[];
  actions: () => (Omit<AutomationActionDef, "run"> & { module: string })[];
  /** Runs an action as the person (their network policy and demo limits apply). */
  run: (actionId: string, userId: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
}

/** Fills `{{key}}` tokens from an event's data (unknown keys become empty). */
export function fillTokens(template: string, data: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
    const v = key.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), data);
    return v === undefined || v === null ? "" : String(v);
  });
}
