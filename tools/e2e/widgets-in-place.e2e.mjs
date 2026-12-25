// Widgets that act in place, on the real host with the real packages: every widget of every app is read as the shell reads it, and
// each button, tick box, box and undo it offers names an action its app declares. Then the everyday ones are pressed as the person:
// a task added, ticked and put back; a note and a to-do written; a focus block started, paused, given more time and finished; an
// hour planned and closed; a check-in posted; a task, a to-do, a chore and a habit put off from their rows and brought back; a person
// added and starred; an idea put on a brainstorm; a table taken off the list; and the ones a person set to one thing: a recipe run
// and stopped, a note ticked and added to, a block of the chosen length, a folder, a deck, a trip packed. No browser is needed. KEEP=1 leaves the host up (its address is printed) to look at.
// Run: node tools/e2e/widgets-in-place.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startRealHost } from "./lib.mjs";

const binary = process.argv[process.argv.indexOf("--binary") + 1];
const host = await startRealHost(binary);
const call = async (method, path, body) => {
  const r = await fetch(`${host.url}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${host.shellToken}`, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
};
let failed = 0;
const check = async (name, fn) => { try { await fn(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n     ${String(e?.message ?? e).split("\n").slice(0, 6).join("\n     ")}`); } };

const apps = readdirSync("apps").flatMap((dir) => { try { const m = JSON.parse(readFileSync(`apps/${dir}/manifest.json`, "utf8")); return m.widgets?.length ? [m] : []; } catch { return []; } });
// The host answers at most one forced run a second, so a look right after a press waits its turn.
const looked = new Map();
const read = async (app, widget, input) => {
  const key = `${app}/${widget}/${JSON.stringify(input ?? {})}`, wait = (looked.get(key) ?? 0) + 1100 - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  looked.set(key, Date.now());
  const s = await call("POST", "/widgets/read", { app, widget, force: true, ...(input ? { input } : {}) });
  assert.equal(s.status, "ok", `${app}/${widget}: ${s.status} ${s.error ?? s.reason ?? ""}`);
  return s.data;
};
/** As the shell runs a widget's button. Answers the action's output. */
const press = async (a, input) => {
  const r = await call("POST", "/actions/invoke", { action: a.id, input: { ...(a.input ?? {}), ...(input ?? {}) } });
  assert.equal(r.status, "ok", `${a.id}: ${r.status} ${JSON.stringify(r.error ?? r)}`.slice(0, 400));
  return r.output;
};
const invoke = (id, input) => press({ id, input });
const type = (d, words) => press(d.add, { [d.add.field]: words });
const titled = (d, words) => d.items?.find((i) => i.title.includes(words));
const button = (d, label) => { const a = d.actions?.find((x) => x.label.startsWith(label)); assert.ok(a, `no "${label}" among ${JSON.stringify(d.actions?.map((x) => x.label))}`); return a; };

try {
  for (const m of apps) await host.install(m.id);

  for (const m of apps) for (const w of m.widgets) {
    await check(`${m.name}: ${w.title}`, async () => {
      const own = new Set(m.actions.map((a) => a.id));
      for (const d of [await read(m.id, w.id), w.preview]) {
        for (const a of [d.add, d.empty?.action, ...(d.actions ?? []), ...(d.items ?? []).flatMap((i) => [i.action, ...(i.more ?? [])])].filter(Boolean)) {
          assert.ok(own.has(a.id), `${a.id} is not one of the app's actions`);
          if (a.undo) assert.ok(own.has(a.undo.id), `${a.undo.id} is not one of the app's actions`);
        }
        assert.ok([...(d.glance?.text ?? "")].length <= 24, `the glance is longer than 24 characters: ${d.glance?.text}`);
      }
    });
  }

  await check("Board: add a task, tick it off, put it back", async () => {
    const mine = () => read("dev.mini.teamboard", "my-open");
    await type(await mine(), "Send the invoice");
    const row = titled(await mine(), "Send the invoice");
    assert.equal(row?.action?.icon, "check");
    await press(row.action);
    assert.equal(titled(await mine(), "Send the invoice"), undefined);
    await press(row.action.undo);
    assert.ok(titled(await mine(), "Send the invoice"));
  });
  await check("Notes: write a note; add a to-do, tick it, put it back", async () => {
    await type(await read("dev.mini.notes", "recent"), "Ideas for the summer trip");
    assert.ok(titled(await read("dev.mini.notes", "recent"), "Ideas for the summer trip"));
    const todos = () => read("dev.mini.notes", "todos");
    await type(await todos(), "Book the train");
    const row = titled(await todos(), "Book the train");
    await press(row.action);
    assert.equal(titled(await todos(), "Book the train"), undefined);
    await press(row.action.undo);
    assert.ok(titled(await todos(), "Book the train"));
  });
  await check("Board and Notes: a day read out of the words arrives in its own field, and what was added is taken back", async () => {
    const day = (n) => { const d = new Date(Date.now() + n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    for (const [app, widget, due] of [["dev.mini.teamboard", "my-open", "due"], ["dev.mini.notes", "todos", "day"]]) {
      const now = () => read(app, widget), d = await now(), out = [];
      assert.equal(d.add.day, due);
      for (const words of ["Pay rent", "Call Priya"]) out.push(await press(d.add, { [d.add.field]: words, [d.add.day]: day(1) }));
      const row = titled(await now(), "Pay rent");
      assert.deepEqual([row?.title, /^Due tomorrow/.test(row?.subtitle)], ["Pay rent", true], JSON.stringify(row));
      // As one Undo for a pasted list does: the last first.
      for (const o of out.reverse()) await press({ id: o.undo.action, input: o.undo.input });
      const after = await now();
      assert.deepEqual([titled(after, "Pay rent"), titled(after, "Call Priya")], [undefined, undefined]);
    }
  });
  await check("Focus: start, add time, pause, go on, finish", async () => {
    const now = () => read("dev.mini.focus", "active");
    await press(button(await now(), "Start"));
    assert.equal((await now()).kind, "progress");
    await press(button(await now(), "Add 5"));
    await press(button(await now(), "Pause"));
    await press(button(await now(), "Resume"));
    await press(button(await now(), "Finish"));
    button(await now(), "Start");
  });
  await check("Capital: plan an hour and close it, then open it again", async () => {
    const next = () => read("dev.mini.capital", "next-hour");
    await type(await next(), "Draft the talk");
    const row = titled(await next(), "Draft the talk");
    assert.ok(row, JSON.stringify((await next()).items));
    if (row.action) { await press(row.action); if (row.action.undo) await press(row.action.undo); }
  });
  await check("Check-ins: post my own in one line", async () => {
    await type(await read("dev.mini.checkin", "latest"), "Finished the outline");
    assert.ok(titled(await read("dev.mini.checkin", "latest"), "Finished the outline"));
  });
  await check("Builder: describe an app, and it waits as a draft", async () => {
    await type(await read("dev.mini.builder", "drafts"), "A list of books I lent out");
    assert.ok((await read("dev.mini.builder", "drafts")).items?.length);
  });
  await check("Reminders: a line with its time, put off, ticked, and a repeating one that goes on to its next time", async () => {
    const mine = () => read("dev.mini.platform", "reminders"), all = () => invoke("platform.reminder.list.v1", {});
    const d = await mine(), HOUR = 3_600_000, takeBack = (out) => press({ id: out.undo.action, input: out.undo.input });
    assert.deepEqual([d.kind, d.add.field, d.add.when], ["empty", "text", "when"]);
    // The box reads the time and sends it beside the words (ui/kit/src/widgetWhen.ts).
    const at = Date.now() + 3 * HOUR;
    await press(d.add, { text: "Call mum", when: { at: new Date(at).toISOString() } });
    const week = await press(d.add, { text: "Water plants", when: { at: new Date(at).toISOString(), daily: "19:00", days: [4] } });
    assert.equal(new Date(week.nextAt).getHours(), 19);
    const row = async (words) => titled(await mine(), words), entry = (r, label) => r.more.find((a) => a.label === label);
    const mum = await row("Call mum");
    assert.deepEqual([mum.endsAt, mum.private, mum.action.icon, entry(mum, "Skip this one")], [at, true, "check", undefined]);
    const moved = await press(entry(mum, "In an hour"));
    assert.ok(Math.abs(moved.next.at - Date.now() - HOUR) < 5_000);
    assert.equal((await row("Call mum")).endsAt, moved.next.at);
    await takeBack(moved);
    assert.equal((await row("Call mum")).endsAt, at);
    const done = await press((await row("Call mum")).action);
    assert.equal(await row("Call mum"), undefined);
    await takeBack(done);
    assert.equal((await row("Call mum")).endsAt, at);
    const plants = await row("Water plants"), next = await press(plants.action);
    assert.deepEqual([new Date(next.next.at).getHours(), Math.round((next.next.at - week.nextAt) / 86_400_000), (await row("Water plants")).endsAt], [19, 7, next.next.at]);
    await takeBack(next);
    assert.equal((await row("Water plants")).endsAt, week.nextAt);
    const skipped = await press(entry(await row("Water plants"), "Skip this one"));
    assert.equal(skipped.next.at, next.next.at);
    for (const r of (await all()).reminders) await invoke("platform.reminder.remove.v1", { id: r.id });
  });
  await check("Timers: two by name, one paused, a minute more, the stopwatch, and what rang waits in both widgets until it is done", async () => {
    const mine = () => read("dev.mini.platform", "timers"), entry = (r, label) => r.more.find((a) => a.label === label);
    const idle = await mine();
    assert.deepEqual([idle.kind, idle.actions.map((a) => a.label)], ["empty", ["5 min", "10 min", "25 min"]]);
    await press(idle.add, { name: "Pasta", minutes: 9 });
    const one = await mine();
    assert.deepEqual([one.kind, one.caption, one.progress.max, one.actions.map((a) => a.label)], ["progress", "Pasta", 9, ["Pause", "Add a minute", "Stop"]]);
    await press(one.add, { name: "Tea", minutes: 3 });
    await press(titled(await mine(), "Tea").action);
    await press(entry(titled(await mine(), "Pasta"), "Add a minute"));
    const two = await mine();
    assert.deepEqual([titled(two, "Tea").badge, titled(two, "Tea").action.label, titled(two, "Pasta").badge], ["3 min left", "Resume", "10 min"]);
    await invoke("platform.stopwatch.set.v1", { do: "start" });
    assert.equal(typeof titled(await mine(), "Stopwatch").since, "number");
    await press(entry(titled(await mine(), "Stopwatch"), "Stop"));
    // Its time comes: set for a moment from now, then shown as an open window does.
    const { id } = await invoke("platform.reminder.set.v1", { text: "Eggs", timer: 5, at: new Date(Date.now() + 700).toISOString() });
    await new Promise((r) => setTimeout(r, 800));
    assert.deepEqual(await invoke("platform.reminder.fire.v1", { id, due: true }), { shown: true });
    assert.deepEqual(await invoke("platform.reminder.fire.v1", { id, due: true }), { shown: false });
    const rang = titled(await mine(), "Eggs");
    assert.deepEqual([rang.subtitle, titled(await read("dev.mini.platform", "reminders"), "Eggs").subtitle], ["Time is up", "Time is up"]);
    await press(rang.action);
    assert.deepEqual([titled(await mine(), "Eggs"), titled(await read("dev.mini.platform", "reminders"), "Eggs"), (await invoke("platform.reminder.list.v1", {})).came], [undefined, undefined, undefined]);
    for (const r of (await invoke("platform.reminder.list.v1", {})).reminders) await invoke("platform.reminder.remove.v1", { id: r.id });
  });
  await check("Habits: add one, tick it, put it back", async () => {
    const today = () => read("dev.mini.habits", "today");
    const first = await today();
    await type(first, "Stretch");
    const row = titled(await today(), "Stretch");
    assert.ok(row?.action, JSON.stringify(row));
    await press(row.action);
    if (row.action.undo) await press(row.action.undo);
    assert.ok(titled(await today(), "Stretch")?.action);
  });
  await check("Not now: a row's other things to do, each pressed and taken back", async () => {
    const entry = (row, label) => { const a = row?.more?.find((x) => x.label === label); assert.ok(a, `no "${label}" among ${JSON.stringify(row?.more?.map((x) => x.label))}`); return a; };
    /** Press it, look at what the row says then, and undo it: with the button's own undo, else with the one the action answered. */
    const thereAndBack = async (app, widget, title, label, then) => {
      const row = async () => titled(await read(app, widget), title), was = await row();
      const a = entry(was, label), out = await press(a);
      then(await row());
      await press(a.undo ?? { id: out.undo.action, input: out.undo.input });
      const now = await row();
      assert.deepEqual([now.title, now.subtitle, now.badge], [was.title, was.subtitle, was.badge]);
    };
    await thereAndBack("dev.mini.teamboard", "my-open", "Send the invoice", "Due tomorrow", (r) => assert.match(r.subtitle, /^Due tomorrow/));
    await thereAndBack("dev.mini.teamboard", "my-open", "Send the invoice", "Start", (r) => assert.equal(r.subtitle, "Doing"));
    const day = (n) => { const d = new Date(Date.now() + n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    await type(await read("dev.mini.notes", "todos"), `Pay the plumber ${day(-3)}`);
    await thereAndBack("dev.mini.notes", "todos", "Pay the plumber", "Move to tomorrow", (r) => assert.match(r.subtitle, /^Due tomorrow/));
    await press({ id: "chores.add.v1", input: { name: "Water the plants", rhythm: "1 week", lastDone: day(-9) } });
    await thereAndBack("dev.mini.chores", "due", "Water the plants", "Put off a day", (r) => assert.match(r.subtitle, /^Put off to/));
    await thereAndBack("dev.mini.habits", "today", "Stretch", "Skip today", (r) => assert.equal(r.badge, "Skipped"));
  });
  await check("Cookbook: write a shopping line, tick it off, put it back", async () => {
    const list = () => read("dev.mini.cookbook", "shopping");
    await type(await list(), "Tomatoes");
    const row = titled(await list(), "Tomatoes");
    await press(row.action);
    assert.equal(titled(await list(), "Tomatoes"), undefined);
    await press(row.action.undo);
    assert.ok(titled(await list(), "Tomatoes"));
  });
  await check("Spending: type an amount and what it was for", async () => {
    const month = () => read("dev.mini.spending", "month");
    await type(await month(), "12.50 lunch");
    assert.notEqual((await month()).kind, "empty");
  });
  /** Undo as the shell does it: with what the action answered. */
  const back = (out) => press({ id: out.undo.action, input: out.undo.input });
  await check("People: add someone by name, star them, and take both back", async () => {
    const yours = () => read("dev.mini.people", "yours");
    const added = await type(await yours(), "Asha Rao");
    const row = titled(await yours(), "Asha Rao");
    assert.deepEqual([row?.subtitle, row?.private, row?.action?.label], ["Added today", true, "Star"]);
    await press(row.action);
    const now = await yours();
    assert.deepEqual([now.unit, titled(now, "Asha Rao").more?.[0]?.label], ["starred", "Take the star off"]);
    await press(row.action.undo);
    assert.equal(titled(await yours(), "Asha Rao").action?.label, "Star");
    await back(await type(await yours(), "Someone else"));
    assert.equal(titled(await yours(), "Someone else"), undefined);
    assert.equal(added.undo.action, "people.undo.v1");
  });
  await check("People: the time for someone starred who is elsewhere", async () => {
    await press({ id: "people.save.v1", input: { contact: { name: "Mira", emails: [], phones: [], links: [], addresses: [], tags: [], dates: [], starred: true, zone: "Pacific/Auckland" } } });
    assert.match(titled(await read("dev.mini.people", "yours"), "Mira").subtitle, /^(\d\d:\d\d( \w+)? there|Same time as you), (good to call|it is (night|early|evening))$/);
  });
  await check("Creative: an idea starts a brainstorm, the next goes to it, Undo takes them off", async () => {
    const sessions = () => read("dev.mini.creative", "sessions");
    const first = await type(await sessions(), "Take the night train");
    assert.equal((await sessions()).items?.[0]?.subtitle, "1 card");
    const second = await type(await sessions(), "Bring the bikes");
    assert.deepEqual([second.session, (await sessions()).items?.[0]?.subtitle], [first.session, "2 cards"]);
    await back(second); await back(first);
    assert.equal((await sessions()).kind, "empty");
  });
  await check("Tables: take a file off the list and put it back", async () => {
    const recent = () => read("dev.mini.tables", "recent");
    await press({ id: "tables.remember.v1", input: { file: { path: "Wedding/Guest list.csv", at: Date.now() } } });
    const row = titled(await recent(), "Guest list.csv"), out = await press(row.more[0]);
    assert.equal((await recent()).kind, "empty");
    await back(out);
    assert.equal(titled(await recent(), "Guest list.csv")?.subtitle, "Wedding");
  });
  // ---- one thing, chosen: what the sheet offers, the card set to it, and the card once that thing is gone.
  const offered = async (app, widget, option, label, input = {}) => {
    const o = apps.find((m) => m.id === app).widgets.find((w) => w.id === widget).options.find((x) => x.id === option);
    const { choices } = await press({ id: o.from, input });
    const c = choices.find((x) => x.label === label);
    assert.ok(c, `no "${label}" among ${JSON.stringify(choices.map((x) => x.label))}`);
    return { [option]: c.value };
  };
  await check("Recipes: choose a recipe, run it from its card, stop one, and see how it went", async () => {
    const asks = (await read("dev.mini.recipes", "run"));
    assert.deepEqual([asks.kind, asks.chosen], ["empty", { ask: "recipe" }]);
    const save = (id, title, steps, more = {}) => invoke("recipes.save.v1", { recipe: { id, title, description: "", icon: "wand", category: "notes", inputs: [], prompt: "", actions: ["notes.*"], mode: "ask", steps, ...more } });
    await save("card-note", "Start a log", [{ action: "notes.create.v1", input: { text: "Written by a recipe" } }]);
    const input = await offered("dev.mini.recipes", "run", "recipe", "Start a log"), card = () => read("dev.mini.recipes", "run", input);
    assert.equal((await card()).chosen.text, "Start a log");
    await press(button(await card(), "Run"));
    const after = await card();
    assert.deepEqual([after.glance.text, after.items[1].title], ["Last run worked", "Every step worked"]);
    assert.ok(titled(await read("dev.mini.notes", "recent"), "Written by a recipe"));
    // One that waits two seconds between its tries: the card has Stop meanwhile, and the step after is not run.
    await call("PUT", "/apps/dev.mini.recipes/settings", { labsStepRetry: true });
    await save("card-slow", "Slow one", [{ action: "notes.get.v1", input: { id: "n_nobody" }, onFail: "retry" }, { action: "notes.create.v1", input: { text: "Never written" } }]);
    const slow = { recipe: "card-slow" }, run = press(button(await read("dev.mini.recipes", "run", slow), "Run"));
    await new Promise((r) => setTimeout(r, 1200));
    const going = await read("dev.mini.recipes", "run", slow);
    assert.equal(going.glance.text, "Running");
    await press(button(going, "Stop"));
    assert.equal((await run).stopped, true);
    assert.equal((await read("dev.mini.recipes", "run", slow)).glance.text, "Last run stopped");
    assert.equal(titled(await read("dev.mini.notes", "recent"), "Never written"), undefined);
    // Something to ask: the card opens the page, which asks.
    await save("card-asks", "Asks first", [{ action: "notes.create.v1", input: { text: "{{who}}" } }], { inputs: [{ name: "who", label: "Who", type: "text", required: true }] });
    const opens = await read("dev.mini.recipes", "run", { recipe: "card-asks" });
    assert.deepEqual([opens.actions, opens.footer.open.params], [undefined, { recipeId: "card-asks" }]);
    await invoke("recipes.delete.v1", { id: "card-note" });
    assert.deepEqual((await card()).chosen, { ask: "recipe", gone: "recipe" });
  });
  await check("Recipes: a run from the card is held to the same rules as one from its page", async () => {
    const { token } = await call("POST", "/apps/dev.mini.recipes/token", { instance: "page" });
    const doomed = (await invoke("notes.create.v1", { text: "Stays here" })).id;
    await invoke("recipes.save.v1", { recipe: { id: "card-wipe", title: "Wipe", description: "", icon: "wand", category: "notes", inputs: [], prompt: "", actions: ["notes.*"], mode: "ask", steps: [{ action: "notes.delete.v1", input: { id: doomed } }] } });
    const fromPage = await (await fetch(`${host.url}/api/v1/actions/invoke`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ action: "recipes.run.v1", input: { id: "card-wipe" } }) })).json();
    const fromCard = await press(button(await read("dev.mini.recipes", "run", { recipe: "card-wipe" }), "Run"));
    const said = (r) => [r.status, r.steps.map((x) => [x.status, x.error])];
    assert.deepEqual(said(fromCard), said(fromPage.output));
    assert.equal(fromCard.steps[0].status, "skipped");
    assert.ok((await invoke("notes.get.v1", { id: doomed })).note);
  });
  await check("Notes: one note, ticked, added to and put back", async () => {
    assert.deepEqual((await read("dev.mini.notes", "one")).chosen, { ask: "note" });
    const { id } = await invoke("notes.create.v1", { text: "Moving house\n\nKeys on Monday\n\n- [ ] Label the boxes" });
    const input = await offered("dev.mini.notes", "one", "note", "Moving house"), card = () => read("dev.mini.notes", "one", input);
    assert.deepEqual((await card()).items.map((i) => [i.title, i.private]), [["Keys on Monday", true], ["Label the boxes", true]]);
    await type(await card(), "Return the keys");
    const row = titled(await card(), "Return the keys");
    assert.equal(row.action.icon, "check");
    await press(row.action);
    assert.equal(titled(await card(), "Return the keys"), undefined);
    await press(row.action.undo);
    assert.match((await invoke("notes.get.v1", { id })).note.text, /- \[ \] Label the boxes\n- \[ \] Return the keys$/);
    await invoke("notes.delete.v1", { id });
    assert.deepEqual((await card()).chosen, { ask: "note", gone: "note" });
  });
  await check("Focus: one length for one thing, on one button", async () => {
    const input = { ...await offered("dev.mini.focus", "active", "length", "50 min"), about: "Write the report" }, card = () => read("dev.mini.focus", "active", input);
    const idle = await card();
    assert.deepEqual([idle.actions.map((a) => a.label), idle.chosen.text], [["Start 50 min"], "Write the report, 50 min"]);
    await press(idle.actions[0]);
    const on = await card();
    assert.deepEqual([on.kind, on.progress.max, on.actions[0].label, typeof on.endsAt], ["progress", 50, "Pause", "number"]);
    await press(button(on, "Finish"));
    await offered("dev.mini.focus", "active", "about", "Write the report");
  });
  await check("Files: the newest files in one folder", async () => {
    mkdirSync(join(host.workspace, "Scans"), { recursive: true });
    ["old.pdf", "new.pdf"].forEach((name, i) => { writeFileSync(join(host.workspace, "Scans", name), "x"); utimesSync(join(host.workspace, "Scans", name), 1000 + i, 1000 + i); });
    const input = await offered("dev.mini.files", "recent-files", "folder", "Scans"), d = await read("dev.mini.files", "recent-files", input);
    assert.deepEqual([d.items.map((i) => i.title), d.footer.open.params, d.chosen], [["new.pdf", "old.pdf"], { folder: "Scans" }, { text: "Scans" }]);
    assert.deepEqual((await read("dev.mini.files", "recent-files", { folder: "Gone" })).chosen, { gone: "folder" });
  });
  await check("Flashcards and Trips: one deck, one trip with what is left to pack", async () => {
    for (const deck of ["Spanish", "Names"]) await invoke("flashcards.cards.add.v1", { deck, cards: [{ front: `${deck} 1`, back: "b" }, { front: `${deck} 2`, back: "b" }] });
    const deck = await offered("dev.mini.flashcards", "due", "deck", "Spanish"), d = await read("dev.mini.flashcards", "due", deck);
    assert.deepEqual([d.value, d.items.length, d.footer.open.params, d.chosen], [2, 1, { review: true, ...deck }, { text: "Spanish" }]);
    const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    await invoke("trips.add.v1", { name: "Hike", from: day(5), to: day(6) });
    await invoke("trips.add.v1", { name: "Lisbon", from: day(40), to: day(44) });
    const trip = await offered("dev.mini.trips", "next", "trip", "Lisbon"), card = () => read("dev.mini.trips", "next", trip);
    await type(await card(), "Sun hat");
    const row = titled(await card(), "Sun hat");
    await press(row.action);
    assert.equal(titled(await card(), "Sun hat"), undefined);
    await press(row.action.undo);
    assert.deepEqual([(await card()).chosen.text, titled(await card(), "Sun hat")?.action.label, (await read("dev.mini.trips", "next")).title], ["Lisbon", "Packed", "Hike"]);
  });
  if (process.env.KEEP) { console.log(`up ${host.url}`); await new Promise(() => {}); }
} finally { if (!process.env.KEEP) await host.close(); }
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("all passed");
