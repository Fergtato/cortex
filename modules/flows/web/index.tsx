import { lazy, Suspense, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, useRouter, useSettings, type CortexModule, type ModuleBackup, type ModuleViewProps, type WidgetDef, type WidgetProps } from "@cortex/core";
import { Icon } from "hexium";
import type { Notification } from "../shared/types";
import { FLOWS_ACTIONS } from "./actions";
import { KEY, useFlows } from "./data";
import "./toasts.css";

/*
 * Flows: automations across the apps. Simple flows read as a sentence
 * ("When a meal is cooked, add a list item"); advanced flows are cards
 * wired on a canvas. Both run on the same server engine. The Provider
 * polls for notifications from "Send a notification" steps and shows
 * them as toasts. Views, the canvas and the widget are lazy.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.FlowsSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.FlowsPage })));

function withSuspense<P extends object>(C: ComponentType<P>, fallback: ReactNode = null) {
  return (props: P) => (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}

const RunsWidget = lazy(() => import("./widgets").then((m) => ({ default: m.RecentRunsWidget as ComponentType<WidgetProps> })));

const widgets: WidgetDef[] = [{ type: "flows.recent_runs", label: "Recent flow runs", icon: "flow", defaultSize: { w: 4, h: 3 }, defaultConfig: {}, Component: RunsWidget }];

interface FlowsBackup {
  flows?: unknown[];
}

const backup: ModuleBackup = {
  useBackup: () => {
    const q = useFlows();
    const qc = useQueryClient();
    return {
      ready: q.isSuccess,
      summary: q.data ? `${q.data.length} flow${q.data.length === 1 ? "" : "s"}` : "",
      exportData: () => api<FlowsBackup>("/flows/backup"),
      importData: async (data, mode) => {
        await api("/flows/backup", { method: "POST", json: { mode, data } });
        await qc.invalidateQueries({ queryKey: KEY });
      },
    };
  },
  describe: (data) => `${(data as FlowsBackup)?.flows?.length ?? 0} flows`,
};

/* ------------------------------------------------------------ toasts */

const POLL_MS = 30_000;
const SHOW_MS = 6_000;

/** Polls for new notifications while the tab is visible and shows each as a toast. */
function Notifier({ children }: { children: ReactNode }) {
  const { settings, loaded } = useSettings();
  const off = settings.disabledModules?.includes("flows") ?? false;
  const [toasts, setToasts] = useState<Notification[]>([]);
  const since = useRef<string | null>(null);
  const qc = useQueryClient();
  const { navigate } = useRouter();

  useEffect(() => {
    if (!loaded || off) return;
    let stop = false;
    const poll = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        if (since.current === null) {
          // The first call only finds where "new" starts.
          const r = await api<{ items: Notification[] }>("/flows/notifications/list?limit=1");
          since.current = r.items[0]?.createdAt ?? new Date(0).toISOString();
          return;
        }
        const r = await api<{ items: Notification[] }>(`/flows/notifications/list?since=${encodeURIComponent(since.current)}`);
        if (stop || !r.items.length) return;
        since.current = r.items[0].createdAt;
        setToasts((t) => [...r.items.filter((n) => !n.read).slice(0, 3).reverse(), ...t].slice(0, 3));
        void qc.invalidateQueries({ queryKey: [...KEY, "notifications"] });
      } catch {
        /* offline or signed out: try again next time */
      }
    };
    void poll();
    const t = window.setInterval(() => void poll(), POLL_MS);
    const vis = () => document.visibilityState === "visible" && void poll();
    document.addEventListener("visibilitychange", vis);
    return () => {
      stop = true;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [loaded, off, qc]);

  useEffect(() => {
    if (!toasts.length) return;
    const t = window.setTimeout(() => setToasts((x) => x.slice(0, -1)), SHOW_MS);
    return () => window.clearTimeout(t);
  }, [toasts]);

  const dismiss = (id: string) => setToasts((t) => t.filter((n) => n.id !== id));
  return (
    <>
      {children}
      {toasts.length > 0 &&
        createPortal(
          <div className="fl-toasts" role="status" aria-live="polite">
            {toasts.map((n) => (
              <div key={n.id} className="fl-toast">
                <span className="fl-toast__icon" aria-hidden>
                  <Icon name="bell" size={14} />
                </span>
                <button
                  type="button"
                  className="fl-toast__text"
                  onClick={() => {
                    dismiss(n.id);
                    navigate("/flows/notifications");
                  }}
                >
                  <strong>{n.title}</strong>
                  {n.body && <span>{n.body}</span>}
                </button>
                <button type="button" className="fl-toast__x" aria-label="Dismiss" onClick={() => dismiss(n.id)}>
                  <Icon name="x" size={12} />
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

function Provider({ children }: { children: ReactNode }) {
  return <Notifier>{children}</Notifier>;
}

export const flowsModule: CortexModule = {
  id: "flows",
  places: [
    { to: "/flows/templates", label: "Templates" },
    { to: "/flows/runs", label: "Run history" },
    { to: "/flows/notifications", label: "Notifications" },
  ],
  name: "Flows",
  icon: "flow",
  Provider,
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Flows"]} />),
  widgets,
  actions: FLOWS_ACTIONS,
  backup,
};
