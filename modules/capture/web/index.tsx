import { lazy, Suspense } from "react";
import { PageFrame, type CortexModule, type ModuleViewProps } from "@cortex/core";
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

export const captureModule: CortexModule = {
  id: "capture",
  name: "Capture",
  icon: "inbox",
  Page,
  Provider: CaptureProvider,
  useBadge: () => useCapture()?.count ?? 0,
};
