import { checkWidgetData } from "@mini/sdk";
import { createTestHost } from "@mini/sdk/testing";
import type { WorkerCtx } from "@mini/sdk/worker";
import { checkActionPreview } from "@mini/types/actionPreview";
import { checkLauncherScreen, launcherActionAllowed, launcherCommandsOf, launcherSearchOf, type LauncherAction, type LauncherItem } from "@mini/types/launcher";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { addDays } from "../src/days";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

const NOW = new Date(2026, 11, 24, 10, 0);
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: NOW }); restore = host.clock.install(); });
afterEach(() => restore());

/** Runs an action as the host does and holds its answer to the manifest. */
async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  const schema = manifest.actions.find((a) => a.id === action)?.output;
  if (!action.includes("widget") && !action.includes("launcher")) expect(misfit(out, (schema ?? {}) as Schema), action).toBeNull();
  return out;
}
const undo = (u: { action: string; input: Record<string, unknown> } | null | undefined) => host.run(worker, u?.action ?? "", u?.input);
const add = async (name: string, rhythm = "3 months", x: Partial<Actions["chores.add.v1"]["input"]> = {}) => (await run("chores.add.v1", { name, rhythm, ...x })).chore;
const names = async () => (await run("chores.list.v1", {})).chores.map((c) => c.name);

describe("the manifest", () => {
  it("describes exactly the actions the worker has, with previews that hold", () => {
    expect(manifest.actions.filter((a) => a.handler === "worker").map((a) => a.id).sort()).toEqual(Object.keys(worker).sort());
    for (const a of manifest.actions) {
      if (a.sideEffect === "none") continue;
      expect(checkActionPreview((a as { preview?: unknown }).preview, a.input), a.id).toMatchObject({ ok: true });
    }
    expect(launcherCommandsOf(manifest).map((c) => c.id)).toEqual(["done", "add"]);
  });
});

describe("adding", () => {
  it("adds a chore that was done, and one nobody knows about", async () => {
    expect(await add("Change the water filter", "every 3 months", { lastDone: "2026-11-02", place: "Kitchen" })).toMatchObject({ rhythm: "every 3 months", last: "last done 2 Nov", when: "due 2 Feb", place: "Kitchen" });
    expect(await add("Service the car", "1 year", { lastDone: "unknown" })).toMatchObject({ status: "due", when: "not done yet" });
    expect(await run("chores.list.v1", {})).toMatchObject({ summary: "1 due", due: 1, soon: 0, places: ["Kitchen"], deleted: 0 });
  });
  it("refuses with a sentence that says what to do", async () => {
    await add("Wash the car");
    await expect(add("wash the CAR")).rejects.toThrow("You already have a chore called “wash the CAR”.");
    await expect(add("")).rejects.toThrow("Give the chore a name");
    await expect(add("X", "now and then")).rejects.toThrow("Say how often");
    await expect(add("X", "1 week", { lastDone: "2026-12-25" })).rejects.toThrow("has not come yet");
    await expect(host.run(worker, "chores.add.v1", {})).rejects.toThrow("Give the chore a name");
  });
  it("takes every choice the launcher offers", async () => {
    const [, rhythm, lastDone] = manifest.launcher.commands[1]?.arguments ?? [];
    for (const r of rhythm?.options ?? []) for (const l of lastDone?.options ?? []) await add(`${r.value} ${l.value}`, r.value, { lastDone: l.value });
    expect(await names()).toHaveLength(24);
  });
  it("adds several at once, skips what is there, and takes them away again", async () => {
    await add("Wash the car");
    const r = await run("chores.addmany.v1", { chores: [{ name: "Wash the car", rhythm: "1 month" }, { name: "Check the oil", rhythm: "1 month" }, { name: "Mow the lawn", rhythm: "2 weeks", months: [4, 5] }] });
    expect(r.added.map((c) => c.name)).toEqual(["Check the oil", "Mow the lawn"]);
    expect(r.skipped).toEqual(["Wash the car"]);
    await undo(r.undo);
    expect(await names()).toEqual(["Wash the car"]);
    await expect(run("chores.addmany.v1", { chores: [] })).rejects.toThrow("from 1 to 50");
    await expect(run("chores.addmany.v1", { chores: [{ name: "Fine", rhythm: "1 week" }, { name: "Bad", rhythm: "?" }] })).rejects.toThrow("Say how often");
    expect(await names()).toEqual(["Wash the car"]);
  });
  it("stops at 300 chores", async () => {
    for (let i = 0; i < 6; i++) await run("chores.addmany.v1", { chores: Array.from({ length: 50 }, (_, n) => ({ name: `Chore ${i}-${n}`, rhythm: "1 week" })) });
    await expect(add("One more")).rejects.toThrow("at most 300");
    expect((await run("chores.list.v1", {})).chores).toHaveLength(300);
  });
});

describe("done", () => {
  it("records today once, by name, and takes it back", async () => {
    await add("Change the water filter");
    const first = await run("chores.done.v1", { name: "water filter" });
    expect(first).toMatchObject({ already: false, date: "2026-12-24", chore: { times: 1, when: "due 24 Mar", doneToday: true } });
    const second = await run("chores.done.v1", { name: "water filter" });
    expect(second).toMatchObject({ already: true, chore: { times: 1 } });
    expect(second.undo).toBeNull();
    await undo(first.undo);
    expect((await run("chores.last.v1", { name: "water filter" })).total).toBe(0);
  });
  it("records two presses in the same moment once", async () => {
    const { id } = await add("Wash the car");
    await Promise.all([run("chores.done.v1", { id }), run("chores.done.v1", { id }), run("chores.done.v1", { id, date: "2026-12-01" })]);
    expect((await run("chores.last.v1", { id })).history.map((e) => e.date)).toEqual(["2026-12-24", "2026-12-01"]);
  });
  it("takes a day before today with a note, and refuses one that has not come", async () => {
    const { id } = await add("Check the oil");
    await run("chores.done.v1", { id, date: "2026-12-20", note: " Topped up  half a litre " });
    expect(await run("chores.last.v1", { id })).toMatchObject({ answer: "“Check the oil” was last done on 20 Dec, 4 days ago. It is due on 20 Mar.", history: [{ date: "2026-12-20", note: "Topped up half a litre" }], total: 1 });
    await expect(run("chores.done.v1", { id, date: "2027-01-01" })).rejects.toThrow("has not come yet");
    await expect(run("chores.done.v1", { id, note: "x".repeat(301) })).rejects.toThrow("at most 300");
    await expect(run("chores.done.v1", { id: "nope" })).rejects.toThrow("not there any more");
    await expect(run("chores.done.v1", {})).rejects.toThrow("Say which chore");
  });
  it("goes by the person's own day, also just after midnight", async () => {
    const { id } = await add("Water the plants", "1 day");
    host.clock.set(new Date(2026, 11, 24, 23, 59));
    await run("chores.done.v1", { id });
    host.clock.set(new Date(2026, 11, 25, 0, 1));
    expect((await run("chores.done.v1", { id })).already).toBe(false);
    expect((await run("chores.last.v1", { id })).total).toBe(2);
  });
  it("stays put off when the undo puts a corrected day back, whichever day was the last one meanwhile", async () => {
    const { id } = await add("Descale the kettle", "1 month", { lastDone: "2026-12-20" });
    await run("chores.done.v1", { id, date: "2026-12-22" });
    await run("chores.putoff.v1", { id, to: "2027-02-10" });
    const row = async () => (await run("chores.last.v1", { id })).chore, before = await row();
    expect(before.when).toBe("put off to 10 Feb");
    const moved = await run("chores.entry.update.v1", { id, date: "2026-12-22", to: "2026-12-18" }), then = await row();
    expect(then.when).toBe("put off to 10 Feb");
    const back = await run("chores.entry.update.v1", moved.undo?.input as never);
    expect(await row()).toEqual(before);
    const again = await run("chores.entry.update.v1", back.undo?.input as never);
    expect(await row()).toEqual(then);
    await undo(again.undo);
    expect(await row()).toEqual(before);
  });
  it("takes back a note that was added to a day marked before, and leaves the day", async () => {
    const { id } = await add("Descale the kettle", "1 month");
    await run("chores.done.v1", { id, date: "2026-12-24" });
    const noted = await run("chores.done.v1", { id, date: "2026-12-24", note: "with vinegar" });
    expect(noted.already).toBe(true);
    await undo(noted.undo);
    expect((await run("chores.last.v1", { id })).history).toEqual([{ date: "2026-12-24" }]);
    expect((await run("chores.done.v1", { id, date: "2026-12-24" })).undo).toBeNull();
  });
  it("leaves a note alone that was written after the correction that is taken back", async () => {
    const { id } = await add("Service the car", "1 year", { lastDone: "2026-05-01" });
    const moved = await run("chores.entry.update.v1", { id, date: "2026-05-01", to: "2026-06-01" });
    const noted = await run("chores.entry.update.v1", { id, date: "2026-06-01", note: "48,200 km" });
    await undo(moved.undo);
    expect((await run("chores.last.v1", { id })).history).toEqual([{ date: "2026-05-01", note: "48,200 km" }]);
    await run("chores.entry.update.v1", { id, date: "2026-05-01", to: "2026-06-01", note: "48,250 km, new tyres" });
    await expect(undo(noted.undo)).rejects.toThrow("What you wrote for “Service the car” was changed again since, so it was left as it is.");
    expect((await run("chores.last.v1", { id })).history).toEqual([{ date: "2026-06-01", note: "48,250 km, new tyres" }]);
  });
  it("corrects and removes an entry, each with a way back", async () => {
    const { id } = await add("Service the car", "1 year", { lastDone: "2026-05-01" });
    await run("chores.entry.update.v1", { id, date: "2026-05-01", note: "48,200 km" });
    const moved = await run("chores.entry.update.v1", { id, date: "2026-05-01", to: "2026-06-01" });
    expect(moved.chore.due).toBe("2027-06-01");
    const gone = await run("chores.entry.remove.v1", { id, date: "2026-06-01" });
    expect(gone.chore.when).toBe("not done yet");
    await undo(gone.undo);
    await undo(moved.undo);
    expect((await run("chores.last.v1", { id })).history).toEqual([{ date: "2026-05-01", note: "48,200 km" }]);
    await expect(run("chores.entry.remove.v1", { id, date: "2020-01-01" })).rejects.toThrow("not marked done on that day");
  });
});

describe("changing", () => {
  it("puts off by a few days, a week, a month or to a date, and back", async () => {
    const { id } = await add("Descale the kettle", "2 months", { lastDone: "2026-10-01" });
    const week = await run("chores.putoff.v1", { id, by: "week" });
    expect(week.chore.when).toBe("put off to 31 Dec");
    const date = await run("chores.putoff.v1", { name: "kettle", to: "2027-01-12" });
    expect(date.chore.when).toBe("put off to 12 Jan");
    await undo(date.undo);
    expect((await run("chores.last.v1", { id })).chore.when).toBe("put off to 31 Dec");
    await undo(week.undo);
    expect((await run("chores.last.v1", { id })).chore.when).toBe("due 3 weeks ago");
    await expect(run("chores.putoff.v1", { id })).rejects.toThrow("Say how long");
    await expect(run("chores.putoff.v1", { id, to: "2026-12-24" })).rejects.toThrow("a day after today");
  });
  it("changes only what is given and can be changed back, pausing included", async () => {
    const { id } = await add("Clean the oven", "3 months", { place: "Kitchen", notes: "Use the paste" });
    await add("Clean the fridge");
    const r = await run("chores.update.v1", { id, rhythm: "6 months", place: "", months: [1, 6] });
    expect(r.chore).toMatchObject({ rhythm: "every 6 months", notes: "Use the paste", season: "January and June" });
    expect(r.chore.place).toBeUndefined();
    await undo(r.undo);
    expect((await run("chores.last.v1", { id })).chore).toMatchObject({ rhythm: "every 3 months", place: "Kitchen" });
    const paused = await run("chores.update.v1", { id, paused: true });
    expect(paused.chore.status).toBe("paused");
    await undo(paused.undo);
    expect((await run("chores.last.v1", { id })).chore.status).toBe("due");
    await expect(run("chores.update.v1", { id, name: "clean the FRIDGE" })).rejects.toThrow("already have a chore");
    expect((await run("chores.update.v1", { id, name: "Clean the OVEN" })).chore.name).toBe("Clean the OVEN");
  });
  it("deletes with its history, lists it, and brings it back", async () => {
    const { id } = await add("Turn the mattress", "6 months", { lastDone: "2026-08-01" });
    const r = await run("chores.delete.v1", { name: "mattress" });
    expect(await names()).toEqual([]);
    expect((await run("chores.list.v1", {})).deleted).toBe(1);
    expect((await run("chores.deleted.v1", {})).chores).toEqual([{ id, name: "Turn the mattress", when: "deleted today" }]);
    await undo(r.undo);
    expect((await run("chores.last.v1", { id })).history).toEqual([{ date: "2026-08-01" }]);
    expect((await run("chores.deleted.v1", {})).chores).toEqual([]);
    await run("chores.delete.v1", { id });
    expect((await run("chores.restore.v1", { name: "mattress" })).restored).toEqual([{ id, name: "Turn the mattress" }]);
    await expect(run("chores.restore.v1", { id })).rejects.toThrow("not there any more");
  });
  it("keeps a time it was marked done while it was being deleted", async () => {
    const { id } = await add("Turn the mattress", "6 months", { lastDone: "2026-08-01" });
    let once = false;
    const ctx = { ...host.ctx, cap: async (cap: string, op: string, args: unknown) => {
      // The other window's tick lands after this one has read the chores, and before it moves this one.
      if (!once && op === "compareExchangeMany") { once = true; await run("chores.done.v1", { id }); }
      return host.ctx.cap(cap, op, args);
    } } as WorkerCtx;
    await worker["chores.delete.v1"]({ id }, ctx);
    await run("chores.restore.v1", { id });
    expect((await run("chores.last.v1", { id })).history).toEqual([{ date: "2026-12-24" }, { date: "2026-08-01" }]);
  });
  it("lets go of deleted chores after 30 days", async () => {
    await run("chores.delete.v1", { id: (await add("Old")).id });
    host.clock.advance(31 * 86_400_000);
    await run("chores.delete.v1", { id: (await add("New")).id });
    expect((await run("chores.deleted.v1", {})).chores.map((c) => c.name)).toEqual(["New"]);
  });
});

describe("looking", () => {
  beforeEach(async () => {
    await add("Wash the bed sheets", "2 weeks", { lastDone: "2026-12-07", place: "Home" });
    await add("Back up the laptop", "1 week", { lastDone: "2026-12-18", place: "Devices" });
    await add("Service the boiler", "1 year", { lastDone: "2026-11-01", place: "home", notes: "Call the usual number" });
  });
  it("lists what is due, soon, or in one place", async () => {
    const list = async (i: Actions["chores.list.v1"]["input"]) => (await run("chores.list.v1", i)).chores.map((c) => c.name);
    expect(await list({ filter: "due" })).toEqual(["Wash the bed sheets"]);
    expect(await list({ filter: "soon" })).toEqual(["Wash the bed sheets", "Back up the laptop"]);
    expect(await list({ place: "HOME" })).toEqual(["Wash the bed sheets", "Service the boiler"]);
    expect((await run("chores.list.v1", {})).places).toHaveLength(2);
  });
  it("leaves out stored values it cannot read", async () => {
    host.kv.set("chore:junk", { hello: 1 });
    host.kv.set("chore:null", null);
    host.kv.set("gone:junk", 7);
    expect(await names()).toHaveLength(3);
    expect((await run("chores.deleted.v1", {})).chores).toEqual([]);
  });
  it("gives a widget Mini can draw, whatever there is", async () => {
    const w = await run("chores.widget.due.v1", {});
    expect(checkWidgetData(w)).toBeNull();
    expect(w).toMatchObject({ kind: "list", subtitle: "due or soon", glance: { text: "1 due" }, items: [{ title: "Wash the bed sheets", subtitle: "Overdue 3 days" }, { subtitle: "Due tomorrow" }] });
    const tick = w.items?.[0]?.action;
    expect(tick).toMatchObject({ id: "chores.done.v1", icon: "check", done: "Marked done" });
    await host.run(worker, tick?.id ?? "", tick?.input);
    expect((await run("chores.widget.due.v1", {})).items?.map((i) => i.title)).not.toContain("Wash the bed sheets");
    await host.run(worker, tick?.undo?.id ?? "", tick?.undo?.input);
    expect(await run("chores.widget.due.v1", {})).toEqual(w);
    await run("chores.done.v1", { name: "sheets" });
    await run("chores.done.v1", { name: "laptop" });
    const calm = await run("chores.widget.due.v1", {});
    expect(checkWidgetData(calm)).toBeNull();
    expect(calm).toMatchObject({ kind: "empty", empty: { text: "Nothing due. Next: Back up the laptop, in 7 days" }, glance: { text: "Nothing due" } });
    for (const w2 of manifest.widgets) expect(checkWidgetData(w2.preview)).toBeNull();
    for (const c of (await run("chores.list.v1", {})).chores) await run("chores.delete.v1", { id: c.id });
    const none = await run("chores.widget.due.v1", {});
    expect(checkWidgetData(none)).toBeNull();
    expect(none.empty?.text).toContain("No chores yet");
  });
  it("puts a chore off a day or a week from its row, from its own day when that is ahead, and takes it back", async () => {
    await add("Water the plants", "1 day", { lastDone: "2026-12-20" });
    await add("Clean the oven", "1 month", { lastDone: "2026-11-26" });
    const before = await run("chores.widget.due.v1", {});
    const row = (title: string) => before.items?.find((i) => i.title === title);
    expect(row("Water the plants")?.more?.map((a) => [a.label, a.hint, a.input])).toMatchObject([["Put off a day", "Fri 25 Dec", { to: "2026-12-25" }], ["Put off a week", "Thu 31 Dec", { to: "2026-12-31" }]]);
    expect(row("Clean the oven")?.more?.[0]?.input).toMatchObject({ to: "2026-12-27" });
    for (const [n, due] of [[0, "2026-12-25"], [1, "2026-12-31"]] as const) {
      const a = row("Water the plants")?.more?.[n];
      const out = await host.run(worker, a?.id ?? "", a?.input) as { chore: { due: string }; undo: { action: string; input: Record<string, unknown> } };
      expect(out.chore.due).toBe(due);
      await undo(out.undo);
      expect(await run("chores.widget.due.v1", {})).toEqual(before);
    }
  });
  it("puts a chore that was put off before back to the day it had, also when that day is past", async () => {
    const { id } = await add("Air the beds", "1 week", { lastDone: "2026-12-01" });
    await run("chores.putoff.v1", { id, to: "2026-12-25" });
    host.clock.set(new Date(2026, 11, 26, 9, 0));
    const before = await run("chores.widget.due.v1", {}), row = before.items?.find((i) => i.id === id);
    expect(row?.subtitle).toBe("Overdue 1 day");
    const out = await host.run(worker, row?.more?.[0]?.id ?? "", row?.more?.[0]?.input) as Actions["chores.putoff.v1"]["output"];
    expect(out.chore.when).toBe("put off to 27 Dec");
    await undo(out.undo);
    expect(await run("chores.widget.due.v1", {})).toEqual(before);
    // Put off to another day since: the old Undo leaves that alone.
    const again = await run("chores.putoff.v1", { id, to: "2026-12-28" });
    await run("chores.putoff.v1", { id, to: "2026-12-30" });
    await expect(undo(again.undo)).rejects.toThrow("changed since");
    expect((await run("chores.last.v1", { id })).chore.due).toBe("2026-12-30");
  });
  it("does nothing twice: a second press on the same card neither puts off again nor takes away what was there", async () => {
    const { id } = await add("Air the beds", "1 week", { lastDone: "2026-12-01" });
    const row = (await run("chores.widget.due.v1", {})).items?.find((i) => i.id === id), week = row?.more?.[1];
    await host.run(worker, week?.id ?? "", week?.input);
    const twice = await host.run(worker, week?.id ?? "", week?.input) as Actions["chores.putoff.v1"]["output"];
    expect([twice.chore.due, twice.undo]).toEqual(["2026-12-31", null]);
    // Marked done in the app with a note, then again on a card that had not caught up: that press has nothing to undo.
    await run("chores.done.v1", { id, note: "Both mattresses" });
    expect((await host.run(worker, row?.action?.id ?? "", row?.action?.input) as { undo: unknown }).undo).toBeNull();
  });
  it("counts the rows a full widget leaves out", async () => {
    for (let i = 0; i < 15; i++) await add(`Chore ${i}`);
    expect(await run("chores.widget.due.v1", {})).toMatchObject({ value: 17, footer: { text: "All chores" } });
  });
  it("finds a chore for the launcher's search, and Return opens it instead of marking it done", async () => {
    await add("Wash the car");
    expect(launcherSearchOf(manifest)?.action).toBe("chores.launcher.find.v1");
    const s = await run("chores.launcher.find.v1", { query: "car" });
    expect(checkLauncherScreen(s)).toBeNull();
    expect((s.screen === "list" && "sections" in s ? (s.sections ?? []) : []).flatMap((x) => x.items).find((i) => i.title === "Wash the car")?.actions).toMatchObject([{ do: "open", view: "main" }, { title: "Mark done today" }, { title: "Put off a week" }]);
  });
  it("gives the launcher a screen, due first, whose first action marks it done and asks again", async () => {
    const screen = async () => {
      const s = await run("chores.launcher.done.v1", {});
      expect(checkLauncherScreen(s)).toBeNull();
      const sections = "sections" in s ? s.sections : [];
      for (const a of sections.flatMap((x) => x.items).flatMap((i: LauncherItem): LauncherAction[] => i.actions ?? [])) expect(launcherActionAllowed(manifest, a), a.title).toBe(true);
      return sections;
    };
    const [due] = await screen();
    expect(due).toMatchObject({ title: "Due", items: [{ title: "Wash the bed sheets", subtitle: "Due 3 days ago · every 2 weeks", actions: [{ do: "run", action: "chores.done.v1", after: "refresh" }, { do: "open" }, { action: "chores.putoff.v1" }] }] });
    const first = due?.items[0]?.actions?.[0];
    if (first?.do === "run") await host.run(worker, first.action, first.input);
    const after = await screen();
    expect(after.map((s) => s.title)).toEqual(["Soon", "Later"]);
    expect(after[1]?.items[0]?.actions?.[0]?.do).toBe("open");
    for (const c of (await run("chores.list.v1", {})).chores) await run("chores.delete.v1", { id: c.id });
    expect(await screen()).toEqual([]);
  });
  it("answers quickly with years of history", async () => {
    const log = Array.from({ length: 3650 }, (_, i) => addDays("2016-12-24", i));
    for (let i = 0; i < 40; i++) host.kv.set(`chore:big${i}`, { v: 1, id: `big${i}`, name: `Big ${i}`, every: 1, unit: i < 8 ? "day" : "month", log: i < 8 ? log : log.slice(-120), logNotes: {} });
    const at = performance.now();
    expect((await run("chores.widget.due.v1", {})).kind).toBe("list");
    expect(performance.now() - at).toBeLessThan(500);
  });
});

describe("chores.linked.items.v1", () => {
  const ask = (input: Actions["chores.linked.items.v1"]["input"], actor: WorkerCtx["actor"]) => host.run(worker, "chores.linked.items.v1", input, { actor });
  const PERSON = { kind: "app", appId: "dev.mini.platform" } as const;
  it("names chores by their key or by words, with when they are due, and leaves out one that is gone", async () => {
    const { id } = await add("Change the water filter", "every 3 months", { lastDone: "2026-11-02", notes: "Under the sink" });
    await add("Wash the car");
    const row = { key: `mine:${id}`, title: "Change the water filter", kind: "Chore", detail: "Due 2 Feb", state: { label: "Later" }, facts: [{ label: "How often", value: "Every 3 months" }] };
    expect(await ask({ keys: [`mine:${id}`, id, "mine:gone"] }, PERSON)).toEqual({ items: [row] });
    expect(await ask({ query: "filter" }, { kind: "agent", runId: "r1", appId: "dev.mini.agent" })).toEqual({ items: [row] });
    await run("chores.delete.v1", { id });
    expect(await ask({ keys: [`mine:${id}`] }, PERSON)).toEqual({ items: [] });
  });
  it("refuses another app", async () => { await expect(ask({ query: "filter" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});

describe("how often in a year", () => {
  it("counts every chore in one read, paused ones too, and answers for one by its name", async () => {
    const mop = await add("Mop", "2 weeks", { lastDone: "2026-11-02" }), filter = await add("Change the water filter", "6 months", { lastDone: "2025-05-01" });
    for (const date of ["2026-11-16", "2026-11-30", "2026-12-14"]) await run("chores.done.v1", { id: mop.id, date });
    await run("chores.update.v1", { id: filter.id, paused: true });
    await add("Sweep the attic", "1 year");
    const y = await run("chores.year.v1", {});
    expect(y).toMatchObject({ year: 2026, years: [2026, 2025], times: 4, answer: "Done 4 times in 2026.", chores: [{ id: mop.id, times: 4, usually: "every 2 weeks", rhythm: "every 2 weeks" }] });
    expect(y.without.map((c) => c.name)).toEqual(["Change the water filter", "Sweep the attic"]);
    expect(await run("chores.year.v1", { year: 2025 })).toMatchObject({ times: 1, chores: [{ id: filter.id, paused: true }] });
    expect((await run("chores.year.v1", { name: "water filter", year: 2026 })).answer).toBe("“Change the water filter” has no dates in 2026.");
    expect((await run("chores.year.v1", { id: mop.id })).answer).toBe("“Mop” was done 4 times in 2026, usually every 2 weeks.");
  });
  it("refuses a chore that is not there and a year that is none", async () => {
    await expect(run("chores.year.v1", { name: "Mop" })).rejects.toThrow("There are no chores yet");
    await add("Mop");
    await expect(run("chores.year.v1", { id: "gone" })).rejects.toThrow("not there any more");
    await expect(run("chores.year.v1", { year: 26 })).rejects.toThrow("four digits");
  });
});

it("a list asked for by a word it does not know is refused, not answered with what is due", async () => {
  await add("Descale the kettle");
  await expect(run("chores.list.v1", { filter: "later" as never })).rejects.toMatchObject({ code: "invalid_input", message: "“filter” is due, soon or all." });
  // Left out, empty or null, it is everything.
  for (const filter of [undefined, null, "", "all"]) expect((await run("chores.list.v1", { filter: filter as never })).chores, String(filter)).toHaveLength(1);
});
