import type { CortexServerModule, ServerContext } from "@cortex/core/server";

/**
 * In-process scheduler for module jobs (connector syncs later). One instance
 * per container is assumed; a run is skipped if the previous one is still going.
 */
/** Tests can run jobs faster (only when NODE_ENV is test). */
function intervalMs(minutes: number): number {
  const fast = process.env.NODE_ENV === "test" ? Number(process.env.TEST_JOB_INTERVAL_MS) : NaN;
  return Number.isFinite(fast) && fast >= 100 ? fast : minutes * 60_000;
}

export function startJobs(ctx: ServerContext, modules: CortexServerModule[]): () => void {
  const timers: NodeJS.Timeout[] = [];
  for (const mod of modules) {
    for (const job of mod.jobs ?? []) {
      const name = `${mod.id}.${job.id}`;
      let running = false;
      const tick = async () => {
        if (running) return;
        running = true;
        try {
          await job.run(ctx);
        } catch (e) {
          console.error(`[jobs] ${name} failed:`, e);
        } finally {
          running = false;
        }
      };
      timers.push(setInterval(tick, intervalMs(job.everyMinutes)));
    }
  }
  return () => timers.forEach(clearInterval);
}
