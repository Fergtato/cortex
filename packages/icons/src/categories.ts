/*
 * Browsing aids for the icon catalogue. Lucide ships names only (no tags or
 * categories in the package), so categories are matched from the kebab-case
 * name and search widens a few everyday words to the names that mean them.
 * An icon can sit in more than one category; one that matches none is in
 * "Other".
 */

export interface IconCategory {
  id: string;
  label: string;
  test: RegExp;
}

const words = (list: string) => new RegExp(`(^|-)(${list.trim().split(/\s+/).join("|")})(-|$|\\d)`);

export const ICON_CATEGORIES: IconCategory[] = [
  { id: "interface", label: "Interface", test: words("check x plus minus menu more ellipsis grip search filter zoom-in zoom-out settings settings-2 cog sliders sliders-horizontal toggle-left toggle-right loader power log-in log-out bell info circle-help badge-help ban external-link link link-2 unlink copy share share-2 download upload trash trash-2 delete eraser refresh-cw refresh-ccw rotate-cw rotate-ccw maximize minimize maximize-2 minimize-2 expand shrink eye eye-off pin pin-off bookmark star heart thumbs-up thumbs-down flag tag tags hash at-sign asterisk equal slash") },
  { id: "arrows", label: "Arrows", test: words("arrow arrows arrow-big chevron chevrons move corner undo undo-2 redo redo-2 iteration repeat shuffle between fold unfold forward reply") },
  { id: "text", label: "Text & editing", test: words("text type bold italic underline strikethrough heading pilcrow quote list list-ordered list-todo align indent outdent pen pencil pen-line highlighter spell-check case letter-text baseline subscript superscript wrap-text whole-word remove-formatting signature notebook-pen square-pen") },
  { id: "files", label: "Files & folders", test: words("file files folder folders archive clipboard paperclip save book-copy notebook sticky-note scroll package inbox library album") },
  { id: "communication", label: "Communication", test: words("mail mails message message-circle message-square messages-square phone send at-sign voicemail contact megaphone rss bell speech podcast mailbox") },
  { id: "media", label: "Media & music", test: words("play pause stop music music-2 video film camera image images mic volume volume-2 speaker radio tv disc headphones clapperboard cassette audio-lines aperture projector skip-forward skip-back rewind fast-forward airplay cast gallery-horizontal drum guitar piano popcorn") },
  { id: "devices", label: "Devices", test: words("monitor laptop smartphone tablet keyboard mouse printer cpu hard-drive server usb battery plug wifi bluetooth router cable memory-stick microchip webcam watch gamepad gamepad-2 joystick tv-minimal headset touchpad scan qr-code barcode satellite radar antenna") },
  { id: "development", label: "Code & data", test: words("code code-xml terminal binary bug git github gitlab braces brackets regex variable function command database cloud network workflow webhook container blocks component boxes layers bot") },
  { id: "charts", label: "Charts & numbers", test: words("chart graph trending-up trending-down activity gauge sigma calculator table sheet kanban gantt-chart pie-chart presentation percent divide plus-minus infinity pi radical") },
  { id: "shapes", label: "Shapes & layout", test: words("square circle triangle hexagon octagon pentagon diamond star heart box cuboid cylinder cone pyramid torus shapes layout layout-grid layout-dashboard grid columns rows panel panel-left sidebar app-window frame group ungroup dot spline") },
  { id: "design", label: "Design & tools", test: words("crop ruler scissors brush paintbrush paint-bucket palette pipette wand sparkles sparkle pen-tool vector-square lasso blend contrast swatch-book stamp spray-can hammer wrench screwdriver drill axe shovel pickaxe construction hard-hat magnet anvil pocket-knife drafting-compass") },
  { id: "time", label: "Time & calendar", test: words("calendar calendars clock alarm-clock timer hourglass history watch stopwatch sunrise sunset") },
  { id: "people", label: "People", test: words("user users person baby contact hand hands smile frown meh laugh angry annoyed accessibility footprints id-card badge venus mars person-standing smile-plus speech") },
  { id: "places", label: "Home & places", test: words("home house house-plus building buildings building-2 school hospital hotel store warehouse factory castle church landmark tent map map-pin globe earth flag bed sofa lamp lamp-desk bath toilet door-open door-closed fence armchair key lock unlock tree-pine trees mountain city") },
  { id: "travel", label: "Travel & transport", test: words("car bus train tram-front plane ship sailboat bike truck tractor caravan fuel parking traffic-cone road map compass luggage tickets ticket rocket helicopter cable-car ambulance forklift scooter anchor backpack navigation milestone route signpost locate earth globe") },
  { id: "nature", label: "Nature & weather", test: words("sun moon cloud cloud-rain cloud-snow rain snow wind tornado thermometer umbrella leaf leafy-green flower flower-2 tree trees sprout clover mountain waves droplet droplets flame zap snowflake rainbow shell feather sun-moon cloudy haze") },
  { id: "animals", label: "Animals", test: words("bird fish cat dog rabbit turtle squirrel rat snail worm paw-print bee bug panda cow pig horse owl bat snake shrimp dove whale shark duck unicorn frog fox turkey sheep dino deer hedgehog penguin octopus crab spider ant butterfly") },
  { id: "food", label: "Food & drink", test: words("coffee cup-soda beer wine martini glass-water milk pizza sandwich soup salad cake cake-slice cookie croissant ice-cream popcorn candy lollipop dessert utensils utensils-crossed chef-hat cooking-pot carrot apple cherry grape banana citrus beef ham drumstick egg egg-fried wheat bean nut popsicle donut bottle kettle refrigerator microwave salad vegan hop pretzel bread sushi noodles taco burger fries tea soda honey grill fork spoon knife bowl plate whisk") },
  { id: "money", label: "Shopping & money", test: words("shopping-bag shopping-cart shopping-basket cart bag store wallet credit-card banknote coins dollar-sign euro pound-sterling japanese-yen bitcoin receipt piggy-bank percent tag ticket gift gem diamond hand-coins circle-dollar-sign vault briefcase handshake landmark scale") },
  { id: "health", label: "Health & science", test: words("heart-pulse activity stethoscope syringe pill tablets hospital ambulance bandage cross dna microscope test-tube flask flask-conical thermometer brain bone ear eye hand-heart accessibility beaker atom radiation biohazard orbit telescope") },
  { id: "sport", label: "Sport & games", test: words("dumbbell bike trophy medal award volleyball football dribbble goal weight biceps-flexed dice dice-1 dice-5 gamepad gamepad-2 joystick puzzle chess-king chess-queen chess-knight chess-pawn spade club swords sword target crosshair ferris-wheel kite tent-tree") },
  { id: "security", label: "Security", test: words("lock lock-open unlock key key-round shield shield-check shield-alert fingerprint scan-face siren alert triangle-alert octagon-alert vault eye-off user-lock") },
];

/** Category ids an icon belongs to ("other" when none match). */
export function categoriesOf(name: string): string[] {
  const ids = ICON_CATEGORIES.filter((c) => c.test.test(name)).map((c) => c.id);
  return ids.length ? ids : ["other"];
}

/** Everyday words → name fragments, so "money" finds wallet and "gear" finds cog. */
const SYNONYMS: Record<string, string[]> = {
  money: ["wallet", "coins", "banknote", "piggy", "dollar", "pound", "euro", "credit-card", "receipt"],
  finance: ["wallet", "coins", "banknote", "chart", "trending", "landmark"],
  cash: ["banknote", "coins", "wallet"],
  pay: ["credit-card", "wallet", "receipt", "banknote"],
  home: ["house", "home"],
  house: ["house", "home"],
  settings: ["cog", "settings", "sliders", "wrench"],
  gear: ["cog", "settings"],
  delete: ["trash", "eraser", "x"],
  bin: ["trash"],
  remove: ["trash", "x", "minus"],
  add: ["plus"],
  email: ["mail", "inbox", "send"],
  photo: ["image", "camera", "aperture"],
  picture: ["image", "camera"],
  note: ["notebook", "sticky-note", "file-text", "pen"],
  notes: ["notebook", "sticky-note", "file-text"],
  todo: ["list-todo", "square-check", "check", "list-checks"],
  task: ["list-todo", "square-check", "check"],
  done: ["check", "circle-check", "square-check"],
  movie: ["film", "clapperboard", "popcorn", "tv"],
  film: ["film", "clapperboard", "popcorn"],
  show: ["tv", "film", "monitor-play"],
  read: ["book", "library", "glasses"],
  food: ["utensils", "chef-hat", "pizza", "salad", "soup", "apple"],
  cook: ["chef-hat", "cooking-pot", "utensils", "flame"],
  recipe: ["chef-hat", "cooking-pot", "utensils", "book"],
  drink: ["coffee", "cup", "beer", "wine", "martini", "glass-water"],
  workout: ["dumbbell", "biceps", "activity", "footprints", "bike"],
  gym: ["dumbbell", "biceps"],
  fitness: ["dumbbell", "activity", "heart-pulse", "footprints"],
  run: ["footprints", "activity"],
  health: ["heart-pulse", "activity", "stethoscope", "pill"],
  love: ["heart"],
  like: ["heart", "thumbs-up", "star"],
  favourite: ["star", "heart"],
  favorite: ["star", "heart"],
  idea: ["lightbulb", "sparkles"],
  work: ["briefcase", "building", "laptop"],
  job: ["briefcase"],
  travel: ["plane", "luggage", "map", "globe", "tickets", "train"],
  holiday: ["plane", "palmtree", "luggage", "tent", "sun"],
  weather: ["sun", "cloud", "rain", "snow", "wind", "umbrella"],
  time: ["clock", "timer", "hourglass", "alarm"],
  date: ["calendar"],
  schedule: ["calendar", "clock"],
  chat: ["message", "messages"],
  people: ["users", "user"],
  person: ["user", "person"],
  team: ["users"],
  family: ["users", "baby", "house"],
  code: ["code", "terminal", "braces", "git"],
  shop: ["shopping", "store", "cart"],
  buy: ["shopping", "cart", "credit-card"],
  groceries: ["shopping-basket", "shopping-cart", "apple", "carrot"],
  pet: ["dog", "cat", "paw", "rabbit", "fish"],
  plant: ["sprout", "leaf", "flower", "tree"],
  garden: ["sprout", "flower", "shovel", "trees"],
  game: ["gamepad", "dice", "puzzle", "joystick", "chess"],
  learn: ["graduation-cap", "book", "school", "library"],
  school: ["school", "graduation-cap", "backpack", "pencil"],
  goal: ["target", "flag", "trophy", "goal"],
  win: ["trophy", "medal", "award", "crown"],
  warning: ["triangle-alert", "octagon-alert", "siren", "circle-alert"],
  error: ["circle-x", "octagon-x", "triangle-alert", "bug"],
  security: ["lock", "shield", "key", "fingerprint"],
  password: ["key", "lock", "asterisk"],
  link: ["link", "external-link", "unlink"],
  web: ["globe", "earth", "link", "app-window"],
  car: ["car", "fuel", "parking"],
  bills: ["receipt", "file-text", "banknote"],
  music: ["music", "headphones", "disc", "guitar", "piano"],
  sleep: ["bed", "moon", "alarm-clock"],
  night: ["moon", "star", "bed"],
  clean: ["spray-can", "brush", "sparkles", "washing-machine"],
};

/** "arrow-up-right" → "Arrow up right" */
export function humanize(name: string): string {
  const s = name.replace(/-/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function scoreToken(name: string, parts: string[], t: string): number {
  if (name === t) return 100;
  if (name.startsWith(t)) return 72;
  if (parts.some((p) => p.startsWith(t))) return 56;
  if (name.includes(t)) return 36;
  const syn = SYNONYMS[t] ?? Object.entries(SYNONYMS).find(([k]) => t.length >= 3 && k.startsWith(t))?.[1];
  if (syn?.some((s) => name === s || name.startsWith(s + "-") || name.startsWith(s) || parts.includes(s))) return 30;
  // Typo-tolerant last resort: every letter in order ("calndr" finds calendar).
  if (t.length >= 4) {
    let i = 0;
    for (const ch of name) if (ch === t[i]) i++;
    if (i === t.length) return 8;
  }
  return 0;
}

/** Ranks names against a query; every word must match something. */
export function searchIcons(names: readonly string[], query: string): string[] {
  const tokens = query.trim().toLowerCase().replace(/[^a-z0-9 -]/g, "").split(/[\s]+/).filter(Boolean);
  if (!tokens.length) return [...names];
  const hits: { n: string; s: number }[] = [];
  for (const n of names) {
    const parts = n.split("-");
    let total = 0;
    for (const t of tokens) {
      const s = scoreToken(n, parts, t);
      if (!s) {
        total = 0;
        break;
      }
      total += s;
    }
    if (total) hits.push({ n, s: total });
  }
  hits.sort((a, b) => b.s - a.s || a.n.length - b.n.length || a.n.localeCompare(b.n));
  return hits.map((h) => h.n);
}
