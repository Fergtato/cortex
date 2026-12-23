import { useMemo } from "react";
import { useSettings, useWidgetDefs, type WidgetDef } from "@cortex/core";

/** Home's own widgets are filed under this name in the gallery. */
export const GENERAL = "General";

/** Widgets the gallery and templates may offer: not hidden, from apps that are switched on. */
export function useAvailableDefs(): WidgetDef[] {
  const defs = useWidgetDefs();
  const { settings } = useSettings();
  return useMemo(() => {
    const off = new Set(settings.disabledModules ?? []);
    return Object.values(defs).filter((d) => !d.hidden && !(d.app && d.app.id !== "home" && off.has(d.app.id)));
  }, [defs, settings.disabledModules]);
}

export const categoryOf = (d: WidgetDef) => (!d.app || d.app.id === "home" ? GENERAL : d.app.name);
