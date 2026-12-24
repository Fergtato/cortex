import { createContext, useContext } from "react";

/*
 * The signed-in person, for state kept on the device per person (Capture's
 * outbox), and things to check before signing out. Plus the signal that
 * opens the capture box, so the shell can ask for it without importing
 * Capture.
 */

export const UserIdContext = createContext<string | null>(null);

/** The signed-in person's id (null outside the signed-in app). */
export const useUserId = (): string | null => useContext(UserIdContext);

export interface SignOutWarning {
  /** How many things would be lost. */
  count: number;
  message: string;
  clear: () => void;
}
type SignOutCheck = () => SignOutWarning | null;

const checks = new Set<SignOutCheck>();

/** Something on this device that signing out would lose. Returns the unregister. */
export function registerSignOutCheck(fn: SignOutCheck): () => void {
  checks.add(fn);
  return () => void checks.delete(fn);
}

export function signOutChecks(): SignOutWarning[] {
  return [...checks].map((f) => f()).filter((w): w is SignOutWarning => !!w && w.count > 0);
}

export const CAPTURE_EVENT = "cortex:capture";

/** Opens the capture box (Capture listens; nothing happens when it's off). */
export const openCapture = () => window.dispatchEvent(new Event(CAPTURE_EVENT));
