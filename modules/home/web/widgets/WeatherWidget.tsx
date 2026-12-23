import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, oneOf, SettingRow, SettingSegmented, useWidgetSize, useWidgetTitle, WidgetEmpty, WidgetSkeleton, type WidgetProps } from "@cortex/core";
import { dateLocale, Icon } from "@cortex/ui";
import { formatClock } from "@cortex/core";

interface Place {
  name: string;
  region?: string;
  lat: number;
  lon: number;
}

interface Weather {
  current: { time: string; temp: number; feels: number; code: number; day: boolean; wind: number; humidity: number };
  hourly: { time: string; temp: number; code: number; rain: number }[];
  daily: { date: string; max: number; min: number; code: number; rain: number; sunrise: string; sunset: string }[];
  units: "c" | "f";
}

type Sky = "sun" | "moon" | "partly" | "partly-night" | "cloud" | "fog" | "drizzle" | "rain" | "snow" | "storm";

/** WMO weather codes (Open-Meteo) to words and a drawing. */
export function describe(code: number, day = true): { text: string; sky: Sky } {
  if (code === 0) return { text: day ? "Clear" : "Clear night", sky: day ? "sun" : "moon" };
  if (code <= 2) return { text: code === 1 ? "Mostly clear" : "Partly cloudy", sky: day ? "partly" : "partly-night" };
  if (code === 3) return { text: "Overcast", sky: "cloud" };
  if (code === 45 || code === 48) return { text: "Fog", sky: "fog" };
  if (code >= 51 && code <= 57) return { text: "Drizzle", sky: "drizzle" };
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return { text: code >= 80 ? "Showers" : code >= 65 ? "Heavy rain" : "Rain", sky: "rain" };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return { text: "Snow", sky: "snow" };
  if (code >= 95) return { text: "Thunderstorm", sky: "storm" };
  return { text: "Cloudy", sky: "cloud" };
}

/** Line drawings of the sky, in the ink colour with the accent for sun. */
export function SkyIcon({ sky, size = 24 }: { sky: Sky; size?: number }) {
  const cloud = <path d="M7 18h10a4 4 0 0 0 .6-7.96A5.5 5.5 0 0 0 7.1 9.2 4.4 4.4 0 0 0 7 18z" />;
  const smallCloud = <path d="M9 19h8.5a3.5 3.5 0 0 0 .4-6.97A4.8 4.8 0 0 0 8.9 11 4 4 0 0 0 9 19z" />;
  return (
    <svg className={`hw-sky hw-sky--${sky}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {sky === "sun" && (
        <g className="hw-sky__sun">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
        </g>
      )}
      {sky === "moon" && <path className="hw-sky__sun" d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" />}
      {(sky === "partly" || sky === "partly-night") && (
        <>
          {sky === "partly" ? (
            <g className="hw-sky__sun">
              <circle cx="8.5" cy="8.5" r="3" />
              <path d="M8.5 2.5v1.5M2.5 8.5H4M4.3 4.3l1 1M12.7 4.3l-1 1" />
            </g>
          ) : (
            <path className="hw-sky__sun" d="M12 9.5A4.5 4.5 0 0 1 6.5 4 4.5 4.5 0 1 0 12 9.5z" />
          )}
          {smallCloud}
        </>
      )}
      {sky === "cloud" && cloud}
      {sky === "fog" && <path d="M4 9h16M6 13h12M4 17h16" />}
      {(sky === "drizzle" || sky === "rain" || sky === "storm" || sky === "snow") && <path d="M7 15h10a4 4 0 0 0 .6-7.96A5.5 5.5 0 0 0 7.1 6.2 4.4 4.4 0 0 0 7 15z" />}
      {sky === "drizzle" && <path className="hw-sky__drop" d="M9 18v1M13 18v1M11 21v.5M15 21v.5" />}
      {sky === "rain" && <path className="hw-sky__drop" d="M9 17l-1 3M13 17l-1 3M17 17l-1 3" />}
      {sky === "storm" && <path className="hw-sky__sun" d="M12.5 16l-2 3h3l-2 3" />}
      {sky === "snow" && <path d="M9 18.5h.01M13 18.5h.01M11 21h.01M15 21h.01" strokeWidth="2.2" />}
    </svg>
  );
}

function placeOf(c: Record<string, unknown>): Place | null {
  const p = c.place as Place | undefined;
  return p && typeof p.lat === "number" && typeof p.lon === "number" ? p : null;
}

const deg = (n: number) => `${Math.round(n)}°`;

/**
 * Weather for a place, from Open-Meteo through the server. It grows with the
 * box: the reading; then today's range; then the next hours; then the week.
 */
export function WeatherWidget({ widget }: WidgetProps) {
  const place = placeOf(widget.config);
  const units = oneOf(widget.config, "units", ["c", "f"] as const);
  const { width, height } = useWidgetSize();
  const title = useWidgetTitle(place?.name ?? "Weather");
  const q = useQuery({
    queryKey: ["home", "weather", place?.lat, place?.lon, units],
    queryFn: () => api<Weather>(`/home/weather?lat=${place!.lat}&lon=${place!.lon}&units=${units}`),
    enabled: !!place,
    staleTime: 10 * 60_000,
    refetchInterval: 15 * 60_000,
  });
  if (!place) return <WidgetEmpty icon="map" title="Choose a place" hint="Search for a town or city in this widget's settings." />;
  if (q.isPending) return <WidgetSkeleton rows={3} />;
  if (q.isError || !q.data) return <WidgetEmpty icon="bolt" title="Weather unavailable" hint={(q.error as Error | null)?.message ?? "Try again later."} />;
  const w = q.data;
  const now = describe(w.current.code, w.current.day);
  const today = w.daily[0];
  const wide = width >= 520 && height < 300;
  const hours = height >= 200 || wide ? Math.max(0, Math.min(12, Math.floor((wide ? width * 0.55 : width - 32) / 52))) : 0;
  const days = height >= 330 ? Math.max(0, Math.min(w.daily.length - 1, Math.floor((height - (hours ? 260 : 170)) / 34))) : 0;
  return (
    <div className={`hw-weather${wide ? " hw-weather--wide" : ""}`}>
      <div className="hw-weather__now">
        <div className="hw-weather__top">
          {title && <span className="hw-weather__place">{title}</span>}
          <span className="hw-weather__cond">{now.text}</span>
        </div>
        <div className="hw-weather__reading">
          <span className="hw-weather__temp">{deg(w.current.temp)}</span>
          <SkyIcon sky={now.sky} size={48} />
        </div>
        <div className="hw-weather__meta">
          {today && (
            <span>
              H {deg(today.max)} · L {deg(today.min)}
            </span>
          )}
          <span className="hw-weather__extra">Feels {deg(w.current.feels)}</span>
          <span className="hw-weather__extra">{Math.round(w.current.wind)} {units === "f" ? "mph" : "km/h"}</span>
        </div>
      </div>
      {hours > 0 && (
        <ol className="hw-weather__hours" aria-label="Next hours">
          {w.hourly.slice(0, hours).map((h, i) => (
            <li key={h.time}>
              <span className="hw-weather__h">{i === 0 ? "Now" : formatClock(h.time.slice(11, 16)).replace(":00", "")}</span>
              <SkyIcon sky={describe(h.code, isDay(h.time, w)).sky} size={20} />
              <span className="hw-weather__t">{deg(h.temp)}</span>
              {h.rain >= 30 && <span className="hw-weather__rain">{h.rain}%</span>}
            </li>
          ))}
        </ol>
      )}
      {days > 0 && (
        <ol className="hw-weather__days" aria-label="Next days">
          {w.daily.slice(1, 1 + days).map((d) => {
            const span = rangeOf(w);
            return (
              <li key={d.date}>
                <span className="hw-weather__d">{new Date(`${d.date}T12:00:00`).toLocaleDateString(dateLocale(), { weekday: "short" })}</span>
                <SkyIcon sky={describe(d.code).sky} size={18} />
                <span className="hw-weather__lo">{deg(d.min)}</span>
                <span className="hw-weather__bar">
                  <span style={{ left: `${((d.min - span.min) / span.size) * 100}%`, right: `${100 - ((d.max - span.min) / span.size) * 100}%` }} />
                </span>
                <span className="hw-weather__hi">{deg(d.max)}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

function isDay(time: string, w: Weather): boolean {
  const d = w.daily.find((x) => x.date === time.slice(0, 10));
  return d ? time >= d.sunrise && time < d.sunset : true;
}

function rangeOf(w: Weather) {
  const min = Math.min(...w.daily.map((d) => d.min));
  const max = Math.max(...w.daily.map((d) => d.max));
  return { min, size: Math.max(1, max - min) };
}

export function WeatherConfig({ widget, dash }: WidgetProps) {
  const place = placeOf(widget.config);
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);
  const found = useQuery({
    queryKey: ["home", "places", debounced],
    queryFn: () => api<{ places: (Place & { region: string })[] }>(`/home/places?q=${encodeURIComponent(debounced)}`),
    enabled: debounced.length >= 2,
    staleTime: 3600_000,
  });
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  return (
    <>
      <SettingRow label="Place" hint={place ? `${place.name}${place.region ? `, ${place.region}` : ""}` : "Weather data from Open-Meteo."}>
        <label className="ws-input" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Icon name="search" size={14} />
          <input style={{ flex: 1, minWidth: 0, border: 0, background: "none", outline: "none", color: "inherit", font: "inherit" }} value={q} placeholder={place ? "Change place" : "Search for a town or city"} onChange={(e) => setQ(e.target.value)} aria-label="Search places" />
        </label>
      </SettingRow>
      {debounced.length >= 2 && (
        <div className="ws-results" role="listbox" aria-label="Places">
          {found.isPending && <p className="ws-note">Searching…</p>}
          {found.isError && <p className="ws-note">{(found.error as Error).message}</p>}
          {found.data && !found.data.places.length && <p className="ws-note">No places match.</p>}
          {found.data?.places.map((p) => (
            <button
              key={`${p.lat},${p.lon}`}
              type="button"
              role="option"
              aria-selected={false}
              className="ws-result"
              onClick={() => {
                set({ place: { name: p.name, region: p.region, lat: p.lat, lon: p.lon } });
                setQ("");
                setDebounced("");
              }}
            >
              <span>{p.name}</span>
              <span>{p.region}</span>
            </button>
          ))}
        </div>
      )}
      <SettingSegmented label="Units" value={oneOf(widget.config, "units", ["c", "f"] as const)} options={[{ value: "c", label: "Celsius" }, { value: "f", label: "Fahrenheit" }]} onChange={(units) => set({ units })} />
    </>
  );
}
