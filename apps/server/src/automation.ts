import type { Kysely } from "kysely";
import type { Migration } from "kysely/migration";
import type { AutomationCatalog, AutomationField, AutomationFieldInfo, CortexEvent, CortexServerModule, EventBus, ServerContext } from "@cortex/core/server";

/** `automation_fired`: what `emitOnce` has already emitted, per person. */
export const automationMigration: Migration = {
  async up(db: Kysely<any>) {
    await db.schema
      .createTable("automation_fired")
      .addColumn("user_id", "text", (c) => c.notNull())
      .addColumn("type", "text", (c) => c.notNull())
      .addColumn("key", "text", (c) => c.notNull())
      .addColumn("at", "text", (c) => c.notNull())
      .addPrimaryKeyConstraint("automation_fired_pk", ["user_id", "type", "key"])
      .execute();
  },
};

/** In-process event bus: listeners run on a later tick and their errors are logged, never thrown. */
export function createEventBus(db: Kysely<any>): EventBus {
  const listeners = new Set<(e: CortexEvent) => void | Promise<void>>();
  const emit: EventBus["emit"] = (userId, type, data = {}) => {
    const e: CortexEvent = { type, userId, data, at: Date.now() };
    setImmediate(() => {
      for (const fn of listeners) {
        Promise.resolve()
          .then(() => fn(e))
          .catch((err) => console.error(`[events] ${type}:`, err));
      }
    });
  };
  return {
    emit,
    async emitOnce(userId, type, key, data = {}) {
      const r = await db
        .insertInto("automation_fired")
        .values({ user_id: userId, type, key: key.slice(0, 200), at: new Date().toISOString() })
        .onConflict((oc) => oc.columns(["user_id", "type", "key"]).doNothing())
        .executeTakeFirst();
      if (!Number(r.numInsertedOrUpdatedRows ?? 0)) return false;
      emit(userId, type, data);
      return true;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

const info = (f: AutomationField): AutomationFieldInfo => {
  const { choices, ...rest } = f;
  return choices ? { ...rest, dynamic: true } : rest;
};

/** Every module's triggers and actions; `run` executes as the person (`ctx.asUser`). */
export function createAutomationCatalog(modules: CortexServerModule[], getCtx: () => ServerContext): AutomationCatalog {
  const triggers = modules.flatMap((m) => (m.triggers ?? []).map((t) => ({ ...t, module: m.id })));
  const actions = modules.flatMap((m) => (m.automationActions ?? []).map((a) => ({ ...a, module: m.id })));
  const triggerInfo = triggers.map((t) => ({ ...t, outputs: t.outputs.map(info), params: (t.params ?? []).map(info) }));
  const actionInfo = actions.map(({ run: _run, ...a }) => ({ ...a, params: a.params.map(info), outputs: (a.outputs ?? []).map(info) }));
  const byId = new Map(actions.map((a) => [a.id, a]));
  const watcherSources = modules.filter((m) => m.automationWatchers);
  return {
    triggers: () => triggerInfo,
    actions: () => actionInfo,
    choices: async (kind, id, key, userId) => {
      const fields = kind === "trigger" ? triggers.find((t) => t.type === id)?.params : byId.get(id)?.params;
      const field = fields?.find((f) => f.key === key);
      if (!field) return [];
      if (!field.choices) return field.options ?? [];
      const ctx = getCtx();
      return ctx.asUser(userId, () => field.choices!(ctx, userId));
    },
    run: async (actionId, userId, input) => {
      const action = byId.get(actionId);
      if (!action) throw new Error(`Unknown action ${actionId}`);
      const ctx = getCtx();
      if (action.noDemo && (await ctx.isDemo(userId))) throw new Error("This step isn't available on the demo account.");
      return ctx.asUser(userId, async () => (await action.run(ctx, userId, input)) ?? {});
    },
    watchers: async (type) => {
      const ctx = getCtx();
      const lists = await Promise.all(watcherSources.map((m) => m.automationWatchers!(ctx, type).catch(() => [] as string[])));
      return [...new Set(lists.flat())];
    },
  };
}
