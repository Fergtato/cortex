import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { PageFrame, type CortexModule, type ModuleViewProps } from "@cortex/core";

/*
 * Today: one page with overdue to-dos and everything dated today across the
 * apps (their agenda hooks, through GET /api/today/day). No tables and no
 * Provider: the page and its settings are lazy chunks.
 */

const LazyPage = lazy(() => import("./views").then((m) => ({ default: m.TodayPage })));
const LazySettings = lazy(() => import("./settings").then((m) => ({ default: m.TodaySettings })));

function withSuspense<P extends object>(C: ComponentType<P>, fallback: ReactNode = null) {
  return (props: P) => (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}

export const todayModule: CortexModule = {
  id: "today",
  name: "Today",
  icon: "sun",
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Today"]} title="Today" />),
  settings: [{ id: "sources", label: "Today", icon: "sun", Component: withSuspense(LazySettings, <PageFrame crumbs={["Settings", "Today"]} />) }],
};
