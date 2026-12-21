import type { ServerContext } from "@cortex/core/server";
import type { FoodHit } from "../shared/types";

/*
 * Food search through Open Food Facts (open data, keyless). Only the server
 * calls it, through ctx.outbound, and answers are cached in memory so typing
 * never fans out. OPEN_FOOD_FACTS_BASE points tests at a fake.
 */

const BASE = (process.env.OPEN_FOOD_FACTS_BASE ?? "https://search.openfoodfacts.org").replace(/\/+$/, "");
const TTL = 24 * 3600_000;
const cache = new Map<string, { at: number; hits: FoodHit[] }>();

const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v * 10) / 10 : null);

/** "1 serving (40 g)" or "40g" → 40. */
function grams(serving: string): number | null {
  const m = serving.match(/(\d+(?:[.,]\d+)?)\s*(g|ml)\b/i);
  return m ? Number(m[1].replace(",", ".")) : null;
}

function toHit(p: any): FoodHit | null {
  const name = String(p?.product_name ?? "").trim();
  const nu = p?.nutriments ?? {};
  const kcal = n(nu["energy-kcal_100g"]) ?? (n(nu["energy_100g"]) !== null ? Math.round((n(nu["energy_100g"]) as number) / 4.184) : null);
  if (!name || kcal === null || !p.code) return null;
  const brands = Array.isArray(p.brands) ? p.brands : String(p.brands ?? "").split(",");
  const serving = String(p.serving_size ?? "").trim().slice(0, 60);
  return {
    code: String(p.code).slice(0, 40),
    name: name.slice(0, 200),
    brand: brands.map((b: unknown) => String(b).replace(/^[a-z]{2}:/, "").trim()).filter(Boolean)[0]?.slice(0, 100) ?? "",
    per100: { kcal, protein: n(nu.proteins_100g), carbs: n(nu.carbohydrates_100g), fat: n(nu.fat_100g) },
    serving,
    servingGrams: serving ? grams(serving) : null,
  };
}

export async function searchFoods(ctx: ServerContext, q: string): Promise<FoodHit[]> {
  const key = q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.hits;
  const url = `${BASE}/search?q=${encodeURIComponent(q)}&page_size=24&fields=code,product_name,brands,serving_size,nutriments`;
  const res = await ctx.outbound(url, { accept: "application/json", "user-agent": "Cortex/2.0 (self-hosted personal app)" }, { timeoutMs: 10_000 });
  if (res.status !== 200) throw new Error(`Open Food Facts answered ${res.status}`);
  const body = res.json<{ hits?: unknown[] }>();
  const hits = (body.hits ?? []).map(toHit).filter((h): h is FoodHit => !!h);
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), hits });
  return hits;
}
