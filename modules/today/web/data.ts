import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, useModulePrefs } from "@cortex/core";
import type { TodayData, TodayPrefs } from "../shared/types";
import { localDay } from "./rows";

export const KEY = ["today"] as const;

const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/**
 * The day on this device: `today` and the zone come from the browser and are
 * worked out again whenever the tab gets focus or becomes visible, so a page
 * left open overnight shows the new day when it's looked at.
 */
export function useDay() {
  const [today, setToday] = useState(localDay);
  const [tz, setTz] = useState(zone);
  useEffect(() => {
    const sync = () => {
      if (document.visibilityState !== "visible") return;
      setToday(localDay());
      setTz(zone());
    };
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  const q = useQuery({
    queryKey: [...KEY, today, tz],
    queryFn: () => api<TodayData>(`/today/day?today=${today}&tz=${encodeURIComponent(tz)}`),
    refetchOnWindowFocus: true,
  });
  return { today, tz, q };
}

export const useTodayPrefs = () => useModulePrefs<TodayPrefs>("today", {});
