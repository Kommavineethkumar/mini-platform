// Widgets that act in place, on the real host with the real packages: every widget of every app is read as the shell reads it, and
// each button, tick box, box and undo it offers names an action its app declares. Then the everyday ones are pressed as the person:
// a task added, ticked and put back; a note and a to-do written; a focus block started, paused, given more time and finished; an
// hour planned and closed; a check-in posted; a task, a to-do, a chore and a habit put off from their rows and brought back; a person
// added and starred; an idea put on a brainstorm; a table taken off the list. No browser is needed. KEEP=1 leaves the host up (its address is printed) to look at.
// Run: node tools/e2e/widgets-in-place.e2e.mjs --binary target/debug/mini
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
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
  const key = `${app}/${widget}`, wait = (looked.get(key) ?? 0) + 1100 - Date.now();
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
  if (process.env.KEEP) { console.log(`up ${host.url}`); await new Promise(() => {}); }
} finally { if (!process.env.KEEP) await host.close(); }
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("all passed");
