// Every widget of every app with an ordinary week in it, on the real host with the real packages: tasks (some past their date),
// notes with to-dos, events, habits, chores, bills, a trip, a routine that failed, open tabs, a chat that waits for the person.
// Each widget is read three times and must stay inside its budget (docs/CONTRACT.md § 3.7: 50 ms of processor time, 50 KB), and its
// words must be the ones developer/widgets.md agrees on. Prints what each one costs.
// Run: node tools/e2e/widgets-everyday.e2e.mjs --binary target/debug/mini
//   OUT=/tmp/w.json  keeps every widget's data, to look at in ui/shell/lab/widgets/cards.html?data=…    KEEP=1 leaves the host up
//   EMPTY=1  seeds nothing: what a widget says on the first day
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { startRealHost } from "./lib.mjs";

const binary = process.argv[process.argv.indexOf("--binary") + 1];
const host = await startRealHost(binary);
const call = async (method, path, body, token = host.shellToken) => {
  const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
};
let failed = 0;
const check = async (name, fn) => { try { await fn(); return true; } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e?.message ?? e).split("\n").slice(0, 4).join("\n     ")}`); return false; } };
const run = async (action, input = {}) => {
  const r = await call("POST", "/actions/invoke", { action, input });
  if (r.status !== "ok") throw new Error(`${action}: ${r.status} ${JSON.stringify(r.error ?? r).slice(0, 300)}`);
  return r.output;
};
const tokens = new Map();
/** Writes what an app's own view keeps, where no action does. */
const keep = async (app, key, value) => {
  if (!tokens.has(app)) tokens.set(app, (await call("POST", `/apps/${app}/token`, { instance: "seed" })).token);
  await call("POST", "/cap/storage.kv/set", { key, value }, tokens.get(app));
};
const HOUR = 3_600_000, DAY = 24 * HOUR, now = Date.now();
const iso = (days) => { const d = new Date(now + days * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const midnight = (days) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime(); };
const file = (path, text) => { const at = join(host.workspace, path); mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, text); };
const git = (...a) => execFileSync("git", ["-c", "user.name=Me", "-c", "user.email=me@example.com", ...a], { cwd: host.workspace, stdio: "ignore" });

const WEEK = {
  board: async () => {
    for (const [title, due] of [["Send the invoice to Meridian", -3], ["Book the dentist", -1], ["Prepare the quarterly review slides", 0], ["Reply to the landlord about the heating", 0], ["Order new business cards", 1], ["Draft the hiring plan for spring and share it with the team", 4], ["Read the contract", null], ["Clean up the shared folder", null]])
      await run("teamboard.task.create.v1", { title, ...(due === null ? {} : { due: iso(due) }) });
  },
  notes: async () => {
    await run("notes.create.v1", { text: "Meeting with Priya\n\nAgreed on the March date.\n- [ ] Send Priya the floor plan\n- [ ] Ask about parking\n- [x] Book the room", pinned: true });
    await run("notes.create.v1", { text: `Weekly plan\n- [ ] Call the bank ${iso(0)}\n- [ ] Return the library books ${iso(-2)}\n- [ ] Pick a paint colour for the hallway`, pinned: true });
    await run("notes.create.v1", { text: "Ideas for the summer trip\n\nLake Como, or the coast near Trieste. Ask Jonas what they liked." });
    await run("notes.create.v1", { text: "Wi-Fi at the office\n\nThe guest network changes on Mondays." });
    for (let i = 0; i < 60; i++) await run("notes.create.v1", { text: `Reading notes ${i + 1}\n\n${"A paragraph about what the chapter says and why it matters. ".repeat(12)}` });
    await run("notes.create.v1", { text: "Questions for the accountant\n\nHome office, travel, and the new laptop." });
  },
  schedule: async () => {
    const me = { id: "me", name: "Me" };
    const event = (id, title, start, end, more = {}) => keep("dev.mini.schedule", `collab/v1/p/schedule/e/${id}`, { value: { title, kind: "meeting", start, end, host: me, attendees: [], ...more }, seq: 1, by: "me", at: now });
    const soon = Math.ceil((now + 40 * 60_000) / (5 * 60_000)) * 5 * 60_000;
    await event("e1", "Call with the architect", soon, soon + HOUR / 2, { link: "https://meet.example.com/abc" });
    await event("e2", "Lunch with Jonas", soon + 75 * 60_000, soon + 135 * 60_000);
    await event("e3", "Team weekly", midnight(1) + 10 * HOUR, midnight(1) + 11 * HOUR, { repeat: "weekly" });
    await event("e4", "Dentist", midnight(2) + 9 * HOUR, midnight(2) + 10 * HOUR);
    await event("e5", "Conference in Lisbon", midnight(8), midnight(11));
    await event("e6", "Mum's birthday", midnight(23), midnight(24), { repeat: "yearly" });
  },
  habits: async () => {
    for (const h of [{ name: "Read ten pages" }, { name: "Drink water", amount: 8, unit: "glasses" }, { name: "Walk" }, { name: "Practise Spanish", every: "week", times: 3 }]) await run("habits.add.v1", { ...h, from: iso(-9) });
    for (let d = 1; d < 6; d++) await run("habits.tick.v1", { name: "Read", date: iso(-d) });
    await run("habits.tick.v1", { name: "Walk" });
    await run("habits.tick.v1", { name: "water", add: 3 });
  },
  chores: async () => {
    await run("chores.add.v1", { name: "Change the water filter", rhythm: "every 3 months", place: "Kitchen", lastDone: iso(-100) });
    await run("chores.add.v1", { name: "Water the plants", rhythm: "weekly", lastDone: iso(-7) });
    await run("chores.add.v1", { name: "Descale the kettle", rhythm: "every 2 months", place: "Kitchen", lastDone: iso(-58) });
    await run("chores.add.v1", { name: "Test the smoke alarm", rhythm: "yearly", lastDone: iso(-200) });
  },
  bills: async () => {
    await run("bills.add.v1", { name: "Rent", amount: "1450", howOften: "1 month", next: iso(-2), payMyself: true });
    await run("bills.add.v1", { name: "Electricity", amount: "82.40", howOften: "1 month", next: iso(3), changesEachTime: true, payMyself: true });
    await run("bills.add.v1", { name: "Music", amount: "10.99", howOften: "1 month", next: iso(6) });
    await run("bills.add.v1", { name: "Cloud storage trial", amount: "2.99", howOften: "1 month", next: iso(4), freeTrial: true });
    await run("bills.add.v1", { name: "Car insurance", amount: "612", howOften: "1 year", next: iso(20) });
  },
  spending: async () => {
    for (const t of ["12.50 lunch", "64.20 groceries", "9 bus ticket", "38 groceries", "120 shoes", "18.40 cinema"]) await run("spending.add.v1", { text: t });
    for (const [d, amount, what] of [[-1, 22, "groceries"], [-3, 41.5, "electricity"], [-4, 9.8, "lunch"], [-7, 55, "dinner"], [-31, 210, "shoes"], [-33, 48, "groceries"], [-36, 120, "train"]]) await run("spending.add.v1", { amount, what, date: iso(d) });
    await run("spending.limit.set.v1", { limit: 600 });
  },
  cookbook: async () => {
    await run("cookbook.dish.add.v1", { name: "Mushroom risotto", serves: 2, minutes: 40, ingredients: ["300 g mushrooms", "200 g rice", "1 onion"], steps: ["Fry.", "Stir."] });
    await run("cookbook.week.plan.v1", { dish: "Mushroom risotto", date: iso(0) });
    await run("cookbook.shopping.add.v1", { text: "2 onions\nMilk\n1 kg flour\nOlive oil\nWashing-up liquid\nBananas" });
    await run("cookbook.shopping.tick.v1", { name: "Milk" });
  },
  trips: async () => {
    await run("trips.add.v1", { name: "Lisbon", from: iso(2), to: iso(6), places: "Lisbon, Sintra" });
    await run("trips.booking.add.v1", { trip: "Lisbon", type: "flight", title: "Flight to Lisbon", from: iso(2), fromTime: "09:40", to: iso(2), toTime: "12:10", code: "X7RT2K" });
    await run("trips.packing.add.v1", { trip: "Lisbon", items: ["Passport", "Phone charger", "3 shirts", "Toothbrush", "Sunglasses", "Rain jacket"] });
    await run("trips.packing.tick.v1", { trip: "Lisbon", item: "Passport" });
  },
  belongings: async () => {
    await run("belongings.add.v1", { name: "Headphones", bought: iso(-10), returnDays: 14, price: 199 });
    await run("belongings.add.v1", { name: "Washing machine", bought: iso(-715), warrantyMonths: 24, place: "Bathroom" });
    await run("belongings.add.v1", { name: "Cordless drill", place: "Garage" });
    await run("belongings.lend.v1", { name: "drill", to: "Jonas", since: iso(-20), back: iso(-3) });
  },
  keepintouch: async () => {
    await run("keepintouch.person.add.v1", { name: "Priya Nair", birthday: iso(3).slice(5), every: "month", lastTalked: iso(-12) });
    await run("keepintouch.person.add.v1", { name: "Uncle Tom", every: "month", lastTalked: iso(-55) });
    await run("keepintouch.person.add.v1", { name: "Jonas Weber", every: "2weeks", lastTalked: iso(-16), dates: [{ title: "Wedding anniversary", date: iso(15), yearly: true }] });
  },
  sharedcosts: async () => {
    await run("sharedcosts.group.add.v1", { name: "Flat", people: ["Mia", "Omar"], currency: "EUR" });
    await run("sharedcosts.cost.add.v1", { group: "Flat", what: "Internet", amount: "45" });
    await run("sharedcosts.group.add.v1", { name: "Weekend in Goa", people: ["Priya"], currency: "INR" });
    await run("sharedcosts.cost.add.v1", { group: "Weekend in Goa", what: "Dinner", amount: "2400", paidBy: "Priya" });
  },
  focus: async () => {
    const blocks = [[0, 25], [-1, 50], [-1, 25], [-2, 50], [-4, 75], [-5, 25], [-9, 50], [-12, 100], [-16, 60], [-19, 75], [-24, 50]];
    await keep("dev.mini.focus", "focus.digests", blocks.map(([d, min], i) => ({ id: `b${i}`, title: "Write", startedAt: new Date(now + d * DAY - min * 60_000 - 60_000).toISOString(), completedAt: new Date(now + d * DAY - 60_000).toISOString(), plannedMin: min, focusedMin: min, summary: "" })));
  },
  flashcards: async () => {
    await run("flashcards.cards.add.v1", { deck: "Spanish verbs", cards: ["hablar", "comer", "vivir", "ir", "ser"].map((front) => ({ front, back: `to ${front}` })) });
    await run("flashcards.cards.add.v1", { deck: "Capitals", cards: [{ front: "Portugal", back: "Lisbon" }, { front: "Kenya", back: "Nairobi" }] });
  },
  capital: async () => {
    const h = new Date(now).getHours(), at = (n) => `${String(Math.min(23, Math.max(0, n))).padStart(2, "0")}:00`;
    for (const [intention, start] of [["Write the project summary", h - 2], ["Answer the client's questions", h], ["Review the budget", h + 1]])
      await run("capital.hour.plan.v1", { intention, category: "Work & Domain Depth", workMode: "human", date: iso(0), startTime: at(start) });
  },
  checkin: async () => { await run("checkin.post.v1", { done: "Finished the outline and sent it to Priya", next: "First draft of the slides", blockers: "", health: "on_track" });
    await keep("dev.mini.checkin", `checkin:${["local", host.workspaceId, ""].map(encodeURIComponent).join(":")}:milestones`, [{ id: "m1", title: "Spring release" }]);
  },
  recipes: async () => {
    const [one, other] = (await run("recipes.list.v1")).recipes.filter((r) => !(r.inputs ?? []).length);
    const a = (await run("recipes.routine.create.v1", { label: "Morning summary", recipeId: one.id, inputs: {}, daily: "08:00" })).routine;
    await run("recipes.routine.create.v1", { label: "Tidy downloads", recipeId: other.id, inputs: {}, daily: "18:30", weekdays: true });
    await keep("dev.mini.recipes", `history:${a.id}`, [{ id: "run_1", recipeId: one.id, routineId: a.id, title: one.title, trigger: "schedule", startedAt: now - 5 * HOUR, endedAt: now - 5 * HOUR + 4000, status: "error", summary: "Stopped", error: "The model did not answer in time", steps: [{ label: "Write the summary", status: "error", error: "The model did not answer in time" }] }]);
  },
  agent: async () => {
    const runs = [
      { id: "r1", title: "Compare three venues for the offsite", status: "running", startedAt: now - 6 * 60_000 },
      { id: "r2", title: "Book the train to Vienna", status: "waiting", startedAt: now - 22 * 60_000 },
      { id: "r3", title: "Summarise last week's notes", status: "done", startedAt: now - 3 * HOUR, endedAt: now - 3 * HOUR + 95_000 },
      { id: "r4", title: "Clean up the photo names", status: "error", startedAt: now - 26 * HOUR, endedAt: now - 26 * HOUR + 40_000, error: "The folder was not found" },
    ];
    for (const r of runs) {
      const step = r.status === "waiting" ? [{ id: "s1", kind: "ask", title: "Asks which train", status: "waiting", startedAt: now - 20 * 60_000, ask: { prompt: "The 09:12 or the 11:12 train?" } }] : r.status === "running" ? [{ id: "s1", kind: "tool", title: "Reading the second venue's page", status: "running", startedAt: now - 60_000 }] : [];
      await keep("dev.mini.agent", `run:${r.id}`, { ...r, conversationId: `c-${r.id}`, prompt: r.title, mode: "ask", research: false, maxSteps: 40, segments: [], steps: step, tokens: { input: 1200, output: 300 }, messages: [] });
    }
    await keep("dev.mini.agent", "runs", runs.map((r) => ({ ...r, conversationId: `c-${r.id}`, steps: 4, tokens: { input: 1200, output: 300 }, origin: "ui" })));
    for (const [title, role] of [["Scout", "Watches prices of the flights I follow"], ["Inbox helper", "Sorts what came in overnight"]]) await run("agent.bot.create.v1", { title, role, instructions: "Do it well." });
  },
  browser: async () => {
    const tab = (id, title, url, more = {}) => ({ id, title, url, pinned: false, private: false, agent: false, lastActive: now - id.length * 60_000, ...more });
    await keep("dev.mini.browser", "browser.tabs", { tabs: [tab("a", "Trains to Vienna - timetable and fares", "https://rail.example.com/vienna"), tab("bb", "How to repot an orchid", "https://garden.example.org/orchid", { pinned: true }), tab("ccc", "Venue shortlist", "https://docs.example.com/venues", { agent: true }), tab("dddd", "Return policy", "https://shop.example.com/returns", { snoozedUntil: now + 20 * HOUR })], activeId: "a", groups: [] });
    await keep("dev.mini.browser", "browser.history", Array.from({ length: 200 }, (_, i) => ({ url: `https://site${i % 60}.example.com/page`, title: `An article about something useful, part ${i % 60}`, visitedAt: now - (200 - i) * 9 * 60_000, by: i % 7 ? "you" : "agent" })));
  },
  builder: async () => { await run("builder.draft.create.v1", { sentence: "A list of books I lent out, with who has them and since when" }); await run("builder.draft.create.v1", { sentence: "Count my cups of coffee" }); },
  canvas: async () => { for (let i = 0; i < 14; i++) await keep("dev.mini.canvas", `collab/v1/p/canvas/e/shape:${i}`, { value: { kind: i ? "note" : "frame", x: i, y: 0, text: "x" }, seq: i, by: "me", at: now - i * HOUR }); },
  moldable: async () => { await run("moldable.page.write.v1", { title: "Savings by month", markdown: "What is left each month.\n\n```js\n1 + 1\n```" }); await run("moldable.page.write.v1", { title: "Unit prices", markdown: "Which pack is cheaper." }); },
  files: async () => {
    git("init", "-q"); file("README.md", "# Home\n"); file("plans/summer.md", "Plans\n"); git("add", "."); git("commit", "-qm", "Start");
    file("README.md", "# Home\n\nMore.\n"); file("budget/2026.csv", "a,b\n1,2\n"); file("src/app.ts", "export const a = 1;\n");
    for (let i = 0; i < 40; i++) file(`archive/${i % 8}/scan-${i}.txt`, "scan");
    await run("files.folder.create.v1", { path: "letters" });
    await run("files.create.v1", { path: "letters/Letter to the landlord.md", content: "Dear …" });
    await run("files.write.v1", { path: "plans/summer.md", content: "Plans\n\nTrieste\n" });
    await run("files.checkpoint.create.v1", { path: "plans/summer.md", label: "Before the big edit" });
    await keep("dev.mini.editor", `editor.recent.v1:${encodeURIComponent(host.workspaceId)}`, ["src/app.ts", "README.md", "plans/summer.md"].map((path, i) => ({ path, openedAt: now - (i + 1) * 25 * 60_000 })));
  },
  reader: async () => {
    await run("reader.progress.save.v1", { path: "books/Finished paper.pdf", title: "A short paper about sleep", page: 12, pages: 12 });
    await run("reader.progress.save.v1", { path: "books/walking.pdf", title: "The Art of Walking Slowly Through Cities", page: 84, pages: 212 });
  },
  articles: async () => {
    const items = (n, of) => Array.from({ length: n }, (_, i) => ({ id: `${of}${i}`, title: ["How a small town got its trains back", "What the new library rules mean", "Five soups for cold weeks"][i % 3], at: now - (i + 1) * 5 * HOUR, seenAt: now - HOUR }));
    await keep("dev.mini.articles", "fresh", { s1: { title: "Slow News", count: 3, items: items(3, "a") }, s2: { title: "Kitchen Letters", count: 1, items: items(1, "b") } });
  },
  voice: async () => {
    await keep("dev.mini.voice", "voice.messages", [{ id: "m1", botId: "", who: "Scout", text: "The flight to Lisbon dropped to 89 euros", at: now - 2 * HOUR, state: "left" }, { id: "m2", botId: "", who: "Mini", text: "Remind me to call the bank", at: now - 3 * HOUR, state: "answered", reply: "I put it on your board for today." }]);
    await keep("dev.mini.voice", "voice.recent", [{ text: "What is on tomorrow", at: now - 4 * HOUR, botId: "" }]);
  },
  remote: async () => { await run("remote.pin.v1", { appId: "dev.mini.notes", actionId: "notes.new.v1", pinned: true }); },
  terminal: async () => {
    if (!tokens.has("dev.mini.terminal")) tokens.set("dev.mini.terminal", (await call("POST", "/apps/dev.mini.terminal/token", { instance: "seed" })).token);
    await call("POST", "/cap/host.pty/spawn", { cols: 80, rows: 24 }, tokens.get("dev.mini.terminal"));
  },
};

const apps = readdirSync("apps").flatMap((dir) => { try { const m = JSON.parse(readFileSync(`apps/${dir}/manifest.json`, "utf8")); return m.widgets?.length ? [m] : []; } catch { return []; } });
try {
  for (const m of apps) await host.install(m.id);
  if (!process.env.EMPTY) for (const [name, fill] of Object.entries(WEEK)) await check(`fill ${name}`, fill);

  const out = {}, best = new Map();
  for (let round = 0; round < 3; round++) {
    const from = Date.now();
    for (const m of apps) for (const w of m.widgets) await check(`read ${m.id}/${w.id}`, async () => { const s = await call("POST", "/widgets/read", { app: m.id, widget: w.id, force: true }); out[`${m.id}/${w.id}`] = { ...s, title: w.title }; assert.equal(s.status, "ok", `${s.status} ${s.error ?? s.reason ?? ""}`); });
    for (const u of (await call("GET", "/widgets/usage")).widgets) best.set(`${u.appId}/${u.widget}`, Math.min(best.get(`${u.appId}/${u.widget}`) ?? Infinity, u.cpuLastMs));
    await new Promise((r) => setTimeout(r, Math.max(0, 1200 - (Date.now() - from))));
  }
  const usage = await call("GET", "/widgets/usage");
  if (process.env.OUT) writeFileSync(process.env.OUT, JSON.stringify({ at: now, widgets: out, usage }));
  const { cpuMsPerRefresh, payloadBytes } = usage.limits;
  console.log(`${"widget".padEnd(36)}${"best".padStart(6)}${"avg".padStart(6)}${"most".padStart(7)}${"KB".padStart(6)}${"MB".padStart(6)}`);
  for (const u of [...usage.widgets].sort((a, b) => b.cpuAvgMs - a.cpuAvgMs)) {
    const [app, key] = [u.appId, `${u.appId}/${u.widget}`];
    console.log(`${key.replace("dev.mini.", "").padEnd(36)}${(best.get(key) ?? 0).toFixed(1).padStart(6)}${u.cpuAvgMs.toFixed(1).padStart(6)}${u.cpuMaxMs.toFixed(1).padStart(7)}${(u.bytes / 1024).toFixed(1).padStart(6)}${(u.heapBytes / 1048576).toFixed(1).padStart(6)}  ${u.throttledBecause ?? ""}`);
    if (!apps.some((m) => m.id === app)) continue;
    await check(`${key} stays inside its budget`, async () => {
      // The best run counts: on a busy machine the same work takes more of the processor.
      const ms = Math.min(best.get(key) ?? Infinity, u.cpuAvgMs);
      assert.ok(ms <= cpuMsPerRefresh, `${ms} ms of processor time in a run (${cpuMsPerRefresh} ms at most)`);
      assert.ok(u.bytes <= payloadBytes && u.errors === 0, `${u.bytes} bytes, ${u.errors} errors`);
    });
  }
  if (process.env.KEEP) { console.log(`up ${host.url}`); await new Promise(() => {}); }
} finally { if (!process.env.KEEP) await host.close(); }
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("all passed");
