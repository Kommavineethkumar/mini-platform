// A round that keeps its day of the week or the month, whenever it was done.
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { weeksAhead } from "../src/ahead";
import { type Chore, markDone, newChore, nextDue, parseRhythm, readChore, rhythmKept, rowOf, withFields } from "../src/core";
import { addDays, daysBetween, weekdayNumber } from "../src/days";
import { firstOn, nextOn } from "../src/fixed";
import { doneId, entryProblem, factsId, factsOf, type FactsValue, readShared, turnId } from "../src/shared";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

/** A Thursday. */
const TODAY = "2026-12-24";
const chore = (rhythm: string, x: object = {}): Chore => newChore("c1", { name: "Bins", rhythm, ...x }, TODAY);
const dueAfter = (rhythm: string, lastDone: string, today = lastDone) => nextDue(newChore("c1", { name: "Bins", rhythm, lastDone }, today), today);

describe("every Monday", () => {
  it("is due on Monday whatever day it was done", () => {
    // Monday 21 December, and the days round it.
    expect(["2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-24", "2026-12-25"].map((d) => dueAfter("every Monday", d))).toEqual(["2026-12-28", "2026-12-28", "2026-12-28", "2026-12-28", "2026-12-28", "2026-12-28"]);
    // From Saturday on, it was next Monday's that was done early.
    expect(["2026-12-26", "2026-12-27"].map((d) => dueAfter("every Monday", d))).toEqual(["2027-01-04", "2027-01-04"]);
  });
  it("is first due on the Monday to come when nobody knows when it was done, and late after it", () => {
    const c = chore("every Monday");
    expect(rowOf(c, TODAY)).toMatchObject({ rhythm: "every Monday", onDay: "Monday", status: "later", due: "2026-12-28", when: "due in 4 days" });
    expect(rowOf(c, "2026-12-30")).toMatchObject({ status: "due", when: "due 2 days ago" });
  });
  it("skipped weeks are one time to catch up on, and then it is Monday again", () => {
    const c = newChore("c1", { name: "Bins", rhythm: "every Monday", lastDone: "2026-11-30" }, TODAY);
    expect(rowOf(c, TODAY)).toMatchObject({ due: "2026-12-07", status: "due" });
    expect(nextDue(markDone(c, TODAY).chore, TODAY)).toBe("2026-12-28");
  });
  it("put off once, it comes back to its day", () => {
    const c: Chore = { ...newChore("c1", { name: "Bins", rhythm: "every Monday", lastDone: "2026-12-14" }, TODAY), putOff: { to: "2026-12-26", from: "2026-12-14" } };
    expect(nextDue(c, TODAY)).toBe("2026-12-26");
    expect(nextDue(markDone(c, "2026-12-24").chore, TODAY)).toBe("2026-12-28");
  });
});

it("every 2 weeks goes by the week it was done in", () => {
  expect(["2026-12-21", "2026-12-23", "2026-12-24"].map((d) => dueAfter("every 2 weeks on Monday", d))).toEqual(["2027-01-04", "2027-01-04", "2027-01-04"]);
  expect(dueAfter("every 2 weeks on Monday", "2026-12-27")).toBe("2027-01-11");
});

describe("a day of the month", () => {
  it("stays through short months, and is the last day where a month has no such day", () => {
    let c = newChore("c1", { name: "Rent", rhythm: "every month on the 31st", lastDone: "2027-01-31" }, "2027-01-31");
    const due: (string | null)[] = [];
    for (let i = 0; i < 4; i++) { const d = nextDue(c, "2027-01-31") as string; due.push(d); c = markDone(c, d).chore; }
    expect(due).toEqual(["2027-02-28", "2027-03-31", "2027-04-30", "2027-05-31"]);
    expect(rowOf(c, "2027-06-01").rhythm).toBe("every month on the last day");
  });
  it("takes a few days early for the one to come, and late for the one before", () => {
    expect([dueAfter("every month on the 1st", "2026-12-28"), dueAfter("every month on the 1st", "2026-12-20"), dueAfter("every month on the 1st", "2027-01-03"), dueAfter("every 3 months on the 15th", "2026-12-20")]).toEqual(["2027-02-01", "2027-01-01", "2027-02-01", "2027-03-15"]);
  });
  it("begins a season on its day, not on the first", () => {
    const c = newChore("c1", { name: "Lawn", rhythm: "every Monday", months: [4, 5, 6], lastDone: "2026-06-29" }, TODAY);
    expect(nextDue(c, TODAY)).toBe("2027-04-05");
    expect(nextDue(c, "2027-04-03")).toBe("2027-04-05");
    expect(nextDue(markDone(c, "2027-04-06").chore, "2027-04-06")).toBe("2027-04-12");
  });
});

it("always comes on its day, after the day it was done, and never skips a time", () => {
  for (let i = 0; i < 800; i++) {
    const last = addDays("2027-01-01", i);
    for (const day of [1, 4, 7]) for (const every of [1, 2, 4]) {
      const next = nextOn({ unit: "week", day }, every, last), gap = daysBetween(last, next);
      expect(weekdayNumber(next)).toBe(day);
      expect(gap > 0 && gap <= 7 * every + 3).toBe(true);
    }
    for (const day of [1, 15, 30, 31]) for (const every of [1, 3]) {
      const next = nextOn({ unit: "month", day }, every, last);
      expect(firstOn({ unit: "month", day }, next)).toBe(next);
      expect(next > last && daysBetween(last, next) <= 31 * every + 14).toBe(true);
    }
  }
});

it("is said in the words it is read back from", () => {
  for (const said of ["every Monday", "every 2 weeks on Friday", "every month on the 2nd", "every 3 months on the last day"]) {
    const c = chore(said);
    expect(rowOf(c, TODAY).rhythm).toBe(said);
    expect(withFields(chore("yearly"), { rhythm: rhythmKept(c) }, "2030-01-01")).toMatchObject({ every: c.every, unit: c.unit, fixed: c.fixed });
  }
  expect(chore("every other Tuesday from 2027-01-06")).toMatchObject({ every: 2, fixed: { from: "2027-01-12" } });
  for (const [bad, says] of [["every week on the 3rd", "Say which day of the week"], ["every month on Monday", "Say which day of the month"], ["every 3 days on Monday", "Only a chore by the week or by the month"], ["every month on the 32nd", "Say which day of the month"]] as const) expect(() => parseRhythm(bad)).toThrow(says);
  expect(chore("every week")).not.toHaveProperty("fixed");
  for (const bad of ["every Monday from 2027-02-31", "every month on the 3rd from 2027-13-01"]) expect(() => parseRhythm(bad)).toThrow("The day after “from” does not exist");
});

describe("shared with a team", () => {
  const ben = { id: "u2", name: "Ben" }, asha = { id: "u1", name: "Asha" };
  const facts: FactsValue = factsOf(newChore("bins1", { name: "Bins", rhythm: "every Monday", lastDone: "2026-12-14" }, TODAY));
  it("is a field beside the ones an app of the version before knows, which it takes and keeps", () => {
    expect(entryProblem(factsId("bins1"), facts)).toBeNull();
    expect(facts).toMatchObject({ v: 1, every: 1, unit: "week", fixed: { unit: "week", day: 1 } });
  });
  it("lets go of a day that no longer fits, when such an app made it monthly", () => {
    const c = readShared([{ id: factsId("bins1"), value: { ...facts, unit: "month" }, by: "u1", at: 0 }], "u2", TODAY)[0];
    expect(c?.row.rhythm).toBe("every month"); expect(c?.row).not.toHaveProperty("onDay");
  });
  it("gives the turns ahead on its day, whoever did it when", () => {
    const entries = [{ id: factsId("bins1"), value: facts, by: "u1", at: 0 }, ...[asha, ben].map((p, i) => ({ id: turnId("bins1", p.id), value: { name: p.name, since: i }, by: p.id, at: i })), { id: doneId("bins1", "2026-12-23", "u1"), value: { name: "Asha" }, by: "u1", at: 3 }];
    expect(weeksAhead(entries, "u2", TODAY).flatMap((w) => w.chores.flatMap((c) => c.turns.map((t) => `${t.day} ${t.who?.name}`)))).toEqual(["2026-12-28 Ben", "2027-01-04 Asha", "2027-01-11 Ben", "2027-01-18 Asha"]);
  });
});

describe("through the actions", () => {
  let host: ReturnType<typeof createTestHost>, restore: () => void;
  const start = () => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) }); restore = host.clock.install(); };
  beforeEach(start);
  afterEach(() => restore());
  async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"], caller?: object): Promise<Actions[K]["output"]> {
    const out = await host.run<Actions[K]["output"]>(worker, action, input, caller);
    if (!action.includes("export")) expect(misfit(out, (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
    return out;
  }
  const list = async () => (await run("chores.list.v1", {})).chores;
  it("is set, changed and put back by Undo, also the first day of one nobody has done", async () => {
    const { chore: { id } } = await run("chores.add.v1", { name: "Bins", rhythm: "every Monday" });
    host.clock.set(new Date(2027, 0, 2, 10));
    const { chore: now, undo } = await run("chores.update.v1", { id, rhythm: "every 2 weeks" });
    expect(now).not.toHaveProperty("onDay"); expect(host.kv.get(`chore:${id}`)).not.toHaveProperty("fixed");
    await host.run(worker, undo?.action ?? "", undo?.input);
    expect((await list())[0]).toMatchObject({ rhythm: "every Monday", due: "2026-12-28", status: "due" });
    await run("chores.done.v1", { id });
    expect((await list())[0]).toMatchObject({ due: "2027-01-11" });
  });
  it("is put back after it was marked done, with the first day it had", async () => {
    const { chore: { id } } = await run("chores.add.v1", { name: "Bins", rhythm: "every Monday" }), back = async (u: { action: string; input: unknown } | null | undefined) => host.run(worker, u?.action ?? "", u?.input);
    host.clock.set(new Date(2027, 0, 2, 10));
    const other = (await run("chores.update.v1", { id, rhythm: "every Tuesday" })).undo, done = (await run("chores.done.v1", { id })).undo;
    // The change first, though the chore was done after it.
    await back(other); expect((await list())[0]).toMatchObject({ rhythm: "every Monday" });
    await back(done); expect((await list())[0]).toMatchObject({ rhythm: "every Monday", due: "2026-12-28", status: "due" });
    // And one that was done already when it was changed.
    const again = (await run("chores.done.v1", { id })).undo, plain = (await run("chores.update.v1", { id, rhythm: "every week" })).undo;
    await back(plain); await back(again);
    expect((await list())[0]).toMatchObject({ due: "2026-12-28", status: "due" });
  });
  it("is in Schedule on its day", async () => {
    await run("chores.add.v1", { name: "Bins", rhythm: "every Monday", lastDone: "2026-12-22" });
    const { dates } = await host.run<{ dates: { day: string; detail?: string }[] }>(worker, "chores.dates.list.v1", { from: "2026-12-01", to: "2027-01-31" }, { actor: { kind: "app", appId: "dev.mini.schedule" } });
    expect(dates).toMatchObject([{ day: "2026-12-28", detail: "Every Monday" }]);
  });
  it("goes into the file and comes back, and a list from elsewhere may say it", async () => {
    await run("chores.add.v1", { name: "Bins", rhythm: "every 2 weeks on Monday", lastDone: "2026-12-22" }); await run("chores.add.v1", { name: "Meter", rhythm: "every month on the last day" }); await run("chores.add.v1", { name: "Dust", rhythm: "weekly", lastDone: "today" });
    const kept = () => [...host.kv.entries()].filter(([k]) => k.startsWith("chore:")).map(([, v]) => { const { id: _, ...c } = v as Chore; return c; }).sort((a, b) => (a.name < b.name ? -1 : 1)), was = kept();
    const { text } = await run("chores.export.v1", {});
    restore(); start();
    await run("chores.import.v1", { text }); expect(kept()).toEqual(was);
    // Another day in the spreadsheet counts more than what Mini kept beside it.
    restore(); start();
    await run("chores.import.v1", { text: text.replace(",Monday,", ",Friday,") });
    expect((await list()).find((c) => c.name === "Bins")).toMatchObject({ rhythm: "every 2 weeks on Friday" });
    await run("chores.import.v1", { text: "Task,Frequency,Last done\nRecycling,every Tuesday,2026-12-23\n" });
    expect((await list()).find((c) => c.name === "Recycling")).toMatchObject({ rhythm: "every Tuesday", due: "2026-12-29" });
  });
  it("opens a chore kept until now as it was", async () => {
    const stored = { v: 1, id: "old", name: "Sheets", every: 1, unit: "week", log: ["2026-12-22"], logNotes: {} };
    host.kv.set("chore:old", structuredClone(stored));
    expect((await list())[0]).toMatchObject({ rhythm: "every week", due: "2026-12-29" });
    await run("chores.update.v1", { id: "old", place: "Bedroom" });
    expect(host.kv.get("chore:old")).toEqual({ ...stored, place: "Bedroom" });
    expect(readChore({ ...stored, fixed: { unit: "month", day: 3 } })).toEqual(stored);
  });
});
