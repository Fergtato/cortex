import type { Context } from "hono";
import type { AppEnv, ServerContext } from "@cortex/core/server";

/*
 * Data for Home's outside-world widgets, fetched by the server through
 * ctx.outbound (the guarded fetch): weather and place search from Open-Meteo
 * (public, keyless) and RSS/Atom feeds a person adds. Results are cached in
 * memory so a wall of dashboards doesn't hammer anyone.
 */

const METEO = process.env.OPEN_METEO_BASE ?? "https://api.open-meteo.com";
const GEO = process.env.OPEN_METEO_GEO_BASE ?? "https://geocoding-api.open-meteo.com";

interface Entry {
  at: number;
  value: unknown;
}
const cache = new Map<string, Entry>();
const MAX = 500;

async function cached<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value as T;
  const value = await load();
  if (cache.size >= MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), value });
  return value;
}

const coord = (v: string | undefined, lim: number) => {
  const n = Number(v);
  return v && Number.isFinite(n) && Math.abs(n) <= lim ? Math.round(n * 100) / 100 : null;
};

export interface Weather {
  timezone: string;
  current: { time: string; temp: number; feels: number; code: number; day: boolean; wind: number; humidity: number };
  hourly: { time: string; temp: number; code: number; rain: number }[];
  daily: { date: string; max: number; min: number; code: number; rain: number; sunrise: string; sunset: string }[];
  units: "c" | "f";
}

export async function weather(ctx: ServerContext, c: Context<AppEnv>) {
  const lat = coord(c.req.query("lat"), 90);
  const lon = coord(c.req.query("lon"), 180);
  const units = c.req.query("units") === "f" ? "f" : "c";
  if (lat === null || lon === null) return c.json({ error: "Give a latitude and longitude." }, 400);
  try {
    const value = await cached(`w:${lat}:${lon}:${units}`, 10 * 60_000, async () => {
      const q = new URLSearchParams({
        latitude: String(lat),
        longitude: String(lon),
        current: "temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m,relative_humidity_2m",
        hourly: "temperature_2m,weather_code,precipitation_probability",
        daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
        timezone: "auto",
        forecast_days: "7",
        temperature_unit: units === "f" ? "fahrenheit" : "celsius",
        wind_speed_unit: units === "f" ? "mph" : "kmh",
      });
      const res = await ctx.outbound(`${METEO}/v1/forecast?${q}`, { accept: "application/json" }, { timeoutMs: 10_000 });
      if (res.status !== 200) throw new Error(`the weather service answered ${res.status}`);
      const d = res.json<any>();
      const cur = d.current ?? {};
      const now = String(cur.time ?? "");
      const hours: Weather["hourly"] = (d.hourly?.time ?? []).map((t: string, i: number) => ({
        time: t,
        temp: Number(d.hourly.temperature_2m?.[i]),
        code: Number(d.hourly.weather_code?.[i]),
        rain: Number(d.hourly.precipitation_probability?.[i] ?? 0),
      }));
      const start = Math.max(0, hours.findIndex((h) => h.time >= now.slice(0, 13)));
      const out: Weather = {
        timezone: String(d.timezone ?? ""),
        units,
        current: {
          time: now,
          temp: Number(cur.temperature_2m),
          feels: Number(cur.apparent_temperature),
          code: Number(cur.weather_code),
          day: cur.is_day !== 0,
          wind: Number(cur.wind_speed_10m),
          humidity: Number(cur.relative_humidity_2m),
        },
        hourly: hours.slice(start, start + 24),
        daily: (d.daily?.time ?? []).map((t: string, i: number) => ({
          date: t,
          max: Number(d.daily.temperature_2m_max?.[i]),
          min: Number(d.daily.temperature_2m_min?.[i]),
          code: Number(d.daily.weather_code?.[i]),
          rain: Number(d.daily.precipitation_probability_max?.[i] ?? 0),
          sunrise: String(d.daily.sunrise?.[i] ?? ""),
          sunset: String(d.daily.sunset?.[i] ?? ""),
        })),
      };
      if (!Number.isFinite(out.current.temp)) throw new Error("the weather service sent no reading");
      return out;
    });
    return c.json(value);
  } catch (e) {
    return c.json({ error: `Couldn't get the weather: ${(e as Error).message}` }, 502);
  }
}

export async function places(ctx: ServerContext, c: Context<AppEnv>) {
  const q = (c.req.query("q") ?? "").trim().slice(0, 80);
  if (q.length < 2) return c.json({ places: [] });
  try {
    const value = await cached(`p:${q.toLowerCase()}`, 24 * 3600_000, async () => {
      const res = await ctx.outbound(`${GEO}/v1/search?${new URLSearchParams({ name: q, count: "8", language: "en", format: "json" })}`, { accept: "application/json" }, { timeoutMs: 8_000 });
      if (res.status !== 200) throw new Error(`the place search answered ${res.status}`);
      const d = res.json<any>();
      return (d.results ?? []).map((r: any) => ({
        name: String(r.name ?? ""),
        region: [r.admin1, r.country].filter(Boolean).join(", "),
        country: String(r.country_code ?? ""),
        lat: Number(r.latitude),
        lon: Number(r.longitude),
        timezone: String(r.timezone ?? ""),
      }));
    });
    return c.json({ places: value });
  } catch (e) {
    return c.json({ error: `Couldn't search places: ${(e as Error).message}` }, 502);
  }
}

/* ------------------------------------------------------------------ feeds */

export interface FeedItem {
  title: string;
  link: string;
  date: string | null;
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decode(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
      }
      return ENT[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, " ")
    .trim();
}
const tag = (xml: string, name: string) => {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i").exec(xml);
  return m ? decode(m[1]) : "";
};
const safeLink = (u: string) => {
  try {
    const url = new URL(u.trim());
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : "";
  } catch {
    return "";
  }
};
const isoDate = (s: string) => {
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/** RSS 2.0, RSS 1.0 and Atom, tolerant of the usual mess. */
export function parseFeed(xml: string): { title: string; items: FeedItem[] } {
  const atom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const blocks = xml.match(atom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi) ?? [];
  const head = xml.slice(0, xml.search(atom ? /<entry[\s>]/i : /<item[\s>]/i) >>> 0 || xml.length);
  const items = blocks.slice(0, 50).map((b) => {
    let link = "";
    if (atom) {
      const alt = /<link\b[^>]*rel=["']alternate["'][^>]*>/i.exec(b) ?? /<link\b[^>]*>/i.exec(b);
      link = alt ? (/href=["']([^"']+)["']/i.exec(alt[0])?.[1] ?? "") : "";
    } else {
      link = tag(b, "link") || (/<guid[^>]*isPermaLink=["']true["'][^>]*>([\s\S]*?)<\/guid>/i.exec(b)?.[1] ?? "");
    }
    return {
      title: tag(b, "title") || "Untitled",
      link: safeLink(decode(link)),
      date: isoDate(tag(b, atom ? "updated" : "pubDate") || tag(b, "published") || tag(b, "dc:date")),
    };
  });
  return { title: tag(head, "title"), items };
}

export async function feed(ctx: ServerContext, c: Context<AppEnv>) {
  const url = safeLink(c.req.query("url") ?? "");
  if (!url) return c.json({ error: "That isn't a web address." }, 400);
  try {
    // Per person: the fetch runs under the asker's network policy (an admin's may
    // reach the LAN), so one person's result must never answer another's.
    const value = await cached(`f:${c.get("userId")}:${url}`, 15 * 60_000, async () => {
      const res = await ctx.outbound(url, { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.5" }, { timeoutMs: 10_000 });
      if (res.status !== 200) throw new Error(`the site answered ${res.status}`);
      const text = res.text().slice(0, 3_000_000);
      if (!/<(rss|feed|rdf:RDF)[\s>]/i.test(text)) throw new Error("that address isn't an RSS or Atom feed");
      return parseFeed(text);
    });
    return c.json(value);
  } catch (e) {
    return c.json({ error: `Couldn't read the feed: ${(e as Error).message}` }, 502);
  }
}
