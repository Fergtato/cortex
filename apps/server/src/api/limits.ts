/** An in-memory sliding-window limiter (per server process). */
export function slidingLimiter(defaultMax: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  let sweep = Date.now();
  return {
    hit(key: string, max = defaultMax): { ok: boolean; retryAfter: number } {
      const now = Date.now();
      if (now - sweep > windowMs * 5) {
        for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] >= windowMs) hits.delete(k);
        sweep = now;
      }
      const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (list.length >= max) {
        hits.set(key, list);
        return { ok: false, retryAfter: Math.max(1, Math.ceil((windowMs - (now - list[0])) / 1000)) };
      }
      list.push(now);
      hits.set(key, list);
      return { ok: true, retryAfter: 0 };
    },
  };
}
