#!/usr/bin/env node
// Fills the apps that scripts/seed-demo.mjs doesn't reach (Health, Bookmarks,
// Outfits, Projects, Capture) with invented content for screenshots. Run it
// after seed-demo.mjs, against a TEST server only, with a token that can
// write to those apps (Settings → API):
//   CORTEX_TOKEN=… node scripts/seed-demo-apps.mjs http://localhost:8080
// Bookmarks unfurl their pages, so the server needs internet access. A second
// run sees the "Garden shed" project and stops.
const B = (process.argv[2] ?? "").replace(/\/$/, "");
const TOKEN = process.env.CORTEX_TOKEN;
if (!B || !TOKEN) throw new Error("Usage: CORTEX_TOKEN=… node scripts/seed-demo-apps.mjs <base url>");

const failed = [];
async function api(method, path, body) {
  const r = await fetch(`${B}/api/v1${path}`, { method, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) { failed.push(`${method} ${path}: ${r.status} ${JSON.stringify(out).slice(0, 200)}`); return null; }
  return out;
}
const idOf = (x) => x?.id ?? x?.item?.id ?? x?.project?.id ?? x?.data?.id ?? null;
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

const existing = await api("GET", "/projects?q=Garden%20shed");
if (JSON.stringify(existing ?? {}).includes("Garden shed")) { console.log("already seeded"); process.exit(0); }

// ---------------------------------------------------------------- projects
const cats = {};
for (const [name, colour] of [["Home", "green"], ["Side projects", "blue"], ["Learning", "purple"]]) cats[name] = idOf(await api("POST", "/projects/categories", { name, colour }));
const projects = [
  ["Garden shed", "development", "Home", 18, ["outdoors", "build"], "A 3 × 2 m timber shed at the end of the garden: base, frame, cladding and a felt roof. Workbench along the back wall."],
  ["Kitchen shelves", "planning", "Home", 40, ["build"], "Two oak floating shelves over the counter, hidden brackets."],
  ["Portfolio site", "development", "Side projects", 9, ["web", "design"], "Rebuild the portfolio as a static site with case studies and a print stylesheet."],
  ["Home server", "deployed", "Side projects", null, ["self-hosting"], "Mini PC with Cortex, backups to the NAS every night."],
  ["Learn Japanese", "planning", "Learning", 120, ["language", "japan"], "Hiragana and katakana before the trip, then 20 minutes a day."],
  ["Sourdough", "idea", "Learning", null, ["cooking"], "Starter, a weekly loaf, and notes on hydration."],
  ["Bike restoration", "deployed", "Home", null, ["outdoors"], "1984 steel road bike: new cables, bar tape and wheels."],
  ["Film photography", "idea", "Learning", null, ["photography"], "One roll a month on the old rangefinder."],
];
const made = {};
for (const [name, stage, cat, dl, tags, description] of projects) made[name] = idOf(await api("POST", "/projects", { name, stage, categoryId: cats[cat], deadline: dl === null ? null : day(dl), tags, description }));
for (const [p, url, title] of [
  ["Garden shed", "https://en.wikipedia.org/wiki/Shed", "Shed (Wikipedia)"],
  ["Garden shed", "https://en.wikipedia.org/wiki/Timber_framing", "Timber framing"],
  ["Learn Japanese", "https://en.wikipedia.org/wiki/Hiragana", "Hiragana"],
  ["Sourdough", "https://en.wikipedia.org/wiki/Sourdough", "Sourdough"],
]) if (made[p]) await api("POST", `/projects/${made[p]}/references`, { kind: "link", url, title });

// ---------------------------------------------------------------- bookmarks
const coll = {};
for (const name of ["Woodworking", "Japan trip", "Design"]) coll[name] = idOf(await api("POST", "/bookmarks/collections", { name }));
const marks = [
  ["https://en.wikipedia.org/wiki/Japanese_carpentry", "Woodworking", ["joinery"]],
  ["https://en.wikipedia.org/wiki/Dovetail_joint", "Woodworking", ["joinery"]],
  ["https://en.wikipedia.org/wiki/Mount_Fuji", "Japan trip", ["hiking"]],
  ["https://en.wikipedia.org/wiki/Fushimi_Inari-taisha", "Japan trip", ["kyoto"]],
  ["https://en.wikipedia.org/wiki/Kintsugi", "Design", ["craft"]],
  ["https://en.wikipedia.org/wiki/Barbican_Estate", "Design", ["architecture"]],
  ["https://en.wikipedia.org/wiki/Shinkansen", "Japan trip", ["travel"]],
  ["https://en.wikipedia.org/wiki/Himeji_Castle", "Japan trip", ["castles"]],
  ["https://en.wikipedia.org/wiki/Kinkaku-ji", "Japan trip", ["kyoto"]],
  ["https://en.wikipedia.org/wiki/Shirakawa-g%C5%8D", "Japan trip", ["villages"]],
  ["https://en.wikipedia.org/wiki/Workbench_%28woodworking%29", "Woodworking", ["tools"]],
  ["https://en.wikipedia.org/wiki/Fallingwater", "Design", ["architecture"]],
  ["https://en.wikipedia.org/wiki/Eames_Lounge_Chair", "Design", ["furniture"]],
];
for (const [url, c, tags] of marks) await api("POST", "/bookmarks", { url, tags, collectionIds: [coll[c]] });

// ---------------------------------------------------------------- health
const workouts = {};
for (const [name, notes, days] of [["Push", "Bench, overhead press, dips", [1]], ["Pull", "Rows, pull-ups, curls", [3]], ["Legs", "Squats, deadlifts, lunges", [5]]]) workouts[name] = idOf(await api("POST", "/health/workouts", { name, notes, days }));
for (let d = -84; d <= 0; d++) {
  const wd = new Date(Date.now() + d * 864e5).getDay();
  if ([2, 4].includes(wd) || (wd === 0 && d % 14 !== 0)) await api("POST", "/health/sessions", { name: wd === 0 ? "Long run" : "Easy run", kind: "Run", date: day(d), durationSec: (wd === 0 ? 62 : 32) * 60 + (d % 7) * 40, kcal: wd === 0 ? 690 : 350, feel: 3 + (d % 3 === 0 ? 1 : 0) });
  const w = { 1: "Push", 3: "Pull", 5: "Legs" }[wd];
  if (w && d % 9 !== 0) await api("POST", "/health/sessions", { name: w, workoutId: workouts[w], date: day(d), durationSec: 55 * 60, kcal: 320, feel: 4 });
  if (wd === 6 && d % 21 === 0) await api("POST", "/health/sessions", { name: "Bouldering", kind: "Climb", date: day(d), durationSec: 90 * 60, kcal: 520, feel: 5 });
}
for (const [name, dose, times] of [["Vitamin D", "1000 IU", ["08:00"]], ["Iron", "14 mg", ["20:00"]]]) await api("POST", "/health/meds", { name, dose, times });
const doc = idOf(await api("POST", "/health/doctors", { name: "Dr Priya Shah", specialty: "GP", clinic: "Elm Street Surgery" }));
await api("POST", "/health/appointments", { doctorId: doc, title: "Annual check-up", date: day(6), time: "09:30", durationMin: 20, location: "Elm Street Surgery" });
await api("POST", "/health/appointments", { title: "Dentist", date: day(13), time: "14:00", durationMin: 30, location: "Bright Smile Dental" });
await api("POST", "/health/appointments", { title: "Physio, left knee", date: day(-9), time: "11:00", durationMin: 45, status: "done" });
for (const [meal, name, kcal, protein, carbs, fat] of [["breakfast", "Porridge with berries", 380, 12, 62, 8], ["lunch", "Miso salmon and rice", 610, 38, 70, 16], ["snack", "Greek yoghurt", 150, 15, 8, 6]]) await api("POST", "/health/meals", { date: day(0), meal, name, kcal, protein, carbs, fat });

// ---------------------------------------------------------------- outfits
const pieces = {};
for (const [name, category, colours, brand, price, seasons] of [
  ["Navy overshirt", "tops", ["navy"], "Uniqlo", 4990, ["autumn", "spring"]],
  ["White oxford shirt", "tops", ["white"], "Muji", 3500, ["spring", "summer", "autumn"]],
  ["Grey merino jumper", "knitwear", ["grey"], "Arket", 6900, ["autumn", "winter"]],
  ["Cream fisherman knit", "knitwear", ["cream"], "Uniqlo", 3990, ["winter"]],
  ["Black slim jeans", "bottoms", ["black"], "Levi's", 8500, ["autumn", "winter", "spring"]],
  ["Olive chinos", "bottoms", ["olive"], "Arket", 5500, ["spring", "summer"]],
  ["Wool overcoat", "outerwear", ["tan"], "COS", 19000, ["winter"]],
  ["Rain jacket", "outerwear", ["green"], "Patagonia", 15000, ["autumn", "spring"]],
  ["White trainers", "shoes", ["white"], "Veja", 11500, ["spring", "summer", "autumn"]],
  ["Brown boots", "shoes", ["brown"], "Red Wing", 29000, ["autumn", "winter"]],
  ["Canvas tote", "bags", ["beige"], "Muji", 1500, ["spring", "summer", "autumn", "winter"]],
  ["Grey beanie", "accessories", ["grey"], "Uniqlo", 990, ["winter"]],
]) pieces[name] = idOf(await api("POST", "/outfits/items", { name, category, colours, brand, price, currency: "GBP", seasons }));
const outfits = {};
for (const [name, items, tags] of [
  ["Office, cold day", ["Grey merino jumper", "White oxford shirt", "Black slim jeans", "Brown boots", "Wool overcoat"], ["work"]],
  ["Weekend walk", ["Cream fisherman knit", "Black slim jeans", "Brown boots", "Rain jacket", "Grey beanie"], ["weekend"]],
  ["Easy Friday", ["Navy overshirt", "Olive chinos", "White trainers", "Canvas tote"], ["work"]],
]) outfits[name] = idOf(await api("POST", "/outfits/outfits", { name, itemIds: items.map((i) => pieces[i]), tags }));
const names = Object.keys(outfits);
for (let d = -27; d <= 0; d++) if (d % 2 === 0) await api("POST", "/outfits/wears", { date: day(d), outfitId: outfits[names[(-d / 2) % 3]] });
for (let d = 1; d <= 3; d++) await api("POST", "/outfits/plans", { date: day(d), outfitId: outfits[names[d % 3]] });

// ---------------------------------------------------------------- capture
for (const text of ["Ask Sam about the climbing gym membership", "Book recommendation from Jo: The Overstory", "Shed: check if the base needs planning permission", "Gift idea for Mum: a pasta machine"]) await api("POST", "/capture", { text });

console.log(failed.length ? `done with ${failed.length} failures:\n${failed.join("\n")}` : "done");
