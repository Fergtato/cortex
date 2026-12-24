import { useEffect, useState } from "react";

/** Phone mode: the same width test as every `max-width: 639px` rule in the stylesheets. */
export const PHONE_QUERY = "(max-width: 639px)";

const matches = () => typeof window !== "undefined" && !!window.matchMedia?.(PHONE_QUERY).matches;

/** True while the window is phone-sized; updates when it changes. */
export function usePhone(): boolean {
  const [phone, setPhone] = useState(matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const on = () => setPhone(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return phone;
}

/**
 * Keeps `data-phone` on <html> in step with phone mode and, while it's on,
 * stops Safari's pinch zoom (an iOS app doesn't zoom; text size follows the
 * phone's own setting instead). Elements inside `[data-own-pinch]` (Canvas)
 * keep the gesture. Call once at startup; returns a cleanup.
 */
export function installPhoneMode(): () => void {
  const root = document.documentElement;
  const mq = window.matchMedia(PHONE_QUERY);
  const sync = () => root.toggleAttribute("data-phone", mq.matches);
  const block = (e: Event) => {
    if (!mq.matches) return;
    if (e.target instanceof Element && e.target.closest("[data-own-pinch]")) return;
    e.preventDefault();
  };
  sync();
  mq.addEventListener("change", sync);
  // Safari-only gesture events; elsewhere they never fire.
  document.addEventListener("gesturestart", block, { passive: false });
  document.addEventListener("gesturechange", block, { passive: false });
  return () => {
    mq.removeEventListener("change", sync);
    document.removeEventListener("gesturestart", block);
    document.removeEventListener("gesturechange", block);
    root.removeAttribute("data-phone");
  };
}
