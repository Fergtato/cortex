import { useLayoutEffect, useRef, useState } from "react";
import { useWidgetSize } from "@cortex/core";

/**
 * The largest font size (px, between min and max) at which the element's
 * text fits its box without overflowing. Re-measures when the box or the
 * text changes. Binary search, so a handful of layouts at most.
 */
export function useFitText<T extends HTMLElement>(text: string, { min = 12, max = 72, enabled = true } = {}) {
  const ref = useRef<T>(null);
  const { width, height } = useWidgetSize();
  const [size, setSize] = useState(min);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled || !width || !height) return;
    let lo = min;
    let hi = max;
    const fits = (px: number) => {
      el.style.fontSize = `${px}px`;
      return el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
    };
    if (fits(hi)) lo = hi;
    else {
      for (let i = 0; i < 9 && hi - lo > 0.5; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) lo = mid;
        else hi = mid;
      }
    }
    const best = Math.floor(lo);
    el.style.fontSize = `${best}px`;
    setSize(best);
  }, [text, width, height, min, max, enabled]);
  return { ref, size };
}
