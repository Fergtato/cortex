import { useMemo, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, boolConf, oneOf, SettingRow, SettingSegmented, SettingSelect, SettingText, SettingToggle, strConf, useFitCount, useWidgetSize, useWidgetTitle, WidgetEmpty, WidgetHeader, type WidgetProps } from "@cortex/core";
import { DateInput, dateLocale, Icon } from "@cortex/ui";
import { allZones, cityOf, is12, localZone, offsetLabel, offsetMinutes, timeParts, useNow, zoned, type ClockFormat } from "./time";

/* --------------------------------------------------------------- clock */

/** Old dashboards stored `h24` (default on); new ones store `format`. */
function formatOf(c: Record<string, unknown>): ClockFormat {
  if (c.format === "12" || c.format === "24" || c.format === "auto") return c.format;
  return c.h24 === false ? "12" : c.h24 === true ? "24" : "auto";
}

const zoneOptions = () => {
  const groups = new Map<string, { value: string; label: string; group: string }[]>();
  for (const z of allZones()) {
    const g = z.includes("/") ? z.split("/")[0] : "Other";
    groups.set(g, [...(groups.get(g) ?? []), { value: z, label: z.split("/").slice(1).join(" / ").replace(/_/g, " ") || z, group: g }]);
  }
  return [...groups.values()].flat();
};

/**
 * The time, digital or analog, in this device's zone or another. The figure
 * fills the box (container units), the date drops away when it's short.
 */
export function ClockWidget({ widget }: WidgetProps) {
  const c = widget.config;
  const analog = c.style === "analog";
  const seconds = boolConf(c, "seconds", false);
  const showDate = boolConf(c, "date", true);
  const tz = strConf(c, "tz");
  const now = useNow(seconds || analog ? "second" : "minute");
  const z = zoned(now, tz);
  const label = useWidgetTitle(tz ? cityOf(tz) : "");
  const { width } = useWidgetSize();
  const long = width === 0 || width >= 240;
  const dateText = new Date(Date.UTC(z.y, z.mo - 1, z.d, 12)).toLocaleDateString(dateLocale(), { weekday: long ? "long" : "short", day: "numeric", month: long ? "long" : "short", timeZone: "UTC" });

  if (analog) {
    const sec = z.s * 6;
    const min = z.m * 6 + z.s * 0.1;
    const hr = (z.h % 12) * 30 + z.m * 0.5;
    return (
      <div className="hw-clock hw-clock--analog">
        <svg viewBox="0 0 100 100" className="hw-analog" role="img" aria-label={`${z.h}:${String(z.m).padStart(2, "0")}`}>
          <circle cx="50" cy="50" r="48" className="hw-analog__face" />
          {Array.from({ length: 60 }, (_, i) => (
            <line key={i} x1="50" y1={i % 5 ? 6 : 5} x2="50" y2={i % 5 ? 8 : 11} className={i % 5 ? "hw-analog__tick" : "hw-analog__hour"} transform={`rotate(${i * 6} 50 50)`} />
          ))}
          <line x1="50" y1="54" x2="50" y2="27" className="hw-analog__h" transform={`rotate(${hr} 50 50)`} />
          <line x1="50" y1="56" x2="50" y2="15" className="hw-analog__m" transform={`rotate(${min} 50 50)`} />
          {seconds && <line x1="50" y1="60" x2="50" y2="12" className="hw-analog__s" transform={`rotate(${sec} 50 50)`} />}
          <circle cx="50" cy="50" r="2.2" className="hw-analog__pin" />
        </svg>
        {(showDate || label) && <span className="hw-clock__date">{[label, showDate ? dateText : ""].filter(Boolean).join(" · ")}</span>}
      </div>
    );
  }

  const { time, suffix } = timeParts(z.h, z.m, z.s, is12(formatOf(c)), seconds);
  return (
    <div className="hw-clock" style={{ "--chars": time.length + (suffix ? 1.4 : 0) } as CSSProperties}>
      {label && <span className="hw-clock__zone">{label}</span>}
      <div className="hw-clock__time" aria-live="off">
        <span>{time}</span>
        {suffix && <span className="hw-clock__suffix">{suffix}</span>}
      </div>
      {showDate && <span className="hw-clock__date">{dateText}</span>}
    </div>
  );
}

export function ClockConfig({ widget, dash }: WidgetProps) {
  const c = widget.config;
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  const zones = useMemo(zoneOptions, []);
  return (
    <>
      <SettingSegmented label="Face" value={c.style === "analog" ? "analog" : "digital"} options={[{ value: "digital", label: "Digital" }, { value: "analog", label: "Analog" }]} onChange={(style) => set({ style })} />
      {c.style !== "analog" && (
        <SettingSegmented
          label="Hours"
          value={formatOf(c)}
          options={[
            { value: "auto", label: "Auto" },
            { value: "24", label: "24-hour" },
            { value: "12", label: "12-hour" },
          ]}
          onChange={(format) => set({ format, h24: undefined })}
        />
      )}
      <SettingSelect label="Time zone" value={strConf(c, "tz")} placeholder={`This device (${cityOf(localZone())})`} options={zones} onChange={(tz) => set({ tz })} />
      <SettingToggle label="Seconds" checked={boolConf(c, "seconds", false)} onChange={(seconds) => set({ seconds })} />
      <SettingToggle label="Date" checked={boolConf(c, "date", true)} onChange={(date) => set({ date })} />
    </>
  );
}

/* --------------------------------------------------------- world clocks */

const DEFAULT_ZONES = ["America/New_York", "Europe/London", "Asia/Tokyo"];
const zonesOf = (c: Record<string, unknown>) => (Array.isArray(c.zones) ? c.zones.filter((z): z is string => typeof z === "string") : DEFAULT_ZONES);

/** Several cities' times; rows on a tall box, columns on a wide one. */
export function WorldClockWidget({ widget }: WidgetProps) {
  const zones = zonesOf(widget.config);
  const now = useNow("minute");
  const twelve = is12((widget.config.format as ClockFormat) ?? "auto");
  const { width, height } = useWidgetSize();
  // Wide and short: cities sit side by side (see widgets.css), as many as fit across.
  const across = height > 0 && height < 200 && width / height >= 2.5;
  const down = useFitCount(52, height < 120 ? 12 : 40, { min: 1, fallback: zones.length });
  const fit = across ? Math.max(1, Math.floor((width - 32) / 112)) : down;
  if (!zones.length) return <WidgetEmpty icon="clock" title="No cities yet" hint="Add cities in the widget's settings." />;
  const today = zoned(now, "");
  const rows = zones.map((tz) => {
    const z = zoned(now, tz);
    const dayDiff = Date.UTC(z.y, z.mo - 1, z.d) - Date.UTC(today.y, today.mo - 1, today.d);
    const { time, suffix } = timeParts(z.h, z.m, 0, twelve, false);
    return { tz, time, suffix, night: z.h < 6 || z.h >= 20, day: dayDiff > 0 ? "Tomorrow" : dayDiff < 0 ? "Yesterday" : "Today", off: offsetLabel(offsetMinutes(tz, now)) };
  });
  return (
    <div className={`hw-world${across ? " hw-world--across" : ""}`}>
      {height >= 120 && <WidgetHeader title="World clocks" />}
      <ul className="hw-world__list" data-count={zones.length}>
        {rows.slice(0, Math.max(fit, 1)).map((r) => (
          <li key={r.tz} className="hw-world__row">
            <span className="hw-world__place">
              <span className="hw-world__city">
                <span className={`hw-world__sun${r.night ? " is-night" : ""}`} aria-label={r.night ? "Night" : "Day"} />
                {cityOf(r.tz)}
              </span>
              <span className="hw-world__off">
                {r.day} · {r.off}
              </span>
            </span>
            <span className="hw-world__time">
              {r.time}
              {r.suffix && <small>{r.suffix}</small>}
            </span>
          </li>
        ))}
      </ul>
      {rows.length > fit && !across && <span className="wg-more hw-world__more">+{rows.length - fit} more</span>}
    </div>
  );
}

export function WorldClockConfig({ widget, dash }: WidgetProps) {
  const zones = zonesOf(widget.config);
  const opts = useMemo(zoneOptions, []);
  const [adding, setAdding] = useState("");
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  return (
    <>
      <SettingRow label="Cities">
        <div className="ws-list">
          {zones.map((z, i) => (
            <div key={z + i} className="ws-list__item">
              <span className="ws-input" style={{ display: "flex", alignItems: "center" }}>
                {cityOf(z)}
                <span style={{ marginLeft: "auto", color: "var(--ink-300)", fontSize: 12 }}>{offsetLabel(offsetMinutes(z))}</span>
              </span>
              <button type="button" className="ws-icon-btn" aria-label={`Move ${cityOf(z)} up`} disabled={i === 0} onClick={() => set({ zones: zones.map((x, j) => (j === i - 1 ? z : j === i ? zones[i - 1] : x)) })}>
                <Icon name="arrow-up" size={14} />
              </button>
              <button type="button" className="ws-icon-btn" aria-label={`Remove ${cityOf(z)}`} onClick={() => set({ zones: zones.filter((_, j) => j !== i) })}>
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
        </div>
      </SettingRow>
      <SettingSelect
        label="Add a city"
        value={adding}
        placeholder="Choose a time zone"
        options={opts.filter((o) => !zones.includes(o.value))}
        onChange={(z) => {
          if (!z) return;
          set({ zones: [...zones, z] });
          setAdding("");
        }}
      />
      <SettingSegmented
        label="Hours"
        value={(widget.config.format as string) ?? "auto"}
        options={[
          { value: "auto", label: "Auto" },
          { value: "24", label: "24-hour" },
          { value: "12", label: "12-hour" },
        ]}
        onChange={(format) => set({ format })}
      />
    </>
  );
}

/* ------------------------------------------------------------ greeting */

function useFirstName(): string {
  const q = useQuery({
    queryKey: ["session-user"],
    queryFn: () => api<{ user?: { name?: string } } | null>("/auth/get-session"),
    staleTime: 10 * 60_000,
  });
  return (q.data?.user?.name ?? "").trim().split(/\s+/)[0] ?? "";
}

const partOfDay = (h: number) => (h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening");

/** A header for the top of a dashboard: the date and a greeting, scaled to the box. */
export function GreetingWidget({ widget }: WidgetProps) {
  const now = useNow("minute");
  const own = useFirstName();
  const c = widget.config;
  const name = strConf(c, "name").trim() || own;
  const hello = `${partOfDay(now.getHours())}${boolConf(c, "showName", true) && name ? `, ${name}` : ""}`;
  const note = strConf(c, "note").trim();
  const date = now.toLocaleDateString(dateLocale(), { weekday: "long", day: "numeric", month: "long" });
  return (
    <div className={`hw-greet hw-greet--${oneOf(c, "align", ["left", "center"] as const)}`}>
      {boolConf(c, "showDate", true) && <span className="hw-greet__date">{date}</span>}
      <h2 className="hw-greet__hello">{hello}</h2>
      {note && <p className="hw-greet__note">{note}</p>}
    </div>
  );
}

export function GreetingConfig({ widget, dash }: WidgetProps) {
  const c = widget.config;
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  return (
    <>
      <SettingToggle label="Your name" checked={boolConf(c, "showName", true)} onChange={(showName) => set({ showName })} />
      {boolConf(c, "showName", true) && <SettingText label="Call me" value={strConf(c, "name")} placeholder="Your account name" maxLength={40} onChange={(name) => set({ name })} />}
      <SettingToggle label="Date" checked={boolConf(c, "showDate", true)} onChange={(showDate) => set({ showDate })} />
      <SettingText label="Line underneath" value={strConf(c, "note")} placeholder="A reminder, a motto" maxLength={140} onChange={(note) => set({ note })} />
      <SettingSegmented label="Align" value={oneOf(c, "align", ["left", "center"] as const)} options={[{ value: "left", label: "Left" }, { value: "center", label: "Centre" }]} onChange={(align) => set({ align })} />
    </>
  );
}

/* ----------------------------------------------------------- countdown */

function nextNewYear(): string {
  return `${new Date().getFullYear() + 1}-01-01`;
}

/** Days (or hours and minutes, when close) to a date, and how long since once it's passed. */
export function CountdownWidget({ widget }: WidgetProps) {
  const c = widget.config;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(strConf(c, "date")) ? strConf(c, "date") : nextNewYear();
  const time = /^\d{2}:\d{2}$/.test(strConf(c, "time")) ? strConf(c, "time") : "00:00";
  const title = strConf(c, "title").trim() || (strConf(c, "date") ? "Countdown" : "New year");
  const now = useNow("minute");
  const target = new Date(`${date}T${time}:00`);
  const ms = target.getTime() - now.getTime();
  const shown = useWidgetTitle(title);
  const days = Math.floor(Math.abs(ms) / 86_400_000);
  const hours = Math.floor((Math.abs(ms) % 86_400_000) / 3_600_000);
  const mins = Math.floor((Math.abs(ms) % 3_600_000) / 60_000);
  const sameDay = target.toDateString() === now.toDateString();
  let figure: string;
  let unit: string;
  if (ms > 0 && days >= 2) [figure, unit] = [String(days), "days to go"];
  else if (ms > 0) [figure, unit] = [days ? `${days * 24 + hours}h ${mins}m` : `${hours}h ${mins}m`, "to go"];
  else if (sameDay) [figure, unit] = ["Today", ""];
  else [figure, unit] = [String(Math.max(1, days)), days === 1 ? "day ago" : "days ago"];
  const when = target.toLocaleDateString(dateLocale(), { day: "numeric", month: "short", year: target.getFullYear() === now.getFullYear() ? undefined : "numeric" });
  return (
    <div className="hw-count" style={{ "--chars": figure.length } as CSSProperties}>
      {shown && <span className="hw-count__title">{shown}</span>}
      <span className="hw-count__figure">{figure}</span>
      <span className="hw-count__foot">
        {unit && <span>{unit}</span>}
        <span className="hw-count__when">{when}</span>
      </span>
    </div>
  );
}

export function CountdownConfig({ widget, dash }: WidgetProps) {
  const c = widget.config;
  const set = (p: Record<string, unknown>) => dash.patchWidget(widget.id, p);
  return (
    <>
      <SettingText label="What's happening" value={strConf(c, "title")} placeholder="New year" maxLength={60} onChange={(title) => set({ title })} />
      <SettingRow label="Date">
        <DateInput className="ws-input" aria-label="Date" value={strConf(c, "date") || nextNewYear()} onChange={(date) => set({ date })} required />
      </SettingRow>
      <SettingRow label="Time" hint="Leave empty for the start of the day.">
        <input type="time" className="ws-input" value={strConf(c, "time")} onChange={(e) => set({ time: e.target.value })} />
      </SettingRow>
    </>
  );
}

