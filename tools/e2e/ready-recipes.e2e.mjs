#!/usr/bin/env node
// Every ready-made recipe of Recipes on the real host with the real apps, as a person meets them: an ordinary month with awkward
// names in it, a first day with nothing in it, and a needed app that is not there. Reads what each one wrote, takes the run back
// with "Undo this run" and compares what every app holds with how it was before.
//   node tools/e2e/ready-recipes.e2e.mjs [target/debug/mini] --part=data|empty|missing [--zone=Asia/Kolkata] [--only=id,id] [--share=1/2]
//   Without --part: `data` in Kolkata, in Los Angeles and a few minutes before and after midnight, then `empty` and `missing`.
//   One half of a part takes about half a minute, twice that on a busy machine; several run at once (--at-once=1 for one by one).
//   Needs the packed apps (`pnpm build`).
//   OUT=<dir> keeps every text the recipes wrote, one file for each part, to read it as a person would.
// Left out, by name, in LEFT_OUT: what needs a web page, a model, a terminal or the Browser's own window.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, "../..");
const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const BIN = resolve(args.find((a) => !a.startsWith("--")) ?? process.env.MINI_E2E_BINARY ?? join(root, "target/debug/mini"));

/** The zone in which it is closest to `clock` o'clock right now and still the same side of midnight, whenever the script is started. */
function zoneAt(clock) {
  const [hour, minute] = clock.split(":").map(Number), d = new Date();
  const zones = [...Array.from({ length: 27 }, (_, i) => [i - 12, `Etc/GMT${i - 12 > 0 ? "-" : "+"}${Math.abs(i - 12)}`]), [5.5, "Asia/Kolkata"], [6.5, "Asia/Yangon"], [4.5, "Asia/Kabul"], [5.75, "Asia/Kathmandu"], [9.5, "Australia/Darwin"], [-9.5, "Pacific/Marquesas"]];
  const near = zones.flatMap(([east, zone]) => { const at = (d.getUTCHours() * 60 + d.getUTCMinutes() + east * 60 + 2880) % 1440; return Math.floor(at / 60) === hour ? [[Math.abs((at % 60) - minute), zone]] : []; });
  return near.sort((a, b) => a[0] - b[0])[0][1];
}

if (!flag("part")) {
  const parts = [["data", "Asia/Kolkata"], ["data", "America/Los_Angeles"], ["data", "23:30"], ["data", "00:10"], ["empty", "Asia/Kolkata"], ["missing", "Asia/Kolkata"]];
  const jobs = parts.flatMap(([part, zone]) => ["1/2", "2/2"].map((share) => [`--part=${part}`, `--zone=${zone}`, `--share=${share}`]));
  // Each has a Mini of its own, so several go at once. What one says comes out in one piece.
  let bad = 0, next = 0;
  const one = async () => {
    while (next < jobs.length) {
      const child = spawn(process.execPath, [fileURLToPath(import.meta.url), BIN, ...jobs[next++]], { stdio: ["ignore", "pipe", "pipe"] });
      let said = "";
      for (const s of [child.stdout, child.stderr]) s.setEncoding("utf8").on("data", (d) => { said += d; });
      const code = await new Promise((ok) => { child.on("error", (e) => { said += `${e.message}\n`; ok(1); }); child.on("close", ok); });
      if (code !== 0) bad++;
      process.stdout.write(said);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, Number(flag("at-once") ?? Math.ceil(availableParallelism() * 0.75)))) }, one));
  process.exit(bad ? 1 : 0);
}

const PART = flag("part"), ZONE = flag("zone") ?? "Asia/Kolkata", ONLY = flag("only")?.split(",");
process.env.TZ = /^\d\d:\d\d$/.test(ZONE) ? zoneAt(ZONE) : ZONE;
const { startRealHost } = await import("./lib.mjs");

/** Not run here, and why. */
const LEFT_OUT = {
  "watch-page": "needs a real web page in the Browser's window",
  "open-my-pages": "opens tabs in the Browser's window",
  "summarise-page": "needs a model", "explain-terminal-error": "needs a model", "review-file": "needs a model", "read-later-digest": "needs a model",
  "weekly-reading-digest": "needs a model", "team-board-standup": "needs a model", "handed-brief": "needs a model",
};
/** `--share=1/3`: the first third of the recipes, so that one command stays short on a busy machine. */
const [SHARE, SHARES] = (flag("share") ?? "1/1").split("/").map(Number);
/** What has to be there first, said in words: that is an answer on a first day, not a fault. */
const NOT_YET = { "what-i-committed": /is not a Git project/, "to-read-this-week": /Turn on “Let recipes/, "highlights-this-week": /Turn on “Let recipes/ };
/** They write on an empty day too, and why. */
const KEEPS = {
  "daily-log": "what the person typed", "birthday-present": "who and when, as typed", "after-my-trip": "a page for the trip that was named", "new-bill-note": "a page for the bill that was named", "focus-and-log": "the focus block that began", "handed-todo": "what was handed over",
  "open-todos": "the one list that is kept up to date: it says that there are none", "plan-tomorrow": "a page to plan on: it says that nothing was found", "week-ahead": "a page to plan on: it says that nothing was found",
};
const APPS = ["platform", "notes", "files", "schedule", "focus", "teamboard", "browser", "habits", "belongings", "bills", "chores", "cookbook", "flashcards", "keepintouch", "sharedcosts", "spending", "trips", "articles", "sysmon", "recipes"].map((a) => `dev.mini.${a}`);

/** A page to fill in has lines that end where the person writes. */
const TO_FILL_IN = (id) => (id === "new-bill-note" ? ["something left out"] : []);

let failures = 0;
const say = [];
const check = (ok, what, detail) => {
  if (ok) return;
  failures++;
  console.log(`FAIL  ${what}${detail === undefined ? "" : `\n      ${(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 900)}`}`);
};

const began = Date.now();
const host = await startRealHost(BIN);
const call = async (method, path, body, token = host.shellToken) => {
  const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`${method} ${path} ${body?.action ?? ""}: ${r.status} ${JSON.stringify(json).slice(0, 400)}`), { said: json });
  return json;
};
const took = new Map();
const run = async (action, input = {}) => {
  const from = Date.now();
  const r = await call("POST", "/actions/invoke", { action, input, context: { workspace: host.workspaceId } });
  took.set(action, (took.get(action) ?? 0) + Date.now() - from);
  if (r.status !== "ok") throw new Error(`${action}: ${r.status} ${JSON.stringify(r.error ?? r).slice(0, 400)}`);
  return r.output;
};
const tokens = new Map();
/** Writes what an app's own view keeps, where no action does without that view open. */
const keep = async (app, key, value) => {
  if (!tokens.has(app)) tokens.set(app, (await call("POST", `/apps/${app}/token`, { instance: "seed" })).token);
  await call("POST", "/cap/storage.kv/set", { key, value }, tokens.get(app));
};

// ---------------------------------------------------------------- an ordinary month, with awkward names

const HOUR = 3_600_000, DAY = 24 * HOUR, now = Date.now();
const pad = (n) => String(n).padStart(2, "0");
const at = (days, h = 0, min = 0) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, h, min).getTime(); };
const iso = (days) => { const d = new Date(at(days, 12)); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const spelled = (days) => new Date(at(days, 12)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const LONG = "Ask the housing association about the damp wall behind the washing machine, the broken extractor fan and who pays for the plumber who came twice in one month";
const MARKS = 'Plan "Zoë & Søren" [draft] [[Budget 2026]] *v2*';
const file = (path, text, days = 0) => { const p = join(host.workspace, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); if (days) utimesSync(p, new Date(now + days * DAY), new Date(now + days * DAY)); };
const git = (...a) => execFileSync("git", ["-c", "user.name=Zoë Müller", "-c", "user.email=zoe@example.com", ...a], { cwd: host.workspace, stdio: "ignore", env: { ...process.env, TZ: process.env.TZ } });
const ids = {};

const SEED = {
  notes: async () => {
    const add = async (key, text) => { ids[key] = (await run("notes.create.v1", { text })).id; };
    await add("spanish", "Spanish 🇪🇸 café words\n\nhola - hello\nel niño - the boy\n¿Qué tal? - How are you?\nA line with nothing to learn");
    await add("checklist", `Packing list\n\n- [x] Passport\n- [ ] Phone charger 🔌\n- [x] Toothbrush\n    - [ ] Toothpaste\n- [ ] ${LONG}`);
    await add("marks", `${MARKS}\n\n- [ ] Read "Clean [code]" by ${iso(0)}\n- [ ] Call Zoë about [[Budget 2026]] ${iso(-2)}\n- [ ] Pay the *deposit* ${iso(1)}\n- [ ] Renew the passport ${iso(32)}\n- [x] Send the draft`);
    await add("same1", `Shopping\n\n- [ ] Milk\n- [ ] Return the library books ${iso(-9)}`);
    await add("same2", `Shopping\n\n- [ ] Bread`);
    await add("empty", "Just a thought\n\nNothing to do here.");
    await add("weekly", "About Weekly planning, spring\n\nThings to raise in Weekly planning, spring.\n- [ ] Bring the numbers to Weekly planning, spring");
    await run("notes.import.add.v1", { from: "files", notes: [
      { text: "Old ideas 💡\n\n- [ ] Paint the shed\n- [ ] Sell the bike", createdAt: now - 400 * DAY, updatedAt: now - 400 * DAY },
      { text: "Grandma’s recipes [family]\n\nPancakes.", createdAt: now - 200 * DAY, updatedAt: now - 200 * DAY },
      { text: "Market list\n\n- [ ] Eggs from the market [free range]\n- [ ] Honey", createdAt: now - 2 * DAY, updatedAt: now - 2 * DAY },
      { text: "Never changed since\n\n- [ ] Ask the bank", createdAt: now - 45 * DAY, updatedAt: now - 45 * DAY },
    ] });
    // Ticked today in a note of two days ago: Notes tells only of a tick it can prove from an earlier version.
    const market = (await run("notes.list.v1", { limit: 100 })).notes.find((n) => n.title === "Market list").id;
    await run("notes.todo.set.v1", { id: market, line: 2, text: "Eggs from the market [free range]", done: true });
  },
  files: async () => {
    git("init", "-q", "-b", "main");
    file("Loose/Holiday photo.jpg", "x", -3); file("Loose/Résumé Zoë.pdf", "x", -40); file("Loose/budget (1).xlsx", "x", -1); file("Loose/budget.xlsx", "x"); file("Loose/notes [draft].txt", "hello", -100); file("Loose/README", "x"); file("Loose/Inner/deep.txt", "x");
    file("Big/old film 🎬.mov", Buffer.alloc(11 * 1024 * 1024), -200); file("Big/new film.mov", Buffer.alloc(11 * 1024 * 1024));
    file("Nothing here/.keep", "");
    file("docs/plan.md", "# Plan\n"); file("docs/plan [v2].md", "# Plan 2\n");
    file(".gitignore", "Big\n"); git("add", "docs", ".gitignore"); git("commit", "-qm", "Fix \"quotes\" & [brackets] in the café page");
    file("docs/plan.md", "# Plan\n\nMore.\n"); git("add", "docs"); git("commit", "-qm", "Add a plan\n\nWith a longer text that nobody needs in a list.");
  },
  board: async () => {
    for (const [key, title, due, more] of [["task", MARKS, 0, { notes: "Read it first.\n\n- [x] Open it\n- [ ] Send it to José", labels: ["home"] }], ["late", LONG, -3], ["", "Water bill 💧", 1], ["", "Shopping", 5], ["", "Shopping", 40], ["bare", "No date", null], ["done", "Book the room", null, { column: "done" }]]) {
      const r = await run("teamboard.task.create.v1", { title, ...(due === null ? {} : { due: iso(due) }), ...more });
      if (key) ids[key] = r.id ?? r.task?.id;
    }
  },
  schedule: async () => {
    const me = { id: "me", name: "Me" };
    if (PART !== "empty") await call("PUT", "/apps/dev.mini.schedule/settings", { recipesReadPrivate: true });
    const event = (id, title, start, end, more = {}) => keep("dev.mini.schedule", `collab/v1/p/schedule/e/${id}`, { value: { title, kind: "meeting", start, end, host: me, attendees: [], ...more }, seq: 1, by: "me", at: now });
    await event("e1", "Weekly planning, spring", at(0, 9), at(0, 10), { repeat: "weekly", attendees: [{ id: "z", name: "Zoë Müller", role: "attendee" }] });
    await event("e2", MARKS, at(0, 15, 30), at(0, 16));
    await event("e3", "Dentist", at(1, 0, 15), at(1, 1));
    await event("e4", "Dentist", at(1, 9), at(1, 10));
    await event("e5", "Late call ☎️", at(-1, 23, 30), at(0, 0, 0));
    await event("e6", "Conference in Lisbon", at(8), at(11), { allDay: true });
    await event("e7", LONG.slice(0, 110), at(5, 11), at(5, 12));
  },
  focus: async () => { await run("focus.session.start.v1", { title: "Draft “the plan”", minutes: 25 }); await run("focus.session.complete.v1", {}); },
  habits: async () => {
    for (const h of [{ name: "Read ten pages" }, { name: "Drink water 💧", amount: 8, unit: "glasses" }, { name: "Yoga [short]", every: "week", times: 3 }, { name: "Never done" }]) await run("habits.add.v1", { ...h, from: iso(-9) });
    for (const d of [-2, -1, 0]) await run("habits.tick.v1", { name: "Read ten pages", date: iso(d) });
    await run("habits.tick.v1", { name: "Drink water 💧", add: 8 }); await run("habits.tick.v1", { name: "Yoga [short]" });
  },
  chores: async () => {
    for (const [name, rhythm, last, place] of [["Change the water filter", "every 3 months", -100, "Kitchen"], ["Water the plants 🌱", "weekly", -7], ["Clean [both] ovens", "every 2 months", -58, "Kitchen"], ["Test the smoke alarm", "yearly", -200], ["Take out the bins", "weekly", -6]]) await run("chores.add.v1", { name, rhythm, lastDone: iso(last), ...(place ? { place } : {}) });
  },
  bills: async () => {
    await run("bills.currency.set.v1", { currency: "EUR" });
    for (const b of [{ name: "Rent", amount: "1450", howOften: "1 month", next: iso(-2), payMyself: true }, { name: "Électricité", amount: "82.40", howOften: "1 month", next: iso(0), changesEachTime: true, payMyself: true }, { name: "Music [family]", amount: "10.99", howOften: "1 month", next: iso(6) }, { name: "Cloud trial", amount: "2.99", howOften: "1 month", next: iso(4), freeTrial: true }, { name: "Car insurance", amount: "612", howOften: "1 year", next: iso(33) }]) await run("bills.add.v1", b);
  },
  spending: async () => {
    await run("spending.currency.set.v1", { currency: "EUR" });
    for (const t of ["12.50 lunch", "64.20 groceries", "9 bus ticket", "1 gum"]) await run("spending.add.v1", { text: t });
    await run("spending.add.v1", { amount: 38, what: 'Books, "used" & café', date: iso(0) });
    await run("spending.limit.set.v1", { limit: 600 });
  },
  cookbook: async () => {
    await run("cookbook.dish.add.v1", { name: "Crème brûlée [easy]", serves: 2, minutes: 40, ingredients: ["3 eggs", "200 ml cream", "1 onion"], steps: ["Mix.", "Bake."] });
    await run("cookbook.dish.add.v1", { name: "Mushroom risotto", serves: 2, ingredients: ["300 g mushrooms", "1 onion"], steps: ["Fry."] });
    await run("cookbook.week.plan.v1", { dish: "Mushroom risotto", date: iso(0) });
    await run("cookbook.week.plan.v1", { dish: "Crème brûlée [easy]", date: iso(1) });
    await run("cookbook.week.plan.v1", { text: "Dinner at José’s", date: iso(3) });
    await run("cookbook.shopping.add.v1", { text: "Milk\n1 kg flour\nBananas" });
    await run("cookbook.shopping.tick.v1", { name: "Milk" });
  },
  trips: async () => {
    ids.trip = (await run("trips.add.v1", { name: "Lisbon & São Paulo", from: iso(6), to: iso(9), places: "Lisbon, Sintra" })).id;
    await run("trips.booking.add.v1", { trip: "Lisbon & São Paulo", type: "flight", title: "Flight to Lisbon", from: iso(6), fromTime: "09:40", to: iso(6), toTime: "12:10", code: "X7RT2K" });
    await run("trips.packing.add.v1", { trip: "Lisbon & São Paulo", items: ["Passport", "3 shirts", "Rain jacket ☔"] });
    await run("trips.packing.tick.v1", { trip: "Lisbon & São Paulo", item: "Passport" });
    await run("trips.todo.add.v1", { trip: "Lisbon & São Paulo", text: "Buy a city card", day: iso(2) });
    await run("trips.plan.add.v1", { trip: "Lisbon & São Paulo", text: "Museu [Azulejo]", day: iso(7), time: "10:00" });
    await run("trips.add.v1", { name: "Much later", from: iso(90), to: iso(95) });
  },
  belongings: async () => {
    await run("belongings.currency.set.v1", { currency: "EUR" });
    await run("belongings.add.v1", { name: "Headphones", bought: iso(-10), returnDays: 14, price: 199 });
    await run("belongings.add.v1", { name: 'TV 55" [black], new', bought: iso(-715), warrantyMonths: 24, place: "Living room", serial: "0012345", price: 799.5 });
    await run("belongings.add.v1", { name: "Drill", place: "Garage" }); await run("belongings.lend.v1", { name: "Drill", to: "José", since: iso(-20), back: iso(-3) });
  },
  keepintouch: async () => {
    await run("keepintouch.person.add.v1", { name: "Zoë Müller", birthday: iso(3).slice(5), every: "month", lastTalked: iso(-12) });
    await run("keepintouch.person.add.v1", { name: "Uncle Tom", every: "month", lastTalked: iso(-55), birthday: iso(0) .slice(5) });
    await run("keepintouch.person.add.v1", { name: "José [work]", every: "2weeks", lastTalked: iso(-16), dates: [{ title: "Wedding anniversary", date: iso(25), yearly: true }] });
    await run("keepintouch.person.add.v1", { name: "New neighbour", every: "month" });
  },
  sharedcosts: async () => {
    await run("sharedcosts.group.add.v1", { name: "Flat 🏠", people: ["Zoë", "Omar"], currency: "EUR" });
    await run("sharedcosts.cost.add.v1", { group: "Flat 🏠", what: "Internet", amount: "45" });
    await run("sharedcosts.group.add.v1", { name: "Weekend in Goa", people: ["Priya"], currency: "INR" });
    await run("sharedcosts.cost.add.v1", { group: "Weekend in Goa", what: "Dinner", amount: "2400", paidBy: "Priya" });
    await run("sharedcosts.group.add.v1", { name: "All even", people: ["Mia"], currency: "EUR" });
  },
  flashcards: async () => { await run("flashcards.cards.add.v1", { deck: "Capitals", cards: [{ front: "Portugal", back: "Lisbon" }, { front: "Kenya", back: "Nairobi" }] }); },
  browser: async () => {
    const tab = (id, title, url, more = {}) => ({ id, title, url, pinned: false, private: false, agent: false, lastActive: now, ...more });
    await keep("dev.mini.browser", "browser.tabs", { tabs: [tab("a", "Trains [timetable] (new)", "https://rail.example.com/vienna_(centre)"), tab("bb", "How to repot an orchid 🌸", "https://garden.example.org/orchid", { pinned: true }), tab("c", "", "https://no-title.example.com/")], activeId: "a", groups: [] });
    await keep("dev.mini.browser", "browser.history", [[-30, "Too old"], [-6, "Six days ago"], [-1, "Yesterday [news]"], [0, "Today’s page"], [0, "Today’s page"]].map(([d, title], i) => ({ url: `https://site${i === 4 ? 3 : i}.example.com/page`, title, visitedAt: d === 0 ? now - (5 - i) * 60_000 : now + d * DAY, by: "you" })));
    await run("browser.bookmark.add.v1", { url: "https://a.example.com/x_(y)", title: "Soup [five ways]", folder: "Food & café" });
    await run("browser.bookmark.add.v1", { url: "https://b.example.com/", title: "No folder" });
    await run("browser.bookmark.add.v1", { url: "https://c.example.com/", title: "" });
  },
  articles: async () => {
    await call("PUT", "/apps/dev.mini.articles/settings", { recipesReadSaved: true });
    for (const [n, title] of ["How a small town got its “trains” back", "Soup [five ways]", "Already finished"].entries()) {
      const url = `https://news.example.com/${n}`, r = await run("articles.saved.put.v1", { url, title, site: "Slow News", blocks: [{ t: "p", spans: [{ text: "The [first] train came at dawn, and the whole town was there to see it." }] }] });
      if (n === 2) await run("articles.saved.progress.v1", { id: r.page.id, progress: 1, finished: true });
      if (n === 0) await run("articles.highlight.add.v1", { url, title, site: "Slow News", highlight: { text: "The [first] train came at dawn", color: "yellow", place: 0, before: "", after: "", note: "Tell José" } });
    }
  },
};

/** What a person would answer, one or more runs for each recipe that asks. */
const answers = () => ({
  "note-to-flashcards": [{ note: ids.spanish }, { note: ids.empty }],
  "daily-standup": [{ day: "today", focus: "" }, { day: "yesterday", focus: 'Send "it"' }],
  "tidy-folder": [{ folder: "Loose", by: "Kind" }, { folder: "Loose", by: "Month" }, { folder: "Loose", by: "Kind and month" }],
  "big-old-files": [{ size: "10 MB" }],
  "backup-notes": [{}, { changed: "Last 7 days" }],
  "daily-log": [{ text: 'Met Zoë, "finally" [ok]' }],
  "save-note-as-file": [{ note: ids.marks }],
  "checklist-again": [{ note: ids.checklist }],
  "carry-open-todos": [{ note: ids.checklist }, { note: ids.empty }],
  "copy-folder-today": [{ folder: "Loose" }], "copy-file-today": [{ file: "docs/plan [v2].md" }, { file: "Loose/README" }],
  "files-to-folder": [{ files: "docs/plan.md\ndocs/plan [v2].md", name: "Copies" }],
  "files-list-note": [{ files: "docs/plan.md\ndocs/plan [v2].md" }],
  "bookmarks-to-note": [{ pages: "https://a.example.com/x_(y)\nhttps://c.example.com/" }],
  "folder-list": [{ folder: "Loose" }, { folder: "docs" }],
  "focus-and-log": [{ what: MARKS, minutes: "25" }],
  "what-i-committed": [{}, { author: "Zoë" }],
  "task-note": [{ task: ids.task }, { task: ids.bare }], "task-focus": [{ task: ids.task }], "task-next-week": [{ task: ids.task }, { task: ids.late }],
// As the list to choose from has them: an Only me event with its mark, one time of a repeating event with its day.
  "meeting-ready": [{ event: `me:e1@${iso(0)}` }, { event: "me:e2" }, { event: "me:e6" }], "meeting-follow-up": [{ event: `me:e1@${iso(0)}` }, { event: "me:e2" }], "meeting-reminder": [{ event: "me:e7" }],
  "birthday-present": [{ name: "Zoë [work]", date: "28 December" }, { name: "José" }],
  "after-my-trip": [{ title: "Lisbon & São Paulo" }], "new-bill-note": [{ title: "Water, “north” [flat] 💧" }],
  "handed-todo": [{ title: MARKS, from: "Zoë Müller", link: "" }, { title: "Water bill 💧", from: "José", link: "https://example.com/t/1" }],
});

// ---------------------------------------------------------------- what every app holds

/** Read once for each time a note changed: its row in the list says when. */
const seen = new Map();
const notesNow = async () => {
  const { notes } = await run("notes.list.v1", { limit: 1000 });
  return new Map(await Promise.all(notes.map(async (n) => {
    const row = JSON.stringify(n);
    if (seen.get(n.id)?.row !== row) seen.set(n.id, { row, note: (await run("notes.get.v1", { id: n.id })).note });
    const { note } = seen.get(n.id);
    return [n.id, { title: n.title, text: note.text, pinned: note.pinned }];
  })));
};
const filesNow = (dir = host.workspace, under = "") => readdirSync(dir, { withFileTypes: true }).filter((e) => e.name !== ".git" && e.name !== ".mini-trash").flatMap((e) => {
  const path = `${under}${e.name}`;
  return e.isDirectory() ? [`${path}/`, ...filesNow(join(dir, e.name), `${path}/`)] : [`${path} ${statSync(join(dir, e.name)).size} ${createHash("sha1").update(readFileSync(join(dir, e.name))).digest("hex").slice(0, 8)}`];
}).sort();
const LISTS = [["teamboard.tasks.list.v1", { limit: 200 }], ["habits.list.v1"], ["chores.list.v1", { filter: "all" }], ["bills.list.v1"], ["cookbook.shopping.list.v1"], ["cookbook.week.get.v1"], ["flashcards.cards.search.v1", { limit: 200 }], ["flashcards.decks.list.v1"], ["spending.export.v1"], ["sharedcosts.owed.v1"], ["belongings.list.v1"], ["keepintouch.people.search.v1"], ["trips.list.v1"], ["articles.saved.list.v1"], ["browser.bookmarks.list.v1"], ["platform.reminder.list.v1"], ["focus.session.status.v1"]];
/** Without what only says when it was looked at. */
const still = (v) => JSON.stringify(v, (k, x) => (/^(now|updatedAt|asOf|session|progress|remainingSeconds)$/.test(k) ? undefined : x));
const everything = async (skip = []) => {
  const lists = await Promise.all(LISTS.filter(([a]) => !skip.some((s) => a.startsWith(s))).map(async ([a, input]) => [a, still(await run(a, input))]));
  return { notes: await notesNow(), files: filesNow(), lists: Object.fromEntries(lists) };
};
function differences(a, b) {
  const out = [];
  for (const [id, n] of b.notes) if (!a.notes.has(id)) out.push(`a note more: ${n.title}`); else if (still(a.notes.get(id)) !== still(n)) out.push(`the note “${n.title}” is not as it was:\n${a.notes.get(id).text}\n---- now\n${n.text}`);
  for (const [id, n] of a.notes) if (!b.notes.has(id)) out.push(`a note less: ${n.title}`);
  for (const f of b.files) if (!a.files.includes(f)) out.push(`a file more: ${f}`);
  for (const f of a.files) if (!b.files.includes(f)) out.push(`a file less: ${f}`);
  for (const [k, v] of Object.entries(b.lists)) if (a.lists[k] !== v) {
    const was = a.lists[k] ?? ""; let i = 0; while (i < was.length && was[i] === v[i]) i++;
    out.push(`${k}: …${was.slice(Math.max(0, i - 40), i + 200)}\n   now …${v.slice(Math.max(0, i - 40), i + 400)}`);
  }
  return out;
}

// ---------------------------------------------------------------- reading it as a person

/** What nobody should read in a note, a message or an answer. */
const ODD = [
  [/\bundefined\b|\bNaN\b|\[object |\bnull\b|\{\{|\}\}/, "a word of the machine"],
  [/\d{4}-\d{2}-\d{2}T\d{2}|\b\d{12,}\b/, "a raw time"],
  [/\b\d{4}-\d{2}-\d{2}\b/, "a date as a computer writes it"],
  [/\b(?:n|note|t|task|ev|evt|inv|req|run|b|p|c|chr|bill)_[a-z0-9]{6,}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-/, "an id"],
  [/\bdev\.mini\.|\b[a-z]+(?:\.[a-z]+)+\.v\d\b/, "an action or app id"],
  [/\n[ \t]*\n[ \t]*\n/, "two empty lines"],
  [/\b1 (?:things|files|notes|tasks|days|minutes|hours|pages|steps|cards|bills|chores|times|lines|folders|meetings|people)\b/, "a wrong plural"],
  [/\(\s*\)|^(?!Hello ).*,\s*$|:\s*\n(?=\n|$)(?!\n+[-#>\w[])|\s,|\bin \)/m, "something left out"],
  [/^#{1,6}\s*$/m, "a heading without words"],
];
function oddities(text, allow = []) { return ODD.filter(([re, what]) => re.test(text) && !allow.includes(what)).map(([re, what]) => `${what}: “${text.match(re)[0].trim()}”`); }

/** Without the names of files and folders in it, which hold the date the way they sort by. */
const unquoted = (text) => text.replace(/“[^”]*”/g, "“”");

// ---------------------------------------------------------------- the run

/** The short messages Mini showed the person during a run. */
const told = [];
const events = new WebSocket(`${host.url.replace("http", "ws")}/api/v1/events?token=${host.shellToken}`);
events.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === "toast") told.push(m.text); };
await new Promise((ok, no) => { events.onopen = ok; events.onerror = no; });

const tz = -new Date().getTimezoneOffset();
/** Mini's own questions during a run (your browsing history), answered as the person would: yes, this once. */
const asked = [];
const answering = setInterval(async () => {
  const waiting = await call("GET", "/requests?status=pending").catch(() => []);
  for (const q of waiting) { asked.push(q); await call("POST", `/requests/${q.id}/decide`, { decision: "allow_once" }).catch(() => {}); }
}, 400);
const runRecipe = (r, inputs = {}) => run("recipes.run.v1", { id: r.id, inputs, tzOffsetMinutes: tz, confirmed: r.steps.flatMap((s, i) => (s.ask ? [i] : [])) });
const wrote = (a, b) => [...b.notes].flatMap(([id, n]) => (!a.notes.has(id) ? [{ title: n.title, text: n.text }] : a.notes.get(id).text !== n.text ? [{ title: n.title, text: n.text, changed: true }] : []));
const counts = { ran: 0, wrote: 0, undone: 0 };

try {
  for (const a of APPS) await host.install(a);
  if (PART !== "empty") for (const [name, fill] of Object.entries(SEED)) await fill().catch((e) => check(false, `fill ${name}`, e.message));
  const recipes = (await run("recipes.list.v1")).recipes.filter((r) => r.builtin && (!ONLY || ONLY.includes(r.id)));
  const able = recipes.filter((r) => !LEFT_OUT[r.id]).filter((_, i) => i % SHARES === SHARE - 1);
  console.log(`${PART} in ${ZONE}, ${new Date().toString().slice(0, 21)}: ${able.length} of ${recipes.length} recipes, ready after ${Math.round((Date.now() - began) / 1000)} s`);
  const mine = answers();
  if (PART === "data") {
    let before = await everything();
    for (const r of able) for (const inputs of mine[r.id] ?? [{}]) {
      told.length = 0;
      let out; try { out = await runRecipe(r, inputs); } catch (e) { check(false, `${r.title} runs`, e.message); continue; }
      const after = await everything();
      const notes = wrote(before, after), did = differences({ ...before, notes: after.notes }, after);
      say.push(`\n================ ${r.title} (${r.id}) ${JSON.stringify(inputs)}\nANSWER ${out.status}: ${out.summary}\n${told.map((t) => `TOLD ${t}\n`).join("")}${notes.map((n) => `---- ${n.changed ? "changed" : "new"} note “${n.title}”\n${n.text}\n----`).join("\n")}${did.length ? `\nOTHER\n${did.join("\n")}` : ""}`);
      counts.ran++; if (notes.length || did.length) counts.wrote++;
      check(out.status === "ok", `${r.title}: it works`, `${out.status} ${out.summary} ${JSON.stringify(out.steps.filter((s) => s.status !== "ok").map((s) => [s.label, s.error ?? s.note ?? s.reason]))}`);
      for (const n of notes) for (const odd of oddities(n.text, TO_FILL_IN(r.id))) check(false, `${r.title}, in “${n.title}”: ${odd}`);
      for (const [day] of notes.flatMap((n) => [...`${n.title} ${/Looked on .*/.exec(n.text)?.[0] ?? ""}`.matchAll(/\d{1,2} [A-Z][a-z]+ \d{4}/g)])) check([spelled(0), ...(r.id === "plan-tomorrow" ? [spelled(1)] : [])].includes(day), `${r.title}: the wrong day, ${day}`);
      for (const odd of [out.summary, ...told].flatMap((t) => oddities(unquoted(t)))) check(false, `${r.title}, its answer: ${odd}`);
      for (const f of did.filter((d) => /^a file more: .*\b(?=[a-z]*\d)[a-z0-9]{12,}\.\w+ /.test(d))) check(false, `${r.title}: a file with an id in its name`, f);
      const back = await run("recipes.run.undo.v1", { runId: out.id, recipeId: r.id, confirmed: out.steps.map((_, i) => i) }).catch((e) => ({ text: e.message }));
      if (process.env.TIMES) console.log(`${Math.round((Date.now() - began) / 100) / 10} ${r.id}`);
      say.push(`UNDO ${back.text}`);
      const again = await everything(), left = differences(before, again);
      before = again;
      check(!left.length, `${r.title}: undone, everything is as it was`, `${back.text}\n${left.join("\n")}`);
      if (!left.length) counts.undone++;
    }
  }
  if (PART === "empty") {
    mkdirSync(join(host.workspace, "Empty"));
    for (const r of able) {
      if (r.inputs.some((i) => i.required && ["note", "task", "event", "path", "url"].includes(i.type))) { say.push(`\n================ ${r.title} (${r.id}): there is nothing to pick yet`); continue; }
      const inputs = Object.fromEntries(r.inputs.filter((i) => i.required && !i.default).map((i) => [i.name, i.type === "folder" ? "Empty" : "Something"]));
      const before = await everything();
      let out; try { out = await runRecipe(r, inputs); } catch (e) { check(false, `${r.title} runs`, e.message); continue; }
      const after = await everything(), notes = wrote(before, after);
      counts.ran++; if (notes.length) counts.wrote++;
      say.push(`\n================ ${r.title} (${r.id})\nANSWER ${out.status}: ${out.summary}\n${notes.map((n) => `---- “${n.title}”\n${n.text}\n----`).join("\n")}`);
      check(out.status === "ok" || NOT_YET[r.id]?.test(out.summary), `${r.title}: a day with nothing in it is no failure`, out.summary);
      check(!notes.length || KEEPS[r.id], `${r.title}: no note with nothing in it`, notes[0]?.text);
      check(notes.length || out.status !== "ok" || !r.steps.some((x) => x.when) || /^Nothing to do: /.test(out.summary), `${r.title}: says that there was nothing`, out.summary);
      for (const odd of [...oddities(unquoted(out.summary)), ...notes.flatMap((n) => oddities(n.text, TO_FILL_IN(r.id)))]) check(false, `${r.title}: ${odd}`);
      await run("recipes.run.undo.v1", { runId: out.id, recipeId: r.id, confirmed: out.steps.map((_, i) => i) }).catch(() => {});
    }
  }
  if (PART === "missing") {
    const byApp = Map.groupBy(able.flatMap((r) => r.apps.filter((a) => a !== "dev.mini.platform" && a !== "dev.mini.recipes").map((app) => ({ app, r }))), (x) => x.app);
    for (const [app, list] of byApp) {
      const name = (await call("GET", `/apps/${app}`)).manifest?.name ?? app;
      const before = await notesNow();
      await call("POST", `/apps/${app}/disable`);
      for (const { r } of list) {
        let said; try { const out = await runRecipe(r, (mine[r.id] ?? [{}])[0]); said = `${out.status}: ${out.summary}`; } catch (e) { said = `error: ${e.message}`; }
        counts.ran++;
        await run("focus.session.cancel.v1").catch(() => {}); // the next one starts a timer of its own
        say.push(`${name} missing, ${r.title}: ${said}`);
        check(said.toLowerCase().includes(name.toLowerCase()), `${r.title} without ${name} says so`, said);
        for (const odd of oddities(said)) check(false, `${r.title} without ${name}: ${odd}`, said);
      }
      await call("POST", `/apps/${app}/enable`);
      for (const [id] of await notesNow()) if (!before.has(id)) await run("notes.delete.v1", { id });
    }
  }
  console.log(`${PART} in ${ZONE}: ${counts.ran} runs, ${counts.wrote} changed something, ${counts.undone} undone cleanly, ${failures} faults, ${Math.round((Date.now() - began) / 1000)} s`);
  if (process.env.TIMES) console.log([...took].sort((a, b) => b[1] - a[1]).slice(0, 12));
  if (!ONLY) console.log(`Left out: ${Object.entries(LEFT_OUT).map(([id, why]) => `${id} (${why})`).join(", ")}`);
} catch (e) { failures++; console.log(e.stack);  } finally {
  clearInterval(answering);
  events.close();
  if (process.env.OUT) { mkdirSync(process.env.OUT, { recursive: true }); writeFileSync(join(process.env.OUT, `${PART}-${ZONE.replace(/\W+/g, "-")}${SHARES > 1 ? `-${SHARE}` : ""}.txt`), say.join("\n")); }
  await host.close();
}
process.exit(failures ? 1 : 0);
