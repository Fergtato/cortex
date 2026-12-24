#!/usr/bin/env node
// Fills a TEST server with realistic content in every app, so the phone audit
// sees long titles, long lists and full pages instead of empty states.
//   node scripts/phone-seed.mjs [--base http://localhost:8120]
// Signs in as the test admin, makes a short-lived token, adds everything
// through the public API (/api/v1), then revokes the token. A second run sees
// the "Phone seed" list and stops.
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const B = arg("--base", "http://localhost:8120").replace(/\/$/, "");
const EMAIL = process.env.SEED_EMAIL ?? "test@example.test";
const PASSWORD = process.env.SEED_PASSWORD ?? "test-pass-123456";
if (/:(8080|8090)$/.test(new URL(B).host)) throw new Error("Refusing to seed port 8080 or 8090: those hold real data.");

const signIn = await fetch(`${B}/api/auth/sign-in/email`, { method: "POST", headers: { origin: B, "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
if (!signIn.ok) throw new Error(`Sign-in failed (${signIn.status})`);
const cookie = signIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
const session = { cookie, origin: B, "content-type": "application/json" };

const APPS = ["notes", "lists", "home", "finance", "watchlist", "recipes", "canvas", "calendar", "books", "health", "bookmarks", "flows", "outfits", "music", "projects", "capture"];
const made = await (await fetch(`${B}/api/tokens`, { method: "POST", headers: session, body: JSON.stringify({ name: "Phone seed", scopes: Object.fromEntries(APPS.map((a) => [a, "write"])), allowDelete: false, ratePerMin: 300, expiresInDays: 30 }) })).json();
if (!made.token) throw new Error(`Couldn't make a token: ${JSON.stringify(made)}`);
const auth = { authorization: `Bearer ${made.token}`, "content-type": "application/json" };
const counts = {};
const failed = [];
async function api(method, path, body, app = path.split("/")[1]) {
  const r = await fetch(`${B}/api/v1${path}`, { method, headers: auth, body: body === undefined ? undefined : JSON.stringify(body) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) { failed.push(`${method} ${path}: ${r.status} ${typeof out.error === "string" ? out.error : JSON.stringify(out.error ?? out)}`.slice(0, 300)); return null; }
  if (method !== "GET") counts[app] = (counts[app] ?? 0) + 1;
  return out;
}
const idOf = (o) => o?.id ?? o?.item?.id ?? o?.list?.id ?? o?.page?.id ?? o?.project?.id ?? o?.board?.id ?? o?.calendar?.id ?? o?.account?.id ?? o?.event?.id ?? o?.outfit?.id ?? o?.data?.id;
const day = (offset) => { const d = new Date(); d.setDate(d.getDate() + offset); return d.toISOString().slice(0, 10); };

try {
  // Each app's block is skipped when its marker is already there, so a rerun only fills what's missing.
  const has = async (path, text) => JSON.stringify((await api("GET", path)) ?? "").includes(text);
  if (!(await has("/lists", "Phone seed groceries"))) {

  // Lists: a long shopping list, a to-do list with dates and labels, an advanced list.
  const groceries = idOf(await api("POST", "/lists", { name: "Phone seed groceries" }));
  for (const t of ["Oat milk", "Sourdough loaf from the bakery on the corner", "Eggs (free range, the large ones)", "Spinach", "Lemons", "Greek yoghurt", "Coffee beans, medium roast", "Tinned tomatoes ×4", "Basil", "Parmesan", "Rice", "Chickpeas", "Olive oil", "Bin bags", "Washing-up liquid", "Toothpaste", "Batteries AA", "Light bulbs E27 warm white", "Garlic", "Onions", "Ginger", "Soy sauce", "Frozen peas", "Bananas", "Apples", "Dark chocolate 85%", "Sparkling water", "Kitchen roll", "Foil", "Baking paper"])
    await api("POST", `/lists/${groceries}/items`, { title: t });
  const todo = idOf(await api("POST", "/lists", { name: "Home and admin" }));
  const todos = [["Renew bike insurance before the policy lapses at the end of the month", -1], ["Take the bins out", 0], ["Wrap presents", 0], ["Pick up the cake", 0], ["Reply to Sam about the shed plans and the planning permission question", 0], ["Book the dentist", 2], ["Call the landlord about the boiler service", 3], ["Return the drill to Alex", 5], ["Sort out the photo backup", 9], ["Cancel the trial streaming subscription", 12]];
  for (const [t, d] of todos) await api("POST", `/lists/${todo}/items`, { title: t, due: day(d), labels: ["Errands"] });
  const adv = idOf(await api("POST", "/lists", { name: "Reading tracker", type: "advanced" }));
  if (adv) for (const t of ["The Dispossessed", "A Psalm for the Wild-Built", "Piranesi", "The Left Hand of Darkness", "Klara and the Sun", "Project Hail Mary"]) await api("POST", `/lists/${adv}/rows`, { cells: { Name: t } });

  }
  if (!(await has("/notes/pages", "Shed build: materials"))) {
  // Notes: a folder with pages that have real text.
  const folder = idOf(await api("POST", "/notes/folders", { name: "Ideas" }));
  const body = "## Why\n\nA longer paragraph that wraps across several lines on a phone, with a [link](https://example.com) in the middle of it and some **bold** text.\n\n- First point\n- Second point that is a little longer than the first one\n- [ ] A checklist item\n\n```\nconst wide = 'a code block wider than a phone screen, which should scroll inside itself rather than push the page sideways';\n```\n";
  for (const t of ["Shed build: materials and order of work", "Weekend in Kyoto", "Cortex phone ideas", "Gift ideas", "Recipes to try this winter", "A very long page title that keeps going so we can see how titles wrap on a narrow screen"])
    await api("POST", "/notes/pages", { title: t, markdown: body, folderId: folder });

  }
  if (!(await has("/calendar/calendars", "Personal"))) {
  // Calendar: a month of events.
  const cal = idOf(await api("POST", "/calendar/calendars", { name: "Personal", color: "blue" }));
  for (let d = -10; d < 25; d += 2) await api("POST", "/calendar/events", { title: ["Dentist", "Christmas Eve dinner at Mum and Dad's", "Climbing", "Coffee with Sam", "Team retro and planning for the next quarter", "Haircut"][((d % 6) + 6) % 6], start: `${day(d)}T${10 + (d % 8 + 8) % 8}:00`, end: `${day(d)}T${11 + (d % 8 + 8) % 8}:30`, calendarId: cal });
  await api("POST", "/calendar/events", { title: "Holiday", start: day(30), end: day(36), allDay: true, calendarId: cal });

  }
  if (!(await has("/projects", "Garden shed"))) {
  // Projects in every stage.
  const cat = idOf(await api("POST", "/projects/categories", { name: "Home", colour: "green" }));
  for (const [n, s, dl] of [["Garden shed", "planning", 14], ["Kitchen shelves", "development", 3], ["Watercolour journal", "idea", null], ["Cortex phone app", "development", 7], ["Bathroom repaint with the leftover tins from the hallway", "idea", null], ["Bike restoration", "deployed", null]])
    await api("POST", "/projects", { name: n, stage: s, categoryId: cat, deadline: dl === null ? undefined : day(dl), tags: ["home"], description: "Notes about what this project is and where it's going." });

  }
  if (!(await has("/finance", "Everyday"))) {
  // Finance: an account with a month of transactions.
  const acc = idOf(await api("POST", "/finance/accounts", { name: "Everyday", type: "current", currency: "GBP", amount: "1240.50" }));
  for (let i = 0; i < 30; i++) await api("POST", "/finance/transactions", { accountId: acc, date: day(-i), payee: ["Tesco Express", "Pret A Manger", "TfL Travel Charge", "Salary", "Spotify", "Amazon Marketplace order with a long description"][i % 6], amount: i % 6 === 3 ? "2100.00" : `-${(7 + i * 3.17).toFixed(2)}` });

  }
  if (!(await has("/recipes", "Weeknight dal"))) {
  // Recipes, health, outfits, bookmarks, canvas.
  for (const t of ["Miso aubergine with sesame rice", "Weeknight dal", "Lemon and herb roast chicken with crispy potatoes", "Overnight oats"])
    await api("POST", "/recipes", { title: t, servings: 2, prepMin: 15, cookMin: 30, ingredients: ["2 aubergines", "2 tbsp white miso", "1 tbsp honey", "250 g rice"], steps: ["Heat the oven to 200°C.", "Halve and score the aubergines, brush with the miso glaze and roast for 25 minutes.", "Serve on the rice with sesame seeds."] });
  await api("POST", "/health/meds", { name: "Vitamin D", dose: "1000 IU", times: ["08:00"] });
  await api("POST", "/health/workouts", { name: "Full body A", notes: "Squats, rows, press" });
  for (const [n, c] of [["Navy overshirt", "tops"], ["Grey merino jumper", "tops"], ["Black jeans", "bottoms"], ["White trainers", "shoes"], ["Rain jacket", "outerwear"]]) await api("POST", "/outfits/items", { name: n, category: c });
  const coll = idOf(await api("POST", "/bookmarks/collections", { name: "Woodworking" }));
  for (const u of ["https://example.com/", "https://www.iana.org/help/example-domains", "https://en.wikipedia.org/wiki/Japanese_carpentry"]) await api("POST", "/bookmarks", { url: u, collectionIds: coll ? [coll] : undefined });
  const board = idOf(await api("POST", "/canvas/boards", { title: "Shed layout" }));
  if (board) await api("POST", `/canvas/boards/${board}/items`, { items: [{ kind: "note", text: "Door on the south side" }, { kind: "note", text: "Workbench along the back wall" }] });

  }
  if (!(await has("/capture", "Call the plumber"))) {
  // Capture: a few things waiting to be sorted.
  for (const t of ["Call the plumber about the dripping tap", "Ideas for the garden:\nraised beds\nherb spiral\nsmall pond", "https://en.wikipedia.org/wiki/Japanese_carpentry worth reading before the shed build"])
    await api("POST", "/capture", { text: t });

  }
  // Media (needs the server's TMDB / Open Library / Deezer access; failures are listed, not fatal).
  if (!(await has("/watchlist/lists", "Christmas films"))) await api("POST", "/watchlist/lists", { name: "Christmas films" });
} finally {
  await fetch(`${B}/api/tokens/${made.info.id}`, { method: "DELETE", headers: session });
}
console.log("Added:", Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(", "));
if (failed.length) console.log(`Skipped ${failed.length}:\n  ` + failed.slice(0, 20).join("\n  "));
