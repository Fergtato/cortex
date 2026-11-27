import { lazy, type ComponentType } from "react";
import type { WidgetDef, WidgetProps } from "@cortex/core";

/* Home widgets for simple lists. Lazy: they load with the first dashboard that shows one. */
const chunk = () => import("./widgetViews");
type Loaded = typeof import("./widgetViews");
const L = (name: keyof Loaded) => lazy(() => chunk().then((m) => ({ default: m[name] as ComponentType<WidgetProps> })));

export const SIMPLE_WIDGETS: WidgetDef[] = [
  {
    type: "lists.items",
    label: "Simple list",
    icon: "checklist",
    defaultSize: { w: 3, h: 4 },
    defaultConfig: { listId: "" },
    Component: L("SimpleListWidget"),
    ConfigForm: L("SimpleListConfigForm"),
  },
  {
    type: "lists.today",
    label: "Today",
    icon: "calendar",
    defaultSize: { w: 3, h: 4 },
    defaultConfig: {},
    Component: L("TodayWidget"),
  },
];
