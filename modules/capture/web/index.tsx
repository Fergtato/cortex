import { lazy, Suspense } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, type CortexModule, type ModuleBackup, type ModuleViewProps } from "@cortex/core";
import { KEY, useCaptures } from "./data";
import { CaptureProvider, useCapture } from "./provider";
import "./capture.css";

/*
 * Capture: catch a thought, note or link in one tap and sort it later. The
 * Provider (outbox, count, capture box) wraps the whole app so the box opens
 * from anywhere; the inbox page is lazy.
 */

const LazyInbox = lazy(() => import("./views").then((m) => ({ default: m.InboxPage })));

function Page(props: ModuleViewProps) {
  return (
    <Suspense fallback={<PageFrame crumbs={["Capture"]} />}>
      <LazyInbox {...props} />
    </Suspense>
  );
}

const plural = (n: number) => `${n} capture${n === 1 ? "" : "s"}`;

const backup: ModuleBackup = {
  useBackup: () => {
    const q = useCaptures();
    const qc = useQueryClient();
    return {
      ready: q.isSuccess,
      summary: q.data ? plural(q.data.length) : "",
      exportData: () => api<{ items: unknown[] }>("/capture/backup"),
      importData: async (data, mode) => {
        await api("/capture/backup", { method: "POST", json: { mode, data } });
        await qc.invalidateQueries({ queryKey: KEY });
      },
    };
  },
  describe: (data) => plural((data as { items?: unknown[] })?.items?.length ?? 0),
};

export const captureModule: CortexModule = {
  id: "capture",
  name: "Capture",
  icon: "inbox",
  Page,
  Provider: CaptureProvider,
  useBadge: () => useCapture()?.count ?? 0,
  // What's waiting to be sorted (inbox plus unsent), for Today's line.
  shares: [{ id: "capture.count", useValue: () => useCapture()?.count }],
  backup,
};
