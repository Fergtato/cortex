import { lazy, type ComponentType } from "react";
import type { WidgetDef, WidgetProps } from "@cortex/core";

/* Home widgets for simple lists. Lazy: they load with the first dashboard that shows one. */
const chunk = () => import("./widgetViews");
type Loaded = typeof import("./widgetViews");
const L = (name: keyof Loaded) => lazy(() => chunk().then((m) => ({ default: m[name] as ComponentType<WidgetProps> })));

export const SIMPLE_WIDGETS: WidgetDef[] = [
  {
    type: "lists.items",
    label: "List",
    description: "One of your lists: tick items off and add new ones. Filter by date, priority or label.",
    keywords: ["tasks", "todo", "checklist", "simple list"],
    icon: "checklist",
    minSize: { w: 2, h: 2 },
    preview: "list",
    defaultSize: { w: 3, h: 4 },
    defaultConfig: { listId: "" },
    Component: L("SimpleListWidget"),
    ConfigForm: L("SimpleListConfigForm"),
  },
  {
    type: "lists.today",
    label: "Due today",
    description: "Items due today and overdue from every list; or upcoming, or priority.",
    keywords: ["tasks", "todo", "today", "overdue", "upcoming", "priority"],
    icon: "calendar",
    minSize: { w: 2, h: 2 },
    preview: "list",
    defaultSize: { w: 3, h: 4 },
    defaultConfig: {},
    Component: L("TodayWidget"),
    ConfigForm: L("TodayConfigForm"),
  },
];
