import { useEffect, useRef } from "react";
import { api } from "./api";

/*
 * Trash on the client. `api()` announces deletes the server put in the trash
 * (the `cortex:trashed` event; the shell shows Undo). Restoring tells the
 * owning module (`cortex:restored`) so stores that hold data in memory
 * (Notes, Lists, Home) can merge the restored entities back in.
 */

export interface TrashedDetail {
  id: string;
  title: string;
}

export async function restoreFromTrash(id: string): Promise<{ module: string; restored: number }> {
  const r = await api<{ module: string; restored: number }>(`/trash/${id}/restore`, { method: "POST" });
  window.dispatchEvent(new CustomEvent("cortex:restored", { detail: { module: r.module } }));
  return r;
}

/** Runs `fn` after something of `module`'s comes back from the trash. */
export function useOnRestored(module: string, fn: () => void): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent<{ module: string }>).detail?.module === module && ref.current();
    window.addEventListener("cortex:restored", on);
    return () => window.removeEventListener("cortex:restored", on);
  }, [module]);
}

/** Entities on the server that the client hasn't got (the restored ones). */
export function missingFrom<T>(server: Record<string, T>, local: Record<string, unknown>): Record<string, T> {
  return Object.fromEntries(Object.entries(server).filter(([id]) => !(id in local)));
}
