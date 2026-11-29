import { createContext, useContext, useMemo, type ReactNode } from "react";
import type { ActionDef, EmbedDef, WidgetDef } from "./module";

/*
 * Every module's widgets, keyed by type. The shell fills this from the module
 * registry; Home's grid and widget picker read it. A dashboard holding a type
 * whose module isn't installed shows a placeholder instead of breaking.
 */
const WidgetRegistry = createContext<Record<string, WidgetDef>>({});

export function WidgetRegistryProvider({ defs, children }: { defs: WidgetDef[]; children: ReactNode }) {
  const map = useMemo(() => Object.fromEntries(defs.map((d) => [d.type, d])), [defs]);
  return <WidgetRegistry.Provider value={map}>{children}</WidgetRegistry.Provider>;
}

export function useWidgetDefs(): Record<string, WidgetDef> {
  return useContext(WidgetRegistry);
}

/* Embeds work the same way: modules contribute them, hosts look them up by type. */
const EmbedRegistry = createContext<Record<string, EmbedDef>>({});

export function EmbedRegistryProvider({ defs, children }: { defs: EmbedDef[]; children: ReactNode }) {
  const map = useMemo(() => Object.fromEntries(defs.map((d) => [d.type, d])), [defs]);
  return <EmbedRegistry.Provider value={map}>{children}</EmbedRegistry.Provider>;
}

/** The embed registered under `type`, or undefined when its module isn't installed. */
export function useEmbed(type: string): EmbedDef | undefined {
  return useContext(EmbedRegistry)[type];
}

/* Actions too: a module offers them, others run them without importing it. */
const ActionRegistry = createContext<Record<string, ActionDef>>({});

export function ActionRegistryProvider({ defs, children }: { defs: ActionDef[]; children: ReactNode }) {
  const map = useMemo(() => Object.fromEntries(defs.map((d) => [d.id, d])), [defs]);
  return <ActionRegistry.Provider value={map}>{children}</ActionRegistry.Provider>;
}

const noRun = () => undefined;

/**
 * Runs the action registered under `id`, or undefined when its module isn't
 * installed (hide the entry point then). Safe as a hook: the registry is fixed
 * for the app's lifetime, so the same hooks run on every render.
 */
export function useAction<I, O>(id: string): ((input: I) => Promise<O>) | undefined {
  const def = useContext(ActionRegistry)[id] as ActionDef<I, O> | undefined;
  return (def?.useRun ?? noRun)();
}
