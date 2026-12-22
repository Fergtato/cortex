import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError, type ActionDef, type FlowSummary, type RunFlowInput, type RunFlowResult } from "@cortex/core";
import { MANUAL, type Flow, type Run } from "../shared/types";
import { KEY } from "./data";

/*
 * What other apps can ask Flows to do: list flows (for a picker) and run
 * one now (the dashboard's Action button). Same API as the Run button.
 */

const listFlows: ActionDef<void, FlowSummary[]> = {
  id: "flows.list",
  useRun: () =>
    useCallback(async () => {
      const r = await api<{ flows: Flow[] }>("/flows");
      return r.flows.map((f) => ({ id: f.id, name: f.name, enabled: f.enabled, manual: f.graph.nodes.some((n) => n.kind === "trigger" && n.type === MANUAL) }));
    }, []),
};

const runFlow: ActionDef<RunFlowInput, RunFlowResult> = {
  id: "flows.run",
  useRun: () => {
    const qc = useQueryClient();
    return useCallback(
      async ({ flowId }: RunFlowInput) => {
        try {
          const run = await api<Run>(`/flows/${encodeURIComponent(flowId)}/run`, { method: "POST", json: {} });
          void qc.invalidateQueries({ queryKey: KEY });
          return { ok: run.status !== "error" && run.status !== "skipped", status: run.status, error: run.error ?? undefined };
        } catch (e) {
          const status = e instanceof ApiError && e.status === 404 ? "missing" : "error";
          return { ok: false, status, error: e instanceof Error ? e.message : undefined };
        }
      },
      [qc],
    );
  },
};

export const FLOWS_ACTIONS: ActionDef[] = [listFlows, runFlow];
