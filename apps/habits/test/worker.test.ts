import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkWidgetData } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import { checkActionPreview } from "@mini/types/actionPreview";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, launcherSearchOf, type LauncherItem } from "@mini/types/launcher";
import manifest from "../manifest.json";
import { dateText, localDay } from "../src/days";
import { ASKS } from "../src/follow";
import worker, { type Actions } from "../src/worker";
import { problems, type Schema } from "./schema";

/** Thursday 24 December 2026, in the morning. */
const NOW = new Date(2026, 11, 24, 9, 0);
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: NOW }); restore = host.clock.install(); });
afterEach(() => restore());

/** Runs an action as the host does, and holds its answer to the manifest. */
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"], ctx = host.ctx): Promise<Actions[K]["output"]> {
  const def = manifest.actions.find((a) => a.id === action);
  if (!def) throw new Error(`${action} is not in the manifest`);
  expect(problems(def.input as unknown as Schema, input), `${action} input`).toEqual([]);
  const out = await worker[action](structuredClone(input), ctx) as Actions[K]["output"];
  expect(problems(def.output as unknown as Schema, out, "$", action.includes("widget") || action.includes("launcher")), `${action} output`).toEqual([]);
  return JSON.parse(JSON.stringify(out));
}
const refused = (action: keyof Actions & string, input: unknown) => expect(worker[action](input as never, host.ctx)).rejects;
const back = (days: number) => dateText(localDay() - days);
const add = async (input: Actions["habits.add.v1"]["input"]) => (await run("habits.add.v1", input)).habit;

it("leaves a year of ticks it cannot read as it is, and says so", async () => {
  const h = await add({ name: "Read" }), key = `ticks:${h.id}:2026`, year = { v: 2, marks: [["2026-01-05", 1]] };
  host.kv.set(key, structuredClone(year));
  await expect(worker["habits.tick.v1"]({ id: h.id }, host.ctx)).rejects.toThrow("The ticks of “Read” this year could not be read. Nothing was changed, and what was kept is still there. An update of Habits, or a backup, may bring them back.");
  expect(host.kv.get(key)).toEqual(year);
});

describe("a large amount", () => {
  it("is an aim like any other: said with its digits in groups, ticked in round steps, and stored so that the Mini before shows no less than 999", async () => {
    const h = await add({ name: "Walk", amount: 10_000, unit: "steps" });
    expect(h).toMatchObject({ amount: 10_000, howOften: "Every day, 10,000 steps", note: "0 of 10,000 steps" });
    expect(host.kv.get(`habit:${h.id}`)).toMatchObject({ plans: [{ amount: 999, aim: 10_000 }] });
    const ticked = await run("habits.tick.v1", { id: h.id });
    expect(ticked.habit).toMatchObject({ today: { state: "partly", amount: 1000 }, note: "1,000 of 10,000 steps" });
    const all = await run("habits.tick.v1", { id: h.id, amount: 12_345 }), key = `ticks:${h.id}:2026`;
    expect(all.habit).toMatchObject({ today: { state: "done", amount: 12_345 }, note: "12,345 of 10,000 steps" });
    expect(host.kv.get(key)).toEqual({ v: 1, days: { 1224: 9999 }, more: { 1224: 12_345 }, skipped: [] });
    await run("habits.tick.v1", { id: h.id, date: back(1), amount: 400 });
    expect(host.kv.get(key)).toMatchObject({ days: { 1223: 400, 1224: 9999 }, more: { 1224: 12_345 } });
    await run("habits.update.v1", { id: h.id, unit: "paces" });
    expect((await run("habits.list.v1", {})).habits[0]).toMatchObject({ amount: 10_000, unit: "paces", today: { amount: 12_345 } });
    expect((await run("habits.tick.v1", { id: h.id, amount: 100_000 })).habit.today.amount).toBe(100_000);
    await refused("habits.tick.v1", { id: h.id, amount: 100_001 }).toThrow("The amount for a day is at most 100,000.");
    await refused("habits.add.v1", { name: "Far", amount: 100_001 }).toThrow("The amount for a day is a whole number between 1 and 100,000.");
  });
  it("gives way to what a Mini that does not know it has set since", async () => {
    const h = await add({ name: "Walk", amount: 10_000 }), key = `ticks:${h.id}:2026`;
    host.kv.set(`habit:${h.id}`, { ...(host.kv.get(`habit:${h.id}`) as object), plans: [{ from: "2026-12-24", every: "day", amount: 500, aim: 10_000 }] });
    host.kv.set(key, { v: 1, days: { 1224: 3 }, more: { 1224: 12_345 }, skipped: [] });
    expect((await run("habits.list.v1", {})).habits[0]).toMatchObject({ amount: 500, today: { amount: 3 } });
    await run("habits.tick.v1", { id: h.id, amount: 4 });
    expect(host.kv.get(key)).toEqual({ v: 1, days: { 1224: 4 }, skipped: [] });
  });
  it("opens what was kept until now, unchanged", async () => {
    const stored = { v: 1, id: "h_old", name: "Pages", from: "2026-12-01", created: 5, plans: [{ from: "2026-12-01", every: "day", amount: 999, unit: "words" }], pauses: [] }, year = { v: 1, days: { 1223: 9999, 1224: 30 }, skipped: [] };
    host.kv.set("habit:h_old", structuredClone(stored)); host.kv.set("ticks:h_old:2026", structuredClone(year));
    expect((await run("habits.list.v1", {})).habits[0]).toMatchObject({ amount: 999, today: { amount: 30 }, recent: [{}, {}, {}, {}, {}, { amount: 9999, state: "done" }, {}] });
    await run("habits.tick.v1", { id: "h_old", amount: 31 });
    expect(host.kv.get("habit:h_old")).toEqual(stored);
    expect(host.kv.get("ticks:h_old:2026")).toEqual({ ...year, days: { 1223: 9999, 1224: 31 } });
  });
  it("comes back from its own file, and is taken out of it again", async () => {
    const h = await add({ name: "Walk", amount: 10_000, unit: "steps" });
    await run("habits.tick.v1", { id: h.id, amount: 12_345 });
    const { csv } = await run("habits.export.v1", {});
    host.kv.clear();
    await run("habits.import.v1", { text: csv, name: "habits.csv" });
    expect((await run("habits.list.v1", {})).habits[0]).toMatchObject({ amount: 10_000, unit: "steps", today: { amount: 12_345, state: "done" } });
  });
  it("is ticked in the same steps from the widget and the launcher", async () => {
    await add({ name: "Drink", amount: 2000, unit: "ml" });
    const [row] = ((await run("habits.widget.today.v1", {})) as { items?: { subtitle?: string; action?: unknown }[] }).items ?? [];
    expect(row).toMatchObject({ subtitle: "0 of 2,000 ml", action: { label: "Add 250", input: { add: 250 }, undo: { input: { add: -250 } } } });
    expect(JSON.stringify(await run("habits.launcher.tick.v1", {}))).toContain("Add 250");
  });
});

describe("adding a habit", () => {
  it("needs only a name, and is due every day from today", async () => {
    expect(await add({ name: "  Read  " })).toMatchObject({ name: "Read", every: "day", from: "2026-12-24", howOften: "Every day", status: "active", today: { due: true, state: "open", amount: 0 }, note: "Every day" });
    expect((await run("habits.list.v1", {})).habits.map((h) => h.name)).toEqual(["Read"]);
  });
  it("takes weekdays, times a week and an amount", async () => {
    expect(await add({ name: "Piano", days: ["fri", "mon"] })).toMatchObject({ every: "days", days: ["mon", "fri"], today: { due: false } });
    expect(await add({ name: "Run", times: 3 })).toMatchObject({ every: "week", week: { done: 0, of: 3 } });
    expect(await add({ name: "Drink water", amount: 8, unit: "glasses" })).toMatchObject({ note: "0 of 8 glasses" });
  });
  it("refuses what cannot be right, in plain words", async () => {
    await add({ name: "Read" });
    await refused("habits.add.v1", { name: " " }).toThrow("Give the habit a name, such as Read or Walk.");
    await refused("habits.add.v1", undefined).toThrow("Give the habit a name");
    await refused("habits.add.v1", { name: "x".repeat(61) }).toThrow("Keep the name to 60 characters.");
    await refused("habits.add.v1", { name: "read" }).toThrow("You already have a habit called Read. Give this one another name.");
    await refused("habits.add.v1", { name: "A", days: ["noday"] }).toThrow("Name the days as mon, tue");
    await refused("habits.add.v1", { name: "A", days: [] }).toThrow("Choose at least one day of the week.");
    await refused("habits.add.v1", { name: "A", times: 8 }).toThrow("Choose between 1 and 7 times a week.");
    await refused("habits.add.v1", { name: "A", amount: 0.5 }).toThrow("The amount for a day is a whole number between 1 and 100,000.");
    await refused("habits.add.v1", { name: "A", every: "month" }).toThrow("Say how often as day");
    await refused("habits.add.v1", { name: "A", from: "2026-02-30" }).toThrow("Give the start date as year, month and day");
    await refused("habits.add.v1", { name: "A", from: "2001-01-01" }).toThrow("Choose a start date in the last 10 years.");
    await refused("habits.add.v1", { name: "A", from: "2029-01-01" }).toThrow("Choose a start date within a year from now.");
    expect((await run("habits.list.v1", {})).habits).toHaveLength(1);
  });
  it("keeps up to 100", async () => {
    for (let i = 0; i < 100; i++) await worker["habits.add.v1"]({ name: `Habit ${i}` }, host.ctx);
    await refused("habits.add.v1", { name: "One more" }).toThrow("You have 100 habits, which is as many as Habits keeps. Delete one first.");
    expect((await run("habits.today.v1", {})).total).toBe(100);
  });
});

describe("ticking", () => {
  it("answers with what takes the tick back, by as much as it changed", async () => {
    const { id } = await add({ name: "Read" });
    const { undo } = await run("habits.tick.v1", { id });
    expect(undo).toEqual({ action: "habits.tick.v1", input: { id, date: "2026-12-24", add: -1 }, title: "Take back “Read” today" });
    expect((await run("habits.tick.v1", { id })).undo).toBeNull();
    expect((await run("habits.tick.v1", undo?.input as never)).habit.today.state).toBe("open");

    const water = await add({ name: "Drink water", amount: 8 });
    const first = await run("habits.tick.v1", { id: water.id, add: 3 });
    await run("habits.tick.v1", { id: water.id, add: 1 });
    expect((await run("habits.tick.v1", first.undo?.input as never)).habit.today.amount).toBe(1);
    expect((await run("habits.tick.v1", { id: water.id, done: false })).undo).toMatchObject({ input: { add: 1 }, title: "Tick “Drink water” today again" });
  });
  it("skips the day again when the tick took the place of a skip", async () => {
    const { id } = await add({ name: "Read" });
    await run("habits.skip.v1", { id });
    const { undo } = await run("habits.tick.v1", { id });
    expect(undo).toEqual({ action: "habits.skip.v1", input: { id, date: "2026-12-24" }, title: "Skip “Read” today again" });
    expect((await run("habits.skip.v1", undo?.input as never)).habit.today.state).toBe("skipped");
  });
  it("takes back a tick on a skipped day that had part of an amount, also the one that filled it", async () => {
    const { id } = await add({ name: "Drink water", amount: 4 });
    await run("habits.tick.v1", { id, add: 2 });
    for (const more of [1, 2]) {
      await run("habits.skip.v1", { id });
      // The card still shows the day from before the skip.
      const { undo } = await run("habits.tick.v1", { id, date: "2026-12-24", add: more });
      expect(undo?.title).toBe("Skip “Drink water” today again");
      expect((await run("habits.tick.v1", undo?.input as never)).habit.today).toMatchObject({ state: "skipped", amount: 2 });
    }
  });
  it("marks today done by name, once however often it is asked, and unticks", async () => {
    await add({ name: "Read" });
    for (let i = 0; i < 2; i++) expect((await run("habits.tick.v1", { name: "read" })).habit).toMatchObject({ today: { state: "done", amount: 1 }, run: { count: 1, unit: "days", text: "1 day" } });
    expect(await run("habits.today.v1", {})).toMatchObject({ date: "2026-12-24", done: 1, total: 1, skipped: 0, text: "1 of 1 done" });
    expect((await run("habits.tick.v1", { name: "Read", done: false })).habit.today.state).toBe("open");
  });
  it("corrects an earlier day, also in another year, and refuses one to come", async () => {
    const { id } = await add({ name: "Read", from: "2025-12-01" });
    expect((await run("habits.tick.v1", { id, date: back(1) })).habit.run.count).toBe(1);
    await run("habits.tick.v1", { id, date: "2025-12-31" });
    expect([...host.kv.keys()].filter((k) => k.startsWith("ticks:")).map((k) => k.slice(-4)).sort()).toEqual(["2025", "2026"]);
    await refused("habits.tick.v1", { id, date: "2026-12-25" }).toThrow("That day has not come yet. Choose today or a day before it.");
    await refused("habits.tick.v1", { id, date: "yesterday" }).toThrow("Give the day as year, month and day, such as 2026-01-31.");
    await refused("habits.tick.v1", { id, date: "1999-01-01" }).toThrow("Choose a day in the last 10 years.");
  });
  it("counts an amount up and down, and never loses one of several quick presses", async () => {
    const { id } = await add({ name: "Drink water", amount: 8, unit: "glasses" });
    await Promise.all(Array.from({ length: 5 }, () => run("habits.tick.v1", { id, add: 1 })));
    expect((await run("habits.tick.v1", { id })).habit).toMatchObject({ today: { state: "partly", amount: 6 }, note: "6 of 8 glasses" });
    expect((await run("habits.tick.v1", { id, add: -1 })).habit.today.amount).toBe(5);
    expect((await run("habits.tick.v1", { id, amount: 9 })).habit).toMatchObject({ today: { state: "done", amount: 9 } });
    expect((await run("habits.tick.v1", { id, done: false })).habit.today.amount).toBe(0);
    await refused("habits.tick.v1", { id, amount: -1 }).toThrow("The amount is a whole number, 0 or more.");
  });
  it("finds a habit by part of its name, and says which when several fit", async () => {
    await refused("habits.tick.v1", { name: "Walk" }).toThrow("You have no habits yet. Add one first.");
    await add({ name: "Walk the dog" }); await add({ name: "Walk to work" });
    expect((await run("habits.tick.v1", { name: "DOG" })).habit.name).toBe("Walk the dog");
    await refused("habits.tick.v1", { name: "walk" }).toThrow("“walk” fits Walk the dog and Walk to work. Say which one.");
    await refused("habits.tick.v1", { name: "swim" }).toThrow("No habit is called “swim”. You have Walk the dog and Walk to work.");
    await refused("habits.tick.v1", {}).toThrow("Say which habit, by its name or its id.");
    await refused("habits.tick.v1", { id: "h_gone" }).toThrow("That habit is not there any more.");
  });
  it("skips today without ending the run, and takes the skip back", async () => {
    const { id } = await add({ name: "Read", from: back(5) });
    for (const d of [1, 2, 3]) await run("habits.tick.v1", { id, date: back(d) });
    expect((await run("habits.skip.v1", { id })).habit).toMatchObject({ today: { state: "skipped", due: true }, run: { count: 3 }, note: "Skipped today · 3 days in a row" });
    expect((await run("habits.today.v1", {})).text).toBe("1 skipped");
    expect((await run("habits.skip.v1", { id, skip: false })).habit.today.state).toBe("open");
    expect((await run("habits.skip.v1", { id, date: back(2) })).habit).toMatchObject({ run: { count: 2 } });
  });
});

describe("changing a habit", () => {
  it("renames it, changes the rule from today, and leaves the rest", async () => {
    const { id } = await add({ name: "Read", from: back(10), amount: 20, unit: "pages" });
    expect((await run("habits.update.v1", { habit: "read", name: "Read a book" })).habit).toMatchObject({ id, name: "Read a book", amount: 20, unit: "pages" });
    expect((await run("habits.update.v1", { id, times: 3 })).habit).toMatchObject({ every: "week", times: 3, amount: 20 });
    expect((await run("habits.update.v1", { id, every: "day", amount: 1, unit: "" })).habit).toMatchObject({ every: "day", howOften: "Every day" });
    await add({ name: "Walk" });
    await refused("habits.update.v1", { id, name: "walk" }).toThrow("You already have a habit called Walk.");
  });
  it("pauses, starts again, stops and is taken up again", async () => {
    const { id } = await add({ name: "Read", from: back(9) });
    for (let d = 1; d <= 9; d++) await run("habits.tick.v1", { id, date: back(d) });
    expect((await run("habits.update.v1", { id, paused: true })).habit).toMatchObject({ status: "paused", today: { due: false }, run: { count: 9 } });
    expect((await run("habits.today.v1", {})).notToday).toHaveLength(1);
    host.clock.advance(20 * 24 * 3600_000);
    expect((await run("habits.update.v1", { id, paused: false })).habit).toMatchObject({ status: "active", today: { due: true }, run: { count: 9 } });
    expect((await run("habits.update.v1", { id, stopped: true })).habit.status).toBe("stopped");
    expect(await run("habits.list.v1", {})).toMatchObject({ habits: [], stopped: [{ id }] });
    await refused("habits.tick.v1", { id }).toThrow("You stopped tracking Read. Start it again to tick it.");
    await refused("habits.add.v1", { name: "Read" }).toThrow("You stopped tracking Read. Start it again from Stopped habits, or give this one another name.");
    expect((await run("habits.update.v1", { id, stopped: false })).habit).toMatchObject({ status: "active", run: { count: 9 } });
  });
  it("says how to take a change back, and that does", async () => {
    const { id } = await add({ name: "Read", from: back(9), amount: 20, unit: "pages" });
    await run("habits.update.v1", { id, pausedFrom: back(-10), pausedUntil: back(-12) });
    const now = async () => (await run("habits.list.v1", {})).habits[0], before = await now();
    for (const change of [{ name: "Read more" }, { times: 3 }, { days: ["mon"], amount: 1, unit: "" }, { from: back(3) }, { ticksWith: { app: "focus" } }, { paused: true }, { pausedUntil: back(-4) }, { pausedUntil: back(-11) }, { pausedFrom: null }, { pausedFrom: back(-3) }, { stopped: true }, { name: "Books", paused: true }] as Actions["habits.update.v1"]["input"][]) {
      const { undo } = await run("habits.update.v1", { id, ...change });
      expect(undo, JSON.stringify(change)).toMatchObject({ action: "habits.update.v1", input: { id }, title: "Put “Read” back as it was" });
      await run("habits.update.v1", undo?.input as Actions["habits.update.v1"]["input"]);
      expect(await now(), JSON.stringify(change)).toEqual(before);
    }
    expect((await run("habits.update.v1", { id, name: "Read" })).undo).toBeNull();
  });
  it("keeps the order it is given, with the rest after", async () => {
    const [a, b, c] = [await add({ name: "A" }), await add({ name: "B" }), await add({ name: "C" })];
    const order = await run("habits.order.v1", { ids: [c.id, "gone", c.id] });
    expect(order.ids).toEqual([c.id, a.id, b.id]);
    expect((await run("habits.order.v1", order.undo?.input as { ids: string[] })).ids).toEqual([a.id, b.id, c.id]);
    expect((await run("habits.order.v1", { ids: [a.id] })).undo).toBeNull();
    await run("habits.order.v1", { ids: [c.id] });
    expect((await run("habits.list.v1", {})).habits.map((h) => h.name)).toEqual(["C", "A", "B"]);
    await add({ name: "D" });
    expect((await run("habits.list.v1", {})).habits.map((h) => h.name)).toEqual(["C", "A", "B", "D"]);
  });
  it("says how to take back a new habit", async () => {
    const made = await run("habits.add.v1", { name: "Walk" });
    expect(made.undo).toEqual({ action: "habits.delete.v1", input: { id: made.habit.id }, title: "Take off “Walk”" });
  });
  it("deletes and brings back with its history and its place; 30 days later it is gone for good", async () => {
    const a = await add({ name: "A", from: back(3) }); await add({ name: "B" });
    await run("habits.order.v1", { ids: [a.id] });
    await run("habits.tick.v1", { id: a.id, date: back(1) });
    expect(await run("habits.delete.v1", { name: "A" })).toEqual({ id: a.id, name: "A", undo: { action: "habits.restore.v1", input: { id: a.id }, title: "Bring back “A”" } });
    expect((await run("habits.list.v1", {})).habits).toHaveLength(1);
    expect((await run("habits.restore.v1", { id: a.id })).habit.run.count).toBe(1);
    expect((await run("habits.list.v1", {})).habits.map((h) => h.name)).toEqual(["A", "B"]);
    await refused("habits.restore.v1", { id: a.id }).toThrow("That habit can no longer be brought back.");
    await run("habits.delete.v1", { id: a.id });
    host.clock.advance(31 * 24 * 3600_000);
    await run("habits.delete.v1", { name: "B" });
    expect([...host.kv.keys()].filter((k) => k.includes(a.id))).toEqual([]);
    await refused("habits.restore.v1", { id: a.id }).toThrow("That habit can no longer be brought back.");
  });
});

describe("what was deleted", () => {
  it("can still be brought back when it was deleted from two windows at once", async () => {
    const { id } = await add({ name: "Read" });
    // The other window's delete lands after this one has read the habits, and before it deletes.
    let other = false;
    const ctx = { ...host.ctx, cap: async (cap: string, op: string, args: { key?: string }) => {
      if (!other && op === "get" && args.key === `habit:${id}`) { other = true; await run("habits.delete.v1", { id }); }
      return host.ctx.cap(cap, op, args);
    } } as typeof host.ctx;
    await expect(run("habits.delete.v1", { id }, ctx)).rejects.toMatchObject({ code: "not_found" });
    expect((await run("habits.restore.v1", { id })).habit.name).toBe("Read");
  });
  it("is listed for 30 days, the last one first, and is brought back only while its name is free", async () => {
    const { habit: a } = await run("habits.add.v1", { name: "Read" });
    expect(await run("habits.deleted.v1", {})).toEqual({ habits: [] });
    await run("habits.delete.v1", { id: a.id });
    host.clock.advance(24 * 3600_000);
    const { habit: b } = await run("habits.add.v1", { name: "Walk" });
    await run("habits.delete.v1", { id: b.id });
    expect(await run("habits.deleted.v1", {})).toEqual({ habits: [{ id: b.id, name: "Walk", when: "Deleted today" }, { id: a.id, name: "Read", when: "Deleted on Thursday 24 December" }] });
    expect((await run("habits.list.v1", {})).deleted).toBe(2);
    const { habit: again } = await run("habits.add.v1", { name: "read" });
    await refused("habits.restore.v1", { id: a.id }).toThrow("You have another habit called read now. Give that one another name first");
    await run("habits.update.v1", { id: again.id, name: "Read the news" });
    expect((await run("habits.restore.v1", { id: a.id })).habit.name).toBe("Read");
    host.clock.advance(31 * 24 * 3600_000);
    expect((await run("habits.list.v1", {})).deleted).toBe(0);
    expect(await run("habits.deleted.v1", {})).toEqual({ habits: [] });
  });
});

describe("history and lots of it", () => {
  it("answers whole weeks and the best run", async () => {
    const { id } = await add({ name: "Read", from: back(20) });
    for (const d of [15, 14, 13, 12, 2, 1]) await run("habits.tick.v1", { id, date: back(d) });
    const out = await run("habits.history.v1", { name: "read" });
    expect(out).toMatchObject({ from: "2026-09-28", to: "2026-12-24", more: false, best: { count: 4, text: "4 days in a row" }, habit: { run: { count: 2 } } });
    expect(out.days).toHaveLength(88);
    expect((await run("habits.history.v1", { id, weeks: 2 })).more).toBe(true);
    await refused("habits.history.v1", { id, weeks: 0 }).toThrow("Ask for 1 to 530 weeks.");
  });
  it("opens ten habits with five years of ticks by reading a few pages", async () => {
    const kv = host.kv, today = localDay();
    for (let h = 0; h < 10; h++) {
      kv.set(`habit:h${h}`, { v: 1, id: `h${h}`, name: `Habit ${h}`, from: "2022-01-01", created: h, plans: [], pauses: [] });
      for (let y = 2022; y <= 2026; y++) kv.set(`ticks:h${h}:${y}`, { v: 1, days: {}, skipped: [] });
      for (let d = today - (h === 0 ? 1800 : 3); d < today; d++) { const date = dateText(d); (kv.get(`ticks:h${h}:${date.slice(0, 4)}`) as { days: Record<string, number> }).days[date.slice(5).replace("-", "")] = 1; }
    }
    const before = host.calls.length, out = await run("habits.list.v1", {});
    expect(out.habits.map((h) => h.run.count)).toEqual([1800, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
    const read = host.calls.slice(before).filter((c) => c.op === "getMany").map((c) => (c.args as { keys: string[] }).keys.length);
    // This year for all ten, then only the one whose run goes further back.
    expect(read).toEqual([10, 2, 4]);
  });
  it("leaves out records that are not habits", async () => {
    host.kv.set("habit:x", "junk"); host.kv.set("habit:y", { name: 3 }); host.kv.set("order", 9);
    await add({ name: "Read" });
    expect((await run("habits.list.v1", {})).habits).toHaveLength(1);
  });
});

describe("the widget", () => {
  const widget = async () => { const w = await run("habits.widget.today.v1", {}); expect(checkWidgetData(w)).toBeNull(); return w; };
  it("lists what is due, open ones first, with a button that ticks the day it shows", async () => {
    expect(await widget()).toMatchObject({ kind: "empty", empty: { text: "No habits yet. Type your first one here." }, add: { id: "habits.add.v1", field: "name" } });
    const read = await add({ name: "Read" }), water = await add({ name: "Drink water", amount: 8, unit: "glasses" });
    await add({ name: "Piano", days: ["fri"] });
    await run("habits.tick.v1", { id: read.id });
    const w = await widget();
    expect(w).toMatchObject({ kind: "progress", progress: { value: 1, max: 2, label: "1 left today" }, glance: { text: "1 of 2" } });
    expect(w.items?.map((i) => [i.title, i.subtitle, i.badge, i.action?.label])).toEqual([["Drink water", "0 of 8 glasses", undefined, "Add 1"], ["Read", undefined, "Done", undefined]]);
    expect(w.items?.[0]?.action?.input).toEqual({ id: water.id, date: "2026-12-24", add: 1 });
    await run("habits.skip.v1", { id: water.id });
    expect((await widget()).items?.map((i) => i.badge)).toEqual(["Done", "Skipped"]);
    // Nothing is left: the folded card and the menu bar say so, not a count.
    expect(await widget()).toMatchObject({ progress: { value: 1, max: 1, label: "All done today" }, glance: { text: "All done", tint: "ok" } });
  });
  it("skips today from the row, and takes back a tick or a skip that was a mistake", async () => {
    await add({ name: "Read" }); await add({ name: "Drink water", amount: 2 });
    const press = async (a: { id: string; input?: unknown } | undefined) => run((a?.id ?? "") as "habits.skip.v1", a?.input as Actions["habits.skip.v1"]["input"]);
    const other = async (title: string) => (await widget()).items?.find((i) => i.title === title)?.more?.[0];
    const skip = await other("Read");
    expect(skip).toMatchObject({ label: "Skip today", done: "Skipped today", input: { date: "2026-12-24", skip: true } });
    expect((await press(skip)).habit.today.state).toBe("skipped");
    expect((await other("Read"))?.label).toBe("Do not skip today");
    expect((await press(skip?.undo)).habit.today.state).toBe("open");
    await run("habits.tick.v1", { name: "Read" });
    await run("habits.tick.v1", { name: "Drink water", add: 2 });
    const untick = await other("Read"), less = await other("Drink water");
    expect([untick?.label, less?.label]).toEqual(["Not done after all", "Take one away"]);
    expect((await press(untick)).habit.today).toMatchObject({ state: "open", amount: 0 });
    expect((await press(untick?.undo)).habit.today.state).toBe("done");
    expect((await press(less)).habit.today.amount).toBe(1);
  });
  it("takes back what a press really did, also from a card that had not caught up", async () => {
    await add({ name: "Read" }); await add({ name: "Drink water", amount: 8 });
    type Back = { action: string; input: unknown } | null;
    const press = async (a: { id: string; input?: unknown } | undefined) => run((a?.id ?? "") as "habits.skip.v1", a?.input as Actions["habits.skip.v1"]["input"]);
    const undo = async (u: Back) => (await run((u?.action ?? "") as "habits.skip.v1", u?.input as Actions["habits.skip.v1"]["input"])).habit.today;
    const row = async (title: string) => (await widget()).items?.find((i) => i.title === title);
    const read = await row("Read"), water = await row("Drink water");
    // Done in the app meanwhile, then skipped from the old card: the skip takes the tick away, and Undo brings it back.
    await run("habits.tick.v1", { name: "Read" });
    expect(await undo((await press(read?.more?.[0])).undo)).toMatchObject({ state: "done", amount: 1 });
    await run("habits.tick.v1", { name: "Drink water", amount: 8 });
    expect(await undo((await press(water?.more?.[0])).undo)).toMatchObject({ state: "done", amount: 8 });
    // Ticked twice: the second press changed nothing, so it has no Undo that would take the first away.
    expect((await press(read?.action)).undo).toBeNull();
    await run("habits.tick.v1", { name: "Drink water", amount: 0 });
    expect((await press({ id: "habits.tick.v1", input: { name: "Drink water", add: -1 } })).undo).toBeNull();
    // One added, two more since: Undo takes only its own one off.
    const { undo: one } = await press(water?.action);
    await run("habits.tick.v1", { name: "Drink water", add: 2 });
    expect(await undo(one)).toMatchObject({ amount: 2 });
  });
  it("ticks and counts in place, and Undo puts back exactly what was there", async () => {
    await add({ name: "Read" }); await add({ name: "Drink water", amount: 8 });
    const press = async (a: { id: string; input?: unknown } | undefined) => run((a?.id ?? "") as "habits.tick.v1", a?.input as Actions["habits.tick.v1"]["input"]);
    const button = async (title: string) => (await widget()).items?.find((i) => i.title === title)?.action;
    const read = await button("Read"), water = await button("Drink water");
    expect([read?.icon, read?.done, water?.icon, water?.done]).toEqual(["check", "Marked done", undefined, "One added"]);
    expect((await press(read)).habit.today.state).toBe("done");
    expect((await widget()).items?.[1]).toMatchObject({ title: "Read", badge: "Done" });
    expect((await press(read?.undo)).habit.today).toMatchObject({ state: "open", amount: 0 });
    await press(water);
    expect((await press(water)).habit.today.amount).toBe(2);
    expect((await press(water?.undo)).habit.today.amount).toBe(1);
  });
  it("says how long a run is, and counts nothing when all of it is skipped", async () => {
    const h = await add({ name: "Read", from: back(3) });
    for (const n of [1, 2]) await run("habits.tick.v1", { id: h.id, date: back(n) });
    expect((await widget()).items?.[0]?.subtitle).toBe("2 in a row");
    await run("habits.skip.v1", { id: h.id });
    expect(await widget()).toMatchObject({ kind: "list", subtitle: "habit, skipped", glance: { text: "Skipped" } });
  });
  it("shows the last 7 days of a habit and of all of them, by its own count of days", async () => {
    const read = await add({ name: "Read", from: back(20) }), water = await add({ name: "Drink water", amount: 8, unit: "glasses", from: back(3) });
    for (const n of [1, 2, 4, 5, 6]) await run("habits.tick.v1", { id: read.id, date: back(n) });
    await run("habits.tick.v1", { id: water.id, date: back(1), add: 8 }); await run("habits.tick.v1", { id: water.id, date: back(2), add: 3 });
    const w = await widget(), of = (title: string) => w.items?.find((i) => i.title === title);
    expect(of("Read")?.days).toEqual({ text: "5 of the last 7 days, today still open", from: "2026-12-18", marks: ["done", "done", "done", "missed", "done", "done", "today"] });
    expect(of("Drink water")).toMatchObject({ subtitle: "0 of 8", days: { text: "1 of 4 days it was due in the last 7, today still open", marks: ["off", "off", "off", "missed", "partly", "done", "today"] } });
    expect(w.days).toEqual({ text: "All habits done on 4 days of the last 7, today still open", from: "2026-12-18", marks: ["done", "done", "done", "missed", "partly", "done", "today"] });
  });
  it("has no days to show a new person, nor for a habit nobody has done yet", async () => {
    await add({ name: "Read" }); await add({ name: "Walk", from: back(5) });
    const w = await widget();
    expect([w.days, ...(w.items ?? []).map((i) => i.days)]).toEqual([undefined, undefined, undefined]);
  });
  it("says so when nothing is due", async () => {
    await add({ name: "Piano", days: ["fri"] });
    expect(await widget()).toMatchObject({ kind: "empty", empty: { text: "Nothing is due today." } });
  });
  it("is told of a change at once, and a tick does not depend on it", async () => {
    const seen: unknown[] = [];
    const ctx = { ...host.ctx, widgets: { update: async (_w: string, data: unknown) => { seen.push(data); throw new Error("not now"); } } };
    await run("habits.add.v1", { name: "Read" }, ctx);
    expect(seen).toMatchObject([{ kind: "progress", progress: { value: 0, max: 1 } }]);
  });
  it("ships a preview Mini can draw", () => { for (const w of manifest.widgets) expect(checkWidgetData(w.preview), w.id).toBeNull(); });
});

describe("the launcher", () => {
  async function screen() {
    const s = await run("habits.launcher.tick.v1", {});
    expect(checkLauncherScreen(s)).toBeNull();
    const items: LauncherItem[] = s.screen === "list" && "sections" in s ? s.sections.flatMap((x) => x.items) : [];
    for (const a of items.flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
    return items;
  }
  it("finds a habit for the search, and Return opens it instead of ticking it", async () => {
    await add({ name: "Read" });
    expect(launcherSearchOf(manifest)?.action).toBe("habits.launcher.find.v1");
    const s = await run("habits.launcher.find.v1", { query: "read" });
    expect(checkLauncherScreen(s)).toBeNull();
    expect(s).toMatchObject({ items: [{ title: "Read", actions: [{ do: "open", view: "main" }, { do: "run", title: "Tick" }, { title: "Skip today" }] }] });
  });
  it("offers a list whose first action ticks and asks again, and adding with a name", async () => {
    const commands = launcherCommandsOf(manifest);
    expect(commands.map((c) => [c.id, c.mode, c.action, c.arguments?.[0]?.name])).toEqual([["tick", "screen", "habits.launcher.tick.v1", undefined], ["add", "run", "habits.add.v1", "name"]]);
    expect(await screen()).toEqual([]);
    await add({ name: "Read" }); await add({ name: "Drink water", amount: 8 }); await add({ name: "Piano", days: ["fri"] });
    const press = async (row: number, title: string) => {
      const a = (await screen())[row]?.actions?.find((x) => x.title === title);
      if (a?.do !== "run") throw new Error(`no ${title}`);
      expect(a.after).toBe("refresh");
      await run(a.action as "habits.tick.v1", a.input as Actions["habits.tick.v1"]["input"]);
      return (await screen()).map((i) => [i.title, i.tags?.[0]?.text, i.actions?.[0]?.title]);
    };
    expect(await press(0, "Tick")).toEqual([["Read", "Done", "Untick"], ["Drink water", undefined, "Add one"], ["Piano", undefined, "Tick"]]);
    expect((await press(1, "Add one"))[1]).toEqual(["Drink water", undefined, "Add one"]);
    expect((await screen())[1]?.subtitle).toBe("1 of 8");
    expect((await press(1, "Skip today"))[1]?.[1]).toBe("Skipped");
    expect((await press(1, "Do not skip today"))[1]?.[1]).toBeUndefined();
    expect((await press(0, "Untick"))[0]?.[2]).toBe("Tick");
  });
});

describe("the manifest", () => {
  it("names every action the worker has, says when to use it, and asks for no more than it needs", () => {
    expect(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort()).toEqual(Object.keys(worker).sort());
    for (const a of manifest.actions) {
      expect(a.description.length, a.id).toBeGreaterThan(20);
      if ("preview" in a) expect(checkActionPreview(a.preview, a.input), a.id).toMatchObject({ ok: true });
    }
    expect(manifest.capabilities.map((c) => c.id)).toEqual(["storage.kv", "schedule", "notify", "actions.invoke"]);
    // It may ask two things of other apps, both of which only read.
    expect(manifest.capabilities.find((c) => c.id === "actions.invoke")).toMatchObject({ actions: [...Object.values(ASKS).map((a) => a.action), "schedule.event.create.v1"] });
  });
});

describe("habits.linked.items.v1", () => {
  const PERSON = { kind: "app", appId: "dev.mini.platform" }, AT = { account: "acc", org: "org", workspace: "w1" }, ROOM = "collab/v1/t/w:acc/org/w1/together";
  const ask = (input: Actions["habits.linked.items.v1"]["input"], actor: object = PERSON, context: object = host.ctx.context) => run("habits.linked.items.v1", input, { ...host.ctx, actor, task: undefined, context } as never);
  const READ = { name: "Read a page", every: "day", days: [], times: 0, amount: 1, unit: "" };
  const put = (id: string, value: unknown, more: object = {}) => host.kv.set(`${ROOM}/e/${id}`, { value, seq: 1, by: "asha", at: 1, ...more });
  const kept = (id: string, habit: object, more: object = {}) => { host.kv.set(`${ROOM}/meta`, { seq: 1 }); put(`h:${id}`, habit, more); put(`m:${id}:t1:asha`, { name: "Asha", since: "2026-12-01", done: [] }); };

  it("names habits by their key or by words, with how often and never how it goes", async () => {
    const { id } = await add({ name: "Read", times: 3, amount: 20, unit: "pages" }), walk = await add({ name: "Walk" });
    const row = { key: `mine:${id}`, title: "Read", kind: "Habit", detail: "3 times a week" };
    expect(await ask({ keys: [`mine:${id}`, id, "mine:gone"] })).toEqual({ items: [row] });
    expect(await ask({ query: "read" }, { kind: "agent" })).toEqual({ items: [row] });
    await run("habits.update.v1", { id: walk.id, stopped: true });
    expect((await ask({ query: "walk" })).items).toMatchObject([{ detail: "Stopped" }]);
    await run("habits.delete.v1", { id });
    expect(await ask({ keys: [`mine:${id}`] })).toEqual({ items: [] });
  });
  it("names one that people keep together where it is asked, and nobody who keeps it", async () => {
    kept("r1", READ); kept("r2", { ...READ, name: "Read later" }, { tomb: true });
    const row = { key: "r1", title: "Read a page", kind: "Habit", detail: "Every day, kept together" };
    expect(await ask({ keys: ["r1", "r2", "mine:r1"] }, PERSON, AT)).toEqual({ items: [row] });
    expect(await ask({ query: "read" }, PERSON, AT)).toEqual({ items: [row] });
    for (const elsewhere of [{ workspace: "w1" }, { ...AT, workspace: "w2" }, { ...AT, project: "p1" }]) expect(await ask({ keys: ["r1"] }, PERSON, elsewhere)).toEqual({ items: [] });
    host.kv.set(`${ROOM}/access-removed`, true);
    expect(await ask({ keys: ["r1"] }, PERSON, AT)).toEqual({ items: [] });
  });
  it("tells an assistant of none that people keep together, by words or by its key", async () => {
    const { id } = await add({ name: "Read" });
    kept("r1", READ);
    for (const [actor, more] of [[{ kind: "agent" }, {}], [{ kind: "external", agentId: "a", name: "x" }, {}], [{ kind: "agent" }, { unattended: true }], [PERSON, { unattended: true }]] as const) {
      expect((await ask({ query: "read", ...more }, actor, AT)).items.map((i) => i.key)).toEqual([`mine:${id}`]);
      expect(await ask({ keys: ["r1"], ...more }, actor, AT)).toEqual({ items: [] });
    }
  });
  it("finds one that the person keeps too once, as theirs", async () => {
    const { id } = await add({ name: "Read a page" });
    kept("r1", READ);
    host.kv.set("together", { v: 1, tag: "t9", list: [{ habit: id, place: "w:acc/org/w1", id: "r1", since: "2026-12-01", made: false }] });
    expect((await ask({ query: "read" }, PERSON, AT)).items.map((i) => i.key)).toEqual([`mine:${id}`]);
    expect((await ask({ keys: ["r1"] }, PERSON, AT)).items.map((i) => i.key)).toEqual(["r1"]);
  });
  it("refuses another app", async () => { await expect(ask({ query: "read" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});
