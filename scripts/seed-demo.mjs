// Fills a Cortex account with realistic demo data through the public API:
// Notes pages and lists, three Home dashboards, six months of Finance
// (accounts, budgets, rules, transfers, a yen trip) and a Watchlist with
// real TMDB titles (the instance needs a TMDB key), and a cookbook with a
// week plan, simple lists, three calendars, a Canvas board, a Books
// library (real Open Library works), Notes page links and an Up next queue.
// Modules that already
// have data are skipped, so it's safe to re-run.
//
// Usage: node scripts/seed-demo.mjs http://localhost:8080 demo@example.com password
import { RECIPES } from "./recipes-data.mjs";
const [B, EMAIL, PW] = process.argv.slice(2);
let cookie = "";
const api = async (path, method = "GET", json) => {
  const r = await fetch(`${B}/api${path}`, { method, headers: { origin: B, cookie, ...(json !== undefined ? { "content-type": "application/json" } : {}) }, body: json !== undefined ? JSON.stringify(json) : undefined });
  const sc = r.headers.getSetCookie?.() ?? [];
  if (sc.length) cookie = sc.map((c) => c.split(";")[0]).join("; ");
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
};
const id = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (xs) => xs[Math.floor(Math.random() * xs.length)];
const TODAY = new Date();
const iso = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => { const d = new Date(TODAY); d.setDate(d.getDate() - n); return d; };
const NOW = Date.now();

await api("/auth/sign-in/email", "POST", { email: EMAIL, password: PW });
console.log("signed in as", EMAIL);

// ---------------------------------------------------------------- settings
const settings = (await api("/settings")) ?? {};
await api("/settings", "PUT", { theme: { themeId: "dark" }, customThemes: {}, disabledModules: [], ...settings, modules: { ...(settings.modules ?? {}), finance: { baseCurrency: "GBP" } } });

// ================================================================ FINANCE
async function finance() {
  let st = await api("/finance/state");
  if (st.accounts.length) { console.log("finance: already has accounts, skipping"); return st; }
  await api("/finance/setup", "POST", { seedCategories: true });
  const acct = {};
  for (const [key, name, type, currency, opening] of [
    ["cur", "Monzo current", "current", "GBP", 514213],
    ["sav", "Rainy day savings", "savings", "GBP", 420000],
    ["cc", "Amex", "credit", "GBP", -12340],
    ["isa", "Stocks ISA", "investment", "GBP", 1250000],
    ["jpy", "Wise yen", "current", "JPY", 0],
  ]) acct[key] = (await api("/finance/accounts", "POST", { name, type, currency, openingBalance: opening })).id;
  await api("/finance/categories", "POST", { name: "Travel", kind: "expense", group: "Personal" });
  await api("/finance/categories", "POST", { name: "Fitness", kind: "expense", group: "Personal" });
  st = await api("/finance/state");
  const cat = Object.fromEntries(st.categories.map((c) => [c.name, c.id]));

  const tx = (accountId, date, amount, payee, category) => api("/finance/transactions", "POST", { accountId, date: iso(date), amount: Math.round(amount), payee, categoryId: category ? cat[category] : null });
  const xfer = (from, to, date, amount, payee, toAmount) => api("/finance/transactions", "POST", { kind: "transfer", fromAccountId: from, toAccountId: to, date: iso(date), amount, toAmount, payee });

  const jobs = [];
  for (let m = 6; m >= 0; m--) {
    const first = new Date(TODAY.getFullYear(), TODAY.getMonth() - m, 1);
    const day = (d) => { const x = new Date(first); x.setDate(d); return x; };
    const past = (d) => day(d) <= TODAY;
    if (past(25)) jobs.push(() => tx(acct.cur, day(25), 312450, "ACME Studio Ltd salary", "Salary"));
    if (past(1)) jobs.push(() => tx(acct.cur, day(1), -135000, "Harbour Lettings rent", "Rent or mortgage"));
    if (past(3)) jobs.push(() => tx(acct.cur, day(3), -Math.round(rnd(7800, 11200)), "Octopus Energy", "Utilities"));
    if (past(4)) jobs.push(() => tx(acct.cur, day(4), -3200, "Hyperoptic broadband", "Utilities"));
    if (past(8)) jobs.push(() => tx(acct.cur, day(8), -1899, "Netflix", "Subscriptions"));
    if (past(12)) jobs.push(() => tx(acct.cc, day(12), -1199, "Spotify", "Subscriptions"));
    if (past(15)) jobs.push(() => tx(acct.cur, day(15), -4200, "PureGym", "Fitness"));
    if (past(10)) jobs.push(() => tx(acct.cur, day(10), -2150, "Admiral insurance", "Insurance"));
    if (past(26)) jobs.push(() => xfer(acct.cur, acct.sav, day(26), 50000, "Monthly savings"));
    if (past(27)) jobs.push(() => xfer(acct.cur, acct.isa, day(27), 30000, "ISA top-up"));
    if (past(20)) jobs.push(() => xfer(acct.cur, acct.cc, day(20), 45000, "Amex payment"));
    for (const d of [2, 6, 9, 13, 16, 20, 23, 27, 30]) if (past(d) && d <= new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()) jobs.push(() => tx(pick([acct.cur, acct.cur, acct.cc]), day(d), -rnd(1800, 8600), pick(["Tesco", "Sainsbury's", "Lidl", "Waitrose", "M&S Food"]), "Groceries"));
    for (const d of [5, 11, 18, 22, 29]) if (past(d) && d <= 28) jobs.push(() => tx(acct.cc, day(d), -rnd(1200, 6400), pick(["Dishoom", "Pret A Manger", "Franco Manca", "Wagamama", "Honest Burgers", "The Coffee Works"]), "Eating out"));
    for (const d of [7, 14, 21, 28]) if (past(d)) jobs.push(() => tx(acct.cur, day(d), -rnd(280, 1650), pick(["TfL travel", "Uber", "Trainline"]), "Public transport"));
    for (const d of [9, 24]) if (past(d) && Math.random() > 0.3) jobs.push(() => tx(acct.cc, day(d), -rnd(1500, 12000), pick(["Amazon", "Uniqlo", "Waterstones", "IKEA", "Apple"]), "Shopping"));
    if (past(17) && Math.random() > 0.5) jobs.push(() => tx(acct.cur, day(17), -rnd(2000, 5500), pick(["Odeon", "Ticketmaster", "Steam"]), "Entertainment"));
    if (past(19) && m % 2 === 0) jobs.push(() => tx(acct.cur, day(19), 4500, "Vinted sale", "Other income"));
  }
  // A Japan trip last month: exchange into yen, then spend in yen.
  const trip = daysAgo(34);
  jobs.push(() => xfer(acct.cur, acct.jpy, trip, 80000, "Exchanged to JPY", 151200));
  const yen = [["Lawson", 860, "Groceries"], ["Ichiran Shibuya", 2380, "Eating out"], ["JR East", 3200, "Public transport"], ["Don Quijote", 6400, "Shopping"], ["teamLab Planets", 7600, "Entertainment"], ["Blue Bottle Kiyosumi", 1250, "Eating out"], ["Tokyo Metro", 1180, "Public transport"], ["FamilyMart", 640, "Groceries"], ["Uniqlo Ginza", 11900, "Shopping"], ["Sushi Zanmai", 4650, "Eating out"], ["Hotel Gracery", 38400, "Travel"]];
  yen.forEach(([p, a, c], i) => jobs.push(() => tx(acct.jpy, daysAgo(33 - Math.floor(i / 2)), -a, p, c)));
  jobs.push(() => tx(acct.cc, daysAgo(60), -48900, "British Airways LHR-HND", "Travel"));
  for (let i = 0; i < jobs.length; i += 8) await Promise.all(jobs.slice(i, i + 8).map((j) => j()));

  for (const [c, amount] of [["Groceries", 40000], ["Eating out", 15000], ["Shopping", 20000], ["Public transport", 9000], ["Entertainment", 6000], ["Subscriptions", 4000]]) await api("/finance/budgets", "PUT", { categoryId: cat[c], month: "*", amount });
  for (const [match, c] of [["Tesco", "Groceries"], ["Sainsbury", "Groceries"], ["Lidl", "Groceries"], ["Pret", "Eating out"], ["TfL", "Public transport"], ["Netflix", "Subscriptions"]]) await api("/finance/rules", "POST", { match, categoryId: cat[c] });
  // A few left uncategorised, for the "file it" flow.
  await tx(acct.cur, daysAgo(2), -2399, "Bloom & Wild", null);
  await tx(acct.cc, daysAgo(1), -899, "Notion Labs", null);
  await tx(acct.cur, daysAgo(6), 45000, "Freelance invoice · Northwind", "Other income");
  await tx(acct.cur, daysAgo(3), 3200, "Vinted sale", "Other income");
  // IOUs: a friend's concert ticket (paid from the current account), a dinner share, and one you owe.
  const ago = (n) => iso(daysAgo(n));
  await api("/finance/ious", "POST", { person: "Sam", direction: "owed_to_me", amount: 6500, currency: "GBP", date: ago(9), note: "Concert tickets", accountId: acct.cur });
  await api("/finance/ious", "POST", { person: "Priya", direction: "owed_to_me", amount: 2840, currency: "GBP", date: ago(4), note: "Her half of dinner at Dishoom" });
  await api("/finance/ious", "POST", { person: "Alex", direction: "i_owe", amount: 1500, currency: "GBP", date: ago(2), note: "Taxi home" });
  const paid = (await api("/finance/ious", "POST", { person: "Jordan", direction: "owed_to_me", amount: 12000, currency: "GBP", date: ago(40), note: "Festival deposit", accountId: acct.cur })).id;
  await api(`/finance/ious/${paid}/settle`, "POST", { accountId: acct.cur, date: ago(25) });
  console.log("finance:", jobs.length + 2, "transactions, 4 IOUs");
  return api("/finance/state");
}

// ============================================================== WATCHLIST
async function watchlist() {
  const lib = await api("/watchlist/library");
  if (lib.entries.length) { console.log("watchlist: already has titles, skipping"); return; }
  const cfg = await api("/watchlist/config");
  if (!cfg.configured) { console.log("watchlist: TMDB not configured, skipping"); return; }
  const at = (n) => daysAgo(n).toISOString();
  const movies = [
    [27205, "completed", 9, 200], [157336, "completed", 10, 150], [155, "completed", 9, 320], [496243, "completed", 9, 95],
    [693134, "completed", 8, 40], [872585, "completed", 8, 120], [129, "completed", 10, 60], [372058, "completed", 9, 18],
    [120, "completed", 9, 280], [680, "completed", 8, 240], [438631, "completed", 8, 70], [569094, "completed", 9, 12],
    [1022789, "watchlist"], [912649, "watchlist"], [575264, "watchlist"], [508883, "watchlist"], [11, "watchlist"],
  ];
  for (const [mid, status, rating, ago] of movies) {
    try {
      if (status === "completed") {
        await api(`/watchlist/library/movie/${mid}/watch`, "POST", { watchedAt: at(ago) });
        if (rating) await api(`/watchlist/library/movie/${mid}`, "PATCH", { rating });
      } else await api(`/watchlist/library/movie/${mid}`, "PUT", { status });
    } catch (e) { console.log("  movie", mid, e.message.slice(0, 80)); }
  }
  // TV: how many seasons/episodes to log, spread back in time.
  const shows = [
    [1396, "all", 10, 300], // Breaking Bad, finished
    [94605, "all", 9, 100], // Arcane
    [136315, 2, 9, 45], // The Bear: two seasons
    [95396, 1.5, 9, 20], // Severance: season 1 + half of 2
    [100088, 1, 8, 80], // The Last of Us
    [66732, 3, 8, 200], // Stranger Things
    [1429, 2, null, 30], // Attack on Titan
  ];
  for (const [sid, upto, rating, span] of shows) {
    try {
      const d = await api(`/watchlist/tmdb/details/tv/${sid}`);
      const seasons = d.seasons.filter((s) => s.seasonNumber > 0);
      const eps = [];
      for (const s of seasons) {
        const limit = upto === "all" ? s.episodeCount : s.seasonNumber <= Math.floor(upto) ? s.episodeCount : s.seasonNumber === Math.ceil(upto) && upto % 1 ? Math.ceil(s.episodeCount / 2) : 0;
        const season = limit ? await api(`/watchlist/tmdb/season/${sid}/${s.seasonNumber}`) : [];
        for (const e of season.slice(0, limit)) if (e.airDate && e.airDate <= iso(TODAY)) eps.push({ season: s.seasonNumber, episode: e.episodeNumber });
      }
      // Batches of ~3 episodes, oldest first, across `span` days.
      for (let i = 0; i < eps.length; i += 3) {
        const ago = Math.max(1, Math.round(span - (i / Math.max(1, eps.length)) * span));
        await api(`/watchlist/library/tv/${sid}/watch`, "POST", { episodes: eps.slice(i, i + 3), watchedAt: at(ago) });
      }
      if (rating) await api(`/watchlist/library/tv/${sid}`, "PATCH", { rating });
      console.log("  tv", d.title, eps.length, "episodes");
    } catch (e) { console.log("  tv", sid, e.message.slice(0, 80)); }
  }
  // Watched a season of Game of Thrones, then stopped.
  try {
    const s1 = await api("/watchlist/tmdb/season/1399/1");
    await api("/watchlist/library/tv/1399/watch", "POST", { episodes: s1.map((e) => ({ season: 1, episode: e.episodeNumber })), watchedAt: at(240) });
    await api("/watchlist/library/tv/1399", "PUT", { status: "dropped" });
  } catch (e) { console.log("  tv 1399", e.message.slice(0, 60)); }
  for (const sid of [37854, 76479, 87108, 119051]) await api(`/watchlist/library/tv/${sid}`, "PUT", { status: "watchlist" }).catch((e) => console.log("  tv", sid, e.message.slice(0, 60)));
  // Lists
  const addTo = async (listId, type, tid) => {
    const d = await api(`/watchlist/tmdb/details/${type}/${tid}`);
    await api(`/watchlist/lists/${listId}/items`, "PUT", { mediaType: type, tmdbId: tid, title: d.title, posterPath: d.posterPath, releaseDate: d.releaseDate });
  };
  const date = (await api("/watchlist/lists", "POST", { name: "Date night" })).id;
  for (const [t, i] of [["movie", 372058], ["movie", 129], ["movie", 496243], ["movie", 1022789], ["movie", 11]]) await addTo(date, t, i).catch(() => {});
  const comfort = (await api("/watchlist/lists", "POST", { name: "Comfort rewatches" })).id;
  for (const [t, i] of [["movie", 120], ["tv", 136315], ["movie", 157336], ["tv", 94605]]) await addTo(comfort, t, i).catch(() => {});
  console.log("watchlist: done");
}

// ================================================================== NOTES
async function notes() {
  const cur = await api("/notes");
  if (Object.keys(cur.pages ?? {}).length) { console.log("notes: already has pages, skipping"); return null; }
  const opt = (name, color) => ({ id: id(), name, color });
  const prop = (name, type, extra = {}) => ({ id: id(), name, type, ...extra });
  const db = (name, properties, rows, views, order, extra = {}) => {
    const v = views.map((x) => ({ id: id(), ...x }));
    return { id: id(), name, properties, rows: rows.map((cells, i) => ({ id: id(), cells, createdAt: NOW - (rows.length - i) * 86400000, updatedAt: NOW, seq: i + 1 })), views: v, activeViewId: v[0].id, nextSeq: rows.length + 1, folderId: null, order, createdAt: NOW, updatedAt: NOW, ...extra };
  };

  // Reading list
  const rTitle = prop("Title", "text");
  const rAuthor = prop("Author", "text");
  const sTo = opt("To read", "gray"), sReading = opt("Reading", "blue"), sDone = opt("Finished", "green");
  const rStatus = prop("Status", "select", { options: [sTo, sReading, sDone] });
  const gF = opt("Fiction", "purple"), gSF = opt("Sci-fi", "cyan"), gNF = opt("Non-fiction", "orange"), gDes = opt("Design", "pink");
  const rGenre = prop("Genre", "multiselect", { options: [gF, gSF, gNF, gDes] });
  const rRating = prop("Rating", "number");
  const rDate = prop("Finished", "date");
  const books = [
    ["Project Hail Mary", "Andy Weir", sDone, [gSF, gF], 5, 120], ["Tomorrow, and Tomorrow, and Tomorrow", "Gabrielle Zevin", sDone, [gF], 5, 90],
    ["The Design of Everyday Things", "Don Norman", sDone, [gNF, gDes], 4, 60], ["Klara and the Sun", "Kazuo Ishiguro", sDone, [gF, gSF], 4, 40],
    ["Thinking in Systems", "Donella Meadows", sReading, [gNF], null, null], ["Piranesi", "Susanna Clarke", sReading, [gF], null, null],
    ["The Left Hand of Darkness", "Ursula K. Le Guin", sTo, [gSF], null, null], ["Refactoring UI", "Wathan & Schoger", sTo, [gDes], null, null],
    ["Atomic Habits", "James Clear", sDone, [gNF], 3, 200], ["Sea of Tranquility", "Emily St. John Mandel", sTo, [gSF, gF], null, null],
  ];
  const reading = db("Reading list", [rTitle, rAuthor, rStatus, rGenre, rRating, rDate],
    books.map(([t, a, s, g, r, ago]) => ({ [rTitle.id]: t, [rAuthor.id]: a, [rStatus.id]: s.id, [rGenre.id]: g.map((x) => x.id), [rRating.id]: r, [rDate.id]: ago ? iso(daysAgo(ago)) : null })),
    [{ name: "Shelf", type: "kanban", groupByPropId: rStatus.id }, { name: "All books", type: "table", sort: { propId: rRating.id, dir: "desc" }, aggregations: { [rRating.id]: "avg" } }, { name: "Gallery", type: "gallery" }], 0);

  // Workouts (feeds the habit tracker and charts)
  const wName = prop("Workout", "text");
  const wDate = prop("Date", "date");
  const tRun = opt("Run", "green"), tGym = opt("Gym", "blue"), tYoga = opt("Yoga", "purple"), tCycle = opt("Cycle", "orange");
  const wType = prop("Type", "select", { options: [tRun, tGym, tYoga, tCycle] });
  const wMin = prop("Minutes", "number");
  const wKm = prop("Distance (km)", "number");
  const workouts = [];
  for (let n = 110; n >= 0; n--) {
    if (Math.random() < 0.45) continue;
    const t = pick([tRun, tRun, tGym, tGym, tYoga, tCycle]);
    const min = Math.round(t === tYoga ? rnd(20, 45) : t === tGym ? rnd(40, 70) : rnd(25, 75));
    workouts.push({ [wName.id]: t === tRun ? pick(["Easy run", "Tempo run", "Park loop", "Long run"]) : t === tGym ? pick(["Push day", "Pull day", "Legs", "Full body"]) : t === tYoga ? pick(["Morning flow", "Yin yoga"]) : pick(["Commute ride", "Hill reps"]), [wDate.id]: iso(daysAgo(n)), [wType.id]: t.id, [wMin.id]: min, [wKm.id]: t === tRun ? Math.round(min / 5.6 * 10) / 10 : t === tCycle ? Math.round(min / 2.4 * 10) / 10 : null });
  }
  const work = db("Workouts", [wName, wDate, wType, wMin, wKm], workouts,
    [{ name: "Log", type: "table", sort: { propId: wDate.id, dir: "desc" }, aggregations: { [wMin.id]: "sum", [wKm.id]: "sum" } }, { name: "Calendar", type: "calendar", datePropId: wDate.id }, { name: "Minutes by type", type: "chart", chart: { kind: "pie", xPropId: wType.id, yPropId: wMin.id, yAgg: "sum" } }], 1);

  // Projects
  const pName = prop("Project", "text");
  const psIdea = opt("Idea", "gray"), psActive = opt("In progress", "yellow"), psDone = opt("Done", "green");
  const pStatus = prop("Status", "select", { options: [psIdea, psActive, psDone] });
  const pHigh = opt("High", "red"), pMed = opt("Medium", "orange"), pLow = opt("Low", "gray");
  const pPrio = prop("Priority", "select", { options: [pHigh, pMed, pLow] });
  const pDue = prop("Due", "date");
  const pLink = prop("Link", "url");
  const projects = db("Projects", [pName, pStatus, pPrio, pDue, pLink], [
    ["Redesign portfolio site", psActive, pHigh, 12, "https://example.com"], ["Plan Japan trip", psDone, pMed, -30, ""], ["Learn to make sourdough", psActive, pLow, 40, ""],
    ["Set up home server", psDone, pMed, -10, ""], ["Write a short story", psIdea, pLow, 90, ""], ["Kitchen shelves", psIdea, pMed, 60, ""], ["Half marathon training", psActive, pHigh, 52, ""],
  ].map(([n, s, p, due, l]) => ({ [pName.id]: n, [pStatus.id]: s.id, [pPrio.id]: p.id, [pDue.id]: iso(daysAgo(-due)), [pLink.id]: l || null })),
    [{ name: "Board", type: "kanban", groupByPropId: pStatus.id }, { name: "Timeline", type: "calendar", datePropId: pDue.id }, { name: "Table", type: "table" }], 2);

  // Recipes, inside a folder
  const folder = { kind: "folder", id: id(), name: "Kitchen", order: 3, collapsed: false, createdAt: NOW, updatedAt: NOW };
  const kName = prop("Recipe", "text");
  const cQuick = opt("Weeknight", "green"), cBake = opt("Baking", "yellow"), cSlow = opt("Weekend", "orange");
  const kTag = prop("Tag", "select", { options: [cQuick, cBake, cSlow] });
  const kTime = prop("Minutes", "number");
  const kMade = prop("Made it", "checkbox");
  const recipes = db("Recipes", [kName, kTag, kTime, kMade], [
    ["Miso salmon traybake", cQuick, 25, true], ["Chickpea curry", cQuick, 35, true], ["Sourdough loaf", cBake, 1440, false], ["Slow-cooked ragu", cSlow, 240, true], ["Cardamom buns", cBake, 150, false], ["Okonomiyaki", cQuick, 30, true],
  ].map(([n, t, m, made]) => ({ [kName.id]: n, [kTag.id]: t.id, [kTime.id]: m, [kMade.id]: made })), [{ name: "All", type: "table" }, { name: "By tag", type: "kanban", groupByPropId: kTag.id }], 0, { folderId: folder.id });

  const databases = Object.fromEntries([reading, work, projects, recipes, folder].map((d) => [d.id, d]));

  // Pages
  const page = (title, content, parentId = null, order = 0, icon) => ({ id: id(), title, content, parentId, order, ...(icon ? { icon } : {}), createdAt: NOW, updatedAt: NOW });
  const task = (items) => `<ul data-type="taskList">${items.map(([t, done]) => `<li data-type="taskItem" data-checked="${done}"><label><input type="checkbox"${done ? " checked" : ""}><span></span></label><div><p>${t}</p></div></li>`).join("")}</ul>`;
  const embed = (d) => `<div data-database-embed="" data-db-id="${d.id}"></div>`;
  const welcome = page("Welcome to Cortex", `<p>Cortex is a set of personal apps that live together: <strong>Notes</strong> for pages and lists, <strong>Finance</strong> for money, <strong>Watchlist</strong> for movies and TV, and <strong>Home</strong> for dashboards that pull from all of them.</p><h2>Try these</h2>${task([["Open a list and switch between its table, board and calendar views", false], ["Press / in a page to insert headings, checklists, columns or an embedded list", false], ["Add a widget to a Home dashboard (Edit → +)", false], ["Hover a poster in Watchlist and file it with one click", false], ["Import a bank CSV in Finance", false]])}<blockquote><p>Everything here is demo data. Change anything; nothing is precious.</p></blockquote><h2>Keyboard</h2><p><code>/</code> opens the block menu. In Discover, <code>←</code> skips and <code>→</code> adds to your watchlist.</p>`, null, 0, "house");
  const goals = page("2026 goals", `<h2>Health</h2>${task([["Run a half marathon", false], ["Three workouts a week", true], ["Sleep before midnight on weeknights", false]])}<h2>Money</h2>${task([["Six months of expenses in savings", true], ["Max out the ISA", false], ["Keep eating out under £150 a month", false]])}<h2>Making things</h2>${task([["Ship the portfolio redesign", false], ["Read 20 books", false], ["Bake a decent sourdough", false]])}<p>Progress lives in the <em>Workouts</em>, <em>Reading list</em> and <em>Projects</em> lists.</p>`, null, 1, "target");
  const japan = page("Japan trip", `<p>Two weeks: Tokyo, Kyoto, Osaka. Spending is tracked in Finance on the <em>Wise yen</em> account.</p><h2>Bookings</h2><ul><li><p>Flights: BA LHR → HND, booked</p></li><li><p>Hotel Gracery Shinjuku, 5 nights</p></li><li><p>Kyoto ryokan, 3 nights</p></li></ul><h2>Ideas</h2>${task([["teamLab Planets", true], ["Day trip to Nikko", false], ["Fushimi Inari at sunrise", false], ["Kissaten crawl in Kyoto", false]])}`, null, 2, "map");
  const itinerary = page("Tokyo itinerary", `<h3>Day 1</h3><p>Land at Haneda, Suica card, ramen at Ichiran, early night.</p><h3>Day 2</h3><p>Kiyosumi-Shirakawa coffee, teamLab, Odaiba at night.</p><h3>Day 3</h3><p>Shimokitazawa vintage shops, Shibuya Sky at sunset.</p>`, japan.id, 0);
  const packing = page("Packing list", `${task([["Passport", true], ["JR pass voucher", true], ["Power adapter (type A)", true], ["Light rain jacket", false], ["Comfortable walking shoes", true], ["Coin purse", false]])}`, japan.id, 1);
  const kitchen = page("Meal plan", `<p>Recipes we rotate through, from the Recipes list:</p>${embed(recipes)}<h2>This week</h2><ul><li><p>Mon: miso salmon traybake</p></li><li><p>Wed: chickpea curry</p></li><li><p>Sat: slow-cooked ragu</p></li></ul>`, null, 3, "cooking-pot");
  const reads = page("Books", `<p>The reading list, embedded. Drag cards between columns to update a book's status.</p>${embed(reading)}`, null, 4, "book-open");
  const meeting = page("Notes from the design review", `<p><strong>When:</strong> last Thursday · <strong>Who:</strong> Sam, Priya, me</p><h2>Decisions</h2><ol><li><p>One accent colour for state; everything else stays ink.</p></li><li><p>Mono uppercase for labels only.</p></li><li><p>Charts get a table view for accessibility.</p></li></ol><h2>Follow-ups</h2>${task([["Update the token sheet", true], ["Share the dark theme screenshots", false]])}`, null, 5, "users");
  const pages = Object.fromEntries([welcome, goals, japan, itinerary, packing, kitchen, reads, meeting].map((p) => [p.id, p]));
  await api("/lists/sync", "POST", { upserts: databases });
  await api("/notes/sync", "POST", { pages: { upserts: pages } });
  console.log("notes:", Object.keys(pages).length, "pages,", 4, "lists");
  return { reading, work, projects, rStatus, sDone, wDate, wType, wMin, wKm, pStatus, psActive, rTitle };
}


// ================================================================ RECIPES
async function recipes() {
  const have = await api("/recipes/recipes");
  if (have.recipes.length) { console.log("recipes: already has recipes, skipping"); return; }
  const R = RECIPES.slice(0, 12);
  const ids = [];
  for (const [title, subtitle, art, servings, prepMin, cookMin, calories, difficulty, tags, intro, ings, equipment, steps] of R) {
    const stepIds = steps.map(() => id());
    const r = await api("/recipes/recipes", "POST", {
      title, subtitle, intro, hero: "", heroFocus: 50, servings, prepMin, cookMin, calories, difficulty, tags, equipment, notes: "", sourceUrl: "",
      ingredients: ings.map(([qty, unit, name, note]) => ({ id: id(), qty, unit, name, note })),
      steps: steps.map(([t, text, minutes, handsOff, after], i) => ({ id: stepIds[i], title: t, text, minutes: minutes ?? null, handsOff: !!handsOff, after: after ? stepIds[after - 1] : null, image: null })),
    });
    ids.push(r.id);
  }
  // Favourites and a cooking history (a few not made for a while).
  for (const i of [0, 1, 2, 4, 7]) await api(`/recipes/recipes/${ids[i]}`, "PATCH", { favourite: true });
  for (const [i, ago] of [[0, 3], [0, 17], [0, 40], [1, 9], [1, 60], [2, 12], [3, 45], [4, 6], [5, 80], [6, 21], [7, 50], [7, 120], [9, 2], [9, 5]]) {
    await api(`/recipes/recipes/${ids[i]}`, "PATCH", { cooked: true, date: iso(daysAgo(ago)) });
  }
  // This week's plan, Monday to Sunday.
  const monday = new Date(TODAY); monday.setDate(TODAY.getDate() - ((TODAY.getDay() + 6) % 7));
  const day = (n) => { const d = new Date(monday); d.setDate(monday.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  for (const [n, i, note] of [[0, 2], [0, 9], [1, 4], [2, 1], [3, null, "Leftover curry"], [4, 6], [5, null, "Eating out"], [5, 3], [6, 10], [6, 7]]) {
    await api("/recipes/plan", "POST", { date: day(n), recipeId: i === null ? null : ids[i], note: note ?? "" });
  }
  console.log(`recipes: ${ids.length} recipes, plan for this week`);
  // Put the week and tonight's meal on the Life dashboard.
  const homeState = await api("/home");
  const life = Object.values(homeState.dashboards ?? {}).find((d) => d.name === "Life");
  if (life && !life.widgets.some((w) => w.type.startsWith("recipes."))) {
    const y = life.widgets.reduce((m, w) => Math.max(m, w.y + w.h), 0);
    life.widgets.push({ id: id(), type: "recipes.tonight", x: 0, y, w: 6, h: 3, config: {} }, { id: id(), type: "recipes.week", x: 6, y, w: 6, h: 3, config: {} });
    life.rows = Math.max(life.rows ?? 8, y + 3);
    life.updatedAt = Date.now();
    await api("/home/sync", "POST", { dashboards: { upserts: { [life.id]: life } } });
    console.log("recipes: widgets added to the Life dashboard");
  }
}

// =================================================================== HOME
async function home(n, fin) {
  const cur = await api("/home");
  if (Object.keys(cur.dashboards ?? {}).length) { console.log("home: already has dashboards, skipping"); return; }
  const w = (type, x, y, wd, h, config = {}) => ({ id: id(), type, x, y, w: wd, h, config });
  const dash = (name, icon, order, widgets, rows = 8) => ({ id: id(), name, icon, widgets, columns: 12, rows, rowHeight: 80, sizing: "fit", folderId: null, order, createdAt: NOW, updatedAt: NOW });
  const cur0 = fin?.accounts.find((a) => a.name === "Monzo current");
  const today = dash("Today", "house", 0, [
    w("clock", 0, 0, 3, 2, { h24: true, seconds: false, date: true }),
    w("text", 3, 0, 5, 2, { text: "Good to see you.\nThree workouts this week, the ISA is on track, and The Bear is waiting.", align: "left", valign: "center", size: "m", color: null }),
    w("finance.balance", 8, 0, 4, 2, { accountId: cur0?.id ?? "", label: "Current account" }),
    w("watchlist.continue", 0, 2, 6, 3, {}),
    w("lists.today", 6, 2, 3, 3, {}),
    ...(n ? [w("habit", 9, 2, 3, 3, { databaseId: n.work.id, datePropId: n.wDate.id, viewId: "", weeks: 12, label: "Workouts" })] : []),
    w("calendar.agenda", 0, 5, 4, 3, {}),
    w("finance.upcoming", 4, 5, 4, 3, {}),
    w("books.reading", 8, 5, 4, 3, {}),
  ]);
  const money = dash("Money", "wallet", 1, [
    w("finance.balance", 0, 0, 3, 2, { accountId: "", label: "Net worth" }),
    w("finance.spending", 3, 0, 3, 2, {}),
    ...(fin ? fin.accounts.filter((a) => ["Rainy day savings", "Stocks ISA"].includes(a.name)).map((a, i) => w("finance.balance", 6 + i * 3, 0, 3, 2, { accountId: a.id, label: a.name })) : []),
    w("finance.trend", 0, 2, 7, 3, {}),
    w("finance.budgets", 7, 2, 5, 3, { limit: 6 }),
    w("finance.recent", 0, 5, 12, 3, { limit: 6, accountId: "" }),
  ]);
  const widgets = [];
  if (n) {
    widgets.push(
      w("metric", 0, 0, 3, 2, { databaseId: n.work.id, viewId: "", propId: n.wMin.id, op: "sum", label: "Minutes trained" }),
      w("metric", 3, 0, 3, 2, { databaseId: n.work.id, viewId: "", propId: n.wKm.id, op: "sum", label: "Kilometres" }),
      w("metric", 6, 0, 3, 2, { databaseId: n.reading.id, viewId: "", propId: "", op: "count", label: "Books on the list" }),
      w("watchlist.stats", 9, 0, 3, 2, { period: "sixMonths" }),
      w("habit", 0, 2, 6, 3, { databaseId: n.work.id, datePropId: n.wDate.id, viewId: "", weeks: 16, label: "Training" }),
      w("chart", 6, 2, 6, 3, { databaseId: n.work.id, viewId: "", kind: "bar", xPropId: n.wType.id, yPropId: n.wMin.id, yAgg: "sum", seriesPropId: "", label: "Minutes by type" }),
      w("db-view", 0, 5, 7, 3, { databaseId: n.projects.id, viewId: n.projects.views[0].id }),
      w("watchlist.queue", 7, 5, 5, 3, {}),
    );
  }
  const life = dash("Life", "activity", 2, widgets);
  await api("/home/sync", "POST", { dashboards: { upserts: Object.fromEntries([today, money, life].map((d) => [d.id, d])) } });
  console.log("home: 3 dashboards");
}

// ================================================================== LISTS
// Simple lists (the advanced ones come from notes() above).
const dayOff = (n) => iso(daysAgo(-n));
async function lists() {
  const cur = await api("/lists");
  if (Object.values(cur.lists ?? {}).some((l) => l.kind === "simple")) { console.log("lists: already has simple lists, skipping"); return; }
  const labels = {};
  for (const [name, color] of [["errand", "orange"], ["home", "green"], ["work", "blue"], ["call", "purple"]]) labels[name] = (await api("/lists/labels", "POST", { name, color })).label.id;
  const mk = (name, icon, iconColor, order) => ({ id: id(), kind: "simple", name, icon, iconColor, layout: "checklist", showCompleted: false, folderId: null, order, createdAt: NOW, updatedAt: NOW });
  const inbox = mk("Inbox", "inbox", "blue", -3), home = mk("House", "house", "green", -2), shop = mk("Groceries", "shopping-basket", "orange", -1);
  await api("/lists/sync", "POST", { upserts: { [inbox.id]: inbox, [home.id]: home, [shop.id]: shop } });
  const item = (listId, title, extra = {}) => api("/lists/items", "POST", { listId, title, ...extra }).then((r) => r.item);
  let pos = 0;
  const I = (listId, title, extra) => item(listId, title, { position: pos++, ...extra });
  await I(inbox.id, "Book dentist", { dueDate: dayOff(0), priority: 2, labels: [labels.call] });
  await I(inbox.id, "Pay Amex", { dueDate: dayOff(0), dueTime: "18:00", priority: 1 });
  await I(inbox.id, "Call Mum", { dueDate: dayOff(0), labels: [labels.call] });
  const trip = await I(inbox.id, "Renew passport", { dueDate: dayOff(3), priority: 1, labels: [labels.errand] });
  await I(inbox.id, "Print the photo form", { parentId: trip.id });
  await I(inbox.id, "Post office", { parentId: trip.id, labels: [labels.errand] });
  await I(inbox.id, "Send the design review notes", { dueDate: dayOff(1), labels: [labels.work] });
  await I(inbox.id, "Water the plants", { dueDate: dayOff(2), repeat: { every: 3, unit: "day" }, labels: [labels.home] });
  await I(inbox.id, "Return the hiking boots", { dueDate: dayOff(-1), labels: [labels.errand] });
  const sec = async (listId, name, i) => (await api("/lists/sections", "POST", { listId, name, position: i })).section.id;
  const kitchen = await sec(home.id, "Kitchen", 0), garden = await sec(home.id, "Garden", 1), admin = await sec(home.id, "Admin", 2);
  await I(home.id, "Descale the kettle", { sectionId: kitchen, labels: [labels.home] });
  await I(home.id, "Fix the drawer runner", { sectionId: kitchen, dueDate: dayOff(5) });
  await I(home.id, "Plant the tulip bulbs", { sectionId: garden, dueDate: dayOff(4), priority: 2 });
  await I(home.id, "Clear the gutters", { sectionId: garden });
  await I(home.id, "Renew home insurance", { sectionId: admin, dueDate: dayOff(9), priority: 1 });
  await I(home.id, "Read the meters", { sectionId: admin, repeat: { every: 1, unit: "month" }, dueDate: dayOff(1) });
  const veg = await sec(shop.id, "Fruit and veg", 0), dairy = await sec(shop.id, "Dairy", 1), cupboard = await sec(shop.id, "Cupboard", 2);
  for (const [s, t] of [[veg, "Leeks"], [veg, "Lemons"], [veg, "Spinach"], [dairy, "Feta"], [dairy, "Greek yoghurt"], [dairy, "Eggs"], [cupboard, "White miso"], [cupboard, "Chickpeas"], [cupboard, "Basmati rice"]]) await I(shop.id, t, { sectionId: s });
  console.log("lists: 3 simple lists");
}

// =============================================================== CALENDAR
async function calendar() {
  let { calendars } = await api("/calendar/calendars");
  const r = await api(`/calendar/range?from=${dayOff(-40)}&to=${dayOff(60)}`);
  if (r.occurrences.length) { console.log("calendar: already has events, skipping"); return; }
  const personal = calendars.find((c) => c.kind === "local")?.id ?? (await api("/calendar/calendars", "POST", { name: "Personal", color: "blue" })).calendar.id;
  const work = (await api("/calendar/calendars", "POST", { name: "Work", color: "purple" })).calendar.id;
  const fit = (await api("/calendar/calendars", "POST", { name: "Training", color: "green" })).calendar.id;
  // Monday of this week
  const mon = new Date(TODAY); mon.setDate(mon.getDate() - ((mon.getDay() + 6) % 7));
  const d = (n) => { const x = new Date(mon); x.setDate(x.getDate() + n); return iso(x); };
  const ev = (calendarId, title, start, end, extra = {}) => api("/calendar/events", "POST", { calendarId, title, start, end, ...extra });
  await ev(work, "Stand-up", `${d(0)}T09:30`, `${d(0)}T09:45`, { rrule: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR" });
  await ev(fit, "Run club", `${d(1)}T07:00`, `${d(1)}T08:00`, { rrule: "FREQ=WEEKLY;BYDAY=TU,TH", location: "Victoria Park" });
  await ev(fit, "Long run", `${d(6)}T08:30`, `${d(6)}T10:30`, { rrule: "FREQ=WEEKLY;BYDAY=SU" });
  await ev(work, "Design review", `${d(0)}T14:00`, `${d(0)}T15:30`, { location: "Studio 2", description: "Token sheet and dark theme." });
  await ev(work, "Portfolio crit with Priya", `${d(2)}T11:00`, `${d(2)}T12:00`);
  await ev(work, "Sprint planning", `${d(3)}T10:00`, `${d(3)}T11:30`);
  await ev(work, "Lunch with Sam", `${d(4)}T12:30`, `${d(4)}T13:30`, { location: "Dishoom" });
  await ev(personal, "Dentist", `${d(2)}T16:30`, `${d(2)}T17:00`);
  await ev(personal, "Pottery class", `${d(2)}T19:00`, `${d(2)}T21:00`, { rrule: "FREQ=WEEKLY;BYDAY=WE" });
  await ev(personal, "Dinner at Sam & Priya's", `${d(5)}T19:30`, `${d(5)}T22:30`);
  await ev(personal, "Farmers' market", `${d(5)}T10:00`, `${d(5)}T11:30`);
  await ev(personal, "Mum's birthday", d(10), d(10), { allDay: true, rrule: "FREQ=YEARLY" });
  await ev(personal, "Flight to Tokyo (BA5)", `${d(17)}T11:15`, `${d(17)}T23:59`, { location: "Heathrow T5" });
  await ev(personal, "Japan trip", d(18), d(31), { allDay: true });
  await ev(personal, "Christmas at Mum's", d(24), d(26), { allDay: true });
  console.log("calendar: 3 calendars, 15 events");
}

// ================================================================= CANVAS
async function canvas() {
  const cur = await api("/canvas/boards");
  if (cur.length) { console.log("canvas: already has boards, skipping"); return; }
  let z = 0;
  const base = (x, y, w, h) => ({ id: id(), x, y, w, h, z: z++ });
  const note = (x, y, text, color, extra = {}) => ({ ...base(x, y, 210, 170), kind: "note", text, color, size: 18, ...extra });
  const shape = (x, y, w, h, text, fill, extra = {}) => ({ ...base(x, y, w, h), kind: "shape", shape: "rounded", text, fill, stroke: "none", dash: false, size: 16, align: "center", ...extra });
  const text = (x, y, w, t, size = 32, extra = {}) => ({ ...base(x, y, w, size * 1.6), kind: "text", text: t, color: "ink", size, align: "left", ...extra });
  const frame = (x, y, w, h, title, color = "muted") => ({ ...base(x, y, w, h), kind: "frame", title, color });
  const fA = frame(-40, 60, 760, 560, "Research"), fB = frame(780, 60, 900, 560, "Flow");
  const items = [
    fA, fB,
    text(-40, -60, 900, "Portfolio redesign", 44, { font: "display", bold: true }),
    text(-40, 4, 900, "Goals, the visitor's path, and what ships first", 18, { ink: "muted" }),
    note(0, 120, "Case studies feel too long. Lead with the outcome", "#ffd84d", { font: "hand", size: 21 }),
    note(240, 120, "Recruiters skim on phones: 30 seconds max", "#ff9ec7", { font: "hand", size: 21 }),
    note(480, 120, "Show process, not just polish", "#8fe3c9", { font: "hand", size: 21 }),
    note(0, 330, "One accent colour, mono labels, like Cortex", "#9ec5ff", { font: "hand", size: 21 }),
    note(240, 330, "Dark first, light as an option", "#ffd84d", { font: "hand", size: 21 }),
    note(480, 330, "Fast. No hero video", "#c9b6ff", { font: "hand", size: 21 }),
  ];
  const s1 = shape(830, 140, 180, 80, "Landing", "#2fd9b4", { bold: true });
  const s2 = shape(1100, 140, 180, 80, "Selected work", "#3a3f4b");
  const s3 = shape(1380, 140, 180, 80, "Case study", "#3a3f4b");
  const s4 = shape(1100, 330, 180, 100, "Contact?", "#ffb347", { shape: "diamond" });
  const s5 = shape(1380, 340, 180, 80, "Book a call", "#2fd9b4", { bold: true });
  const s6 = shape(830, 340, 180, 80, "About", "#3a3f4b");
  items.push(s1, s2, s3, s4, s5, s6);
  const edge = (a, b, label = "", extra = {}) => ({ id: id(), from: { item: a.id }, to: { item: b.id }, route: "curve", startArrow: false, endArrow: true, label, color: "muted", dash: false, width: 2, ...extra });
  const edges = [edge(s1, s2), edge(s2, s3, "pick one"), edge(s3, s4), edge(s4, s5, "yes"), edge(s4, s6, "not yet", { dash: true }), edge(s6, s1, "", { route: "elbow" })];
  await api("/canvas/boards", "POST", { title: "Portfolio redesign", data: { background: "dots", viewport: { x: 0, y: 0, zoom: 1 }, items, edges } });
  await api("/canvas/boards", "POST", { title: "Japan trip map" });
  console.log("canvas: 2 boards");
}

// ================================================================== BOOKS
// Real Open Library works; the server fetches their details.
async function books() {
  const cur = await api("/books/library");
  if (cur.books.length) { console.log("books: already has books, skipping"); return; }
  const put = async (q, status, patch) => {
    const hit = (await api(`/books/search?q=${encodeURIComponent(q)}`)).results?.[0];
    if (!hit) return console.log("books: no match for", q);
    await api(`/books/library/${hit.key}`, "PUT", { status });
    if (patch) await api(`/books/library/${hit.key}`, "PATCH", patch);
  };
  const read = [
    ["Project Hail Mary Andy Weir", 5, 30], ["Tomorrow, and Tomorrow, and Tomorrow Zevin", 5, 60], ["The Design of Everyday Things Norman", 4, 90],
    ["Klara and the Sun Ishiguro", 4, 120], ["Piranesi Susanna Clarke", 5, 150], ["Atomic Habits James Clear", 3, 200],
    ["The Left Hand of Darkness Le Guin", 4, 240], ["Station Eleven Mandel", 5, 280], ["Dune Frank Herbert", 5, 330],
    ["The Hobbit Tolkien", 4, 400], ["Thinking, Fast and Slow Kahneman", 3, 430], ["Norwegian Wood Murakami", 4, 470],
    ["Educated Tara Westover", 5, 520], ["The Martian Andy Weir", 4, 560], ["Circe Madeline Miller", 4, 600],
  ];
  for (const [q, rating, ago] of read) await put(q, "read", { rating, finishedAt: iso(daysAgo(ago)), startedAt: iso(daysAgo(ago + 12)) });
  await put("Thinking in Systems Meadows", "reading", { progress: 142 });
  await put("Sea of Tranquility Mandel", "reading", { progress: 61 });
  for (const q of ["Babel R. F. Kuang", "The Overstory Richard Powers", "A Psalm for the Wild-Built", "Refactoring UI"]) await put(q, "want");
  console.log("books: library filled");
}

// ========================================================= WIRING EXTRAS
// Page links in Notes, an Up next queue in Watchlist, confirmed recurring payments.
async function extras() {
  const n = await api("/notes");
  const pages = Object.values(n.pages ?? {});
  const by = (t) => pages.find((p) => p.title === t);
  const goals = by("2026 goals"), japan = by("Japan trip"), books = by("Books"), review = by("Notes from the design review");
  const link = (p) => `<span data-mention="" data-page-id="${p.id}">${p.title}</span>`;
  const upserts = {};
  if (goals && japan && books && !goals.content.includes("data-mention")) {
    upserts[goals.id] = { ...goals, content: goals.content.replace("<p>Progress lives", `<h2>Travel</h2><p>Two weeks in Japan in December: plans on ${link(japan)}. Reading for the flight is on ${link(books)}.</p><p>Progress lives`), updatedAt: Date.now() };
  }
  if (review && goals && !review.content.includes("data-mention")) {
    upserts[review.id] = { ...review, content: review.content + `<p>This feeds the portfolio goal on ${link(goals)}.</p>`, updatedAt: Date.now() };
  }
  if (Object.keys(upserts).length) { await api("/notes/sync", "POST", { pages: { upserts } }); console.log("notes: page links added"); }

  const lib = (await api("/watchlist/library")).entries ?? [];
  if (!lib.some((e) => e.queuePos != null)) {
    const pickQ = [...lib.filter((e) => e.status === "watching").slice(0, 2), ...lib.filter((e) => e.status === "watchlist").slice(0, 3)];
    for (const e of pickQ) await api(`/watchlist/queue/${e.mediaType}/${e.tmdbId}`, "POST", {});
    console.log("watchlist: up next queue of", pickQ.length);
  }

  const rec = (await api("/finance/recurring")).recurring ?? [];
  for (const r of rec.filter((x) => x.status === "detected").slice(0, 6)) await api("/finance/recurring", "PUT", { key: r.key, status: "confirmed" });
}

const fin = await finance();
const n = await notes();
await home(n, fin);
await watchlist();
await recipes();
await lists();
await calendar();
await canvas();
await books();
await extras();
console.log("done");
