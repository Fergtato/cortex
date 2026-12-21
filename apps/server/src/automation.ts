import type { AutomationCatalog, CortexEvent, CortexServerModule, EventBus, ServerContext } from "@cortex/core/server";

/** In-process event bus: listeners run on a later tick and their errors are logged, never thrown. */
export function createEventBus(): EventBus {
  const listeners = new Set<(e: CortexEvent) => void | Promise<void>>();
  return {
    emit(userId, type, data = {}) {
      const e: CortexEvent = { type, userId, data, at: Date.now() };
      setImmediate(() => {
        for (const fn of listeners) {
          Promise.resolve()
            .then(() => fn(e))
            .catch((err) => console.error(`[events] ${type}:`, err));
        }
      });
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

/** Every module's triggers and actions; `run` executes as the person (`ctx.asUser`). */
export function createAutomationCatalog(modules: CortexServerModule[], getCtx: () => ServerContext): AutomationCatalog {
  const triggers = modules.flatMap((m) => (m.triggers ?? []).map((t) => ({ ...t, module: m.id })));
  const actions = modules.flatMap((m) => (m.automationActions ?? []).map((a) => ({ ...a, module: m.id })));
  const byId = new Map(actions.map((a) => [a.id, a]));
  return {
    triggers: () => triggers,
    actions: () => actions.map(({ run: _run, ...rest }) => rest),
    run: async (actionId, userId, input) => {
      const action = byId.get(actionId);
      if (!action) throw new Error(`Unknown action ${actionId}`);
      const ctx = getCtx();
      return ctx.asUser(userId, async () => (await action.run(ctx, userId, input)) ?? {});
    },
  };
}
