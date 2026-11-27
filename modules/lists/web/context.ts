import { createContext, useContext } from "react";
import type { Store } from "./store";

/** The Lists store, provided app-wide by the module's Provider (see index.tsx). */
export const StoreContext = createContext<Store | null>(null);

export function useStoreContext(): Store {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStoreContext must be used within the Lists Provider");
  return ctx;
}

export interface Nav {
  /** Opens a list of either type (the name is kept from Notes). */
  openDatabase: (id: string) => void;
  /** Path of a list, for links. */
  pathOf: (id: string) => string;
}

export const NavContext = createContext<Nav | null>(null);

export function useNav(): Nav {
  const ctx = useContext(NavContext);
  if (!ctx) throw new Error("useNav must be used within <NavContext>");
  return ctx;
}
