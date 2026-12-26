import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { dateText, localDay } from "../src/days";
import worker, { type Actions } from "../src/worker";
import { problems, type Schema } from "./schema";

let host: ReturnType<typeof createTestHost>, restore: () => void;
const start = (now = new Date(2026, 11, 24, 9)) => { host = createTestHost({ manifest, now }); restore = host.clock.install(); };
beforeEach(() => start());
afterEach(() => restore());

async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  host.clock.advance(3);
  const def = manifest.actions.find((a) => a.id === action), out = await host.run<Actions[K]["output"]>(worker, action, input);
  expect(problems(def?.output as unknown as Schema, JSON.parse(JSON.stringify(out))), action).toEqual([]);
  return out;
}
const back = (days: number) => dateText(localDay() - days);
const look = (text: string, x: Partial<Actions["habits.import.v1"]["input"]> = {}) => run("habits.import.preview.v1", { text, ...x });
const bring = (text: string, x: Partial<Actions["habits.import.v1"]["input"]> = {}) => run("habits.import.v1", { text, name: "file.csv", ...x });
/** Everything stored of the habits, by name, without the ids and moments a copy cannot share. */
function kept(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, v] of host.kv) {
    if (!key.startsWith("habit:")) continue;
    const { id, created: _created, ...h } = v as { id: string; created: number; name: string }, ticks = [...host.kv].filter(([k]) => k.startsWith(`ticks:${id}:`)).map(([k, p]) => [k.slice(-4), p]).sort();
    out[h.name] = { h, ticks };
  }
  return out;
}
const names = async () => { const l = await run("habits.list.v1", {}); return [...l.habits, ...l.stopped].map((h) => h.name); };
const day = async (habit: string, date: string) => (await run("habits.history.v1", { name: habit, weeks: 100 })).days.find((d) => d.date === date);

async function fill() {
  await run("habits.add.v1", { name: "Water, cold", amount: 8, unit: "glasses", from: back(40) });
  await run("habits.add.v1", { name: "=Read", from: "2025-12-01", days: ["mon", "wed"] });
  await run("habits.add.v1", { name: "Run", times: 3, from: back(20) });
  await run("habits.add.v1", { name: "Old", from: back(100) });
  await run("habits.tick.v1", { name: "Water, cold", date: back(1), amount: 5 });
  await run("habits.tick.v1", { name: "Water, cold", date: back(2), amount: 9 });
  await run("habits.skip.v1", { name: "Water, cold", date: back(1) });
  await run("habits.tick.v1", { name: "=Read", date: "2025-12-31" });
  await run("habits.tick.v1", { name: "=Read", date: "2026-01-05" });
  await run("habits.skip.v1", { name: "=Read", date: "2026-01-07" });
  await run("habits.update.v1", { habit: "=Read", days: ["fri"] });
  await run("habits.tick.v1", { name: "Run" });
  await run("habits.update.v1", { habit: "Run", paused: true });
  await run("habits.tick.v1", { name: "Old", date: back(50) });
  await run("habits.update.v1", { habit: "Old", stopped: true });
}

it("asks which number is the day when a spreadsheet saved its own file with days that fit two ways", async () => {
  await run("habits.add.v1", { name: "Read", from: "2026-01-01" });
  for (const date of ["2026-02-03", "2026-02-05"]) await run("habits.tick.v1", { name: "Read", date });
  const csv = (await run("habits.export.v1", {})).csv.replace("2026-02-03", "2/3/2026").replace("2026-02-05", "2/5/2026");
  restore(); start();
  expect(await look(csv)).toMatchObject({ dayFirst: true, dayExample: { text: "2/3/2026", date: "2026-03-02" } });
  await bring(csv, { dayFirst: false });
  expect([(await day("Read", "2026-02-03"))?.amount, (await day("Read", "2026-02-05"))?.amount, (await day("Read", "2026-03-02"))?.amount]).toEqual([1, 1, 0]);
});

describe("a CSV of its own", () => {
  it("comes back exactly: rules over time, pauses, amounts, skipped days and the order", async () => {
    await fill();
    const { csv, habits, name } = await run("habits.export.v1", {}), before = kept(), order = await names();
    expect([habits, name]).toEqual([4, "habits-2026-12-24.csv"]);
    expect(csv).toContain("\r\n2026-12-23,skip 5,,,\r\n");
    expect(await look(csv)).toMatchObject({ adds: 0, message: "Nothing to add.", notes: ["4 habits have nothing new in the file."] });
    restore(); start(new Date(2027, 1, 3, 9));
    const r = await bring(csv);
    expect(r).toMatchObject({ added: 4, days: 7, message: "Added 4 habits." });
    expect(kept()).toEqual(before);
    expect(await names()).toEqual(order);
  });
});

const LOOP_HABITS = `Position,Name,Type,Question,Description,FrequencyNumerator,FrequencyDenominator,Color,Unit,Target Type,Target Value,Archived?
001,Meditate,YES_NO,Did you meditate?,,1,1,#FF8F00,,,,false
002,Run,YES_NO,,,3,7,#D32F2F,,,,false
003,Every other day,YES_NO,,,1,2,#D32F2F,,,,true
004,Water,NUMERICAL,,,1,1,#00897B,glasses,AT_LEAST,8.0,false
005,Sugar,NUMERICAL,,,1,1,#00897B,spoons,AT_MOST,2.0,false
`;
const LOOP_CHECKS = `Date,Meditate,Run,Every other day,Water,Sugar,
2026-12-24,2,0,0,5500,1000,
2026-12-23,2,1,0,8000,0,
2026-12-22,3,2,2,0,0,
2026-12-21,0,-1,0,12000,0,
`;
describe("Loop Habit Tracker", () => {
  it("brings ticks, skips, amounts and how often, and says what it cannot", async () => {
    const p = await look(LOOP_CHECKS, { habits: LOOP_HABITS, loop: true });
    expect(p).toMatchObject({ adds: 4, made: 4, days: 8, message: "4 habits to add, with 8 days marked.", leftOut: 1, leftRows: [{ text: "Sugar", reason: "is about doing less of something, which Habits does not count" }] });
    expect(p.sample).toEqual([["Meditate", "Every day", "3 days"], ["Run", "3 times a week", "1 day"], ["Every other day", "4 times a week", "1 day"], ["Water", "Every day, 8 glasses", "3 days"]]);
    expect(p.notes).toEqual([
      "Habits counts by the day or the week, so these get the closest it has. Every other day: 4 times a week.", "Days that Loop only counts as covered, because you had done enough that week, are not ticks, so they stay empty.",
      "Amounts are rounded to whole numbers.", "Questions, notes and colours do not come along.",
    ]);
    await bring(LOOP_CHECKS, { habits: LOOP_HABITS, loop: true });
    const l = await run("habits.list.v1", {});
    expect(l.stopped.map((h) => h.name)).toEqual(["Every other day"]);
    expect([await day("Meditate", "2026-12-22"), await day("Meditate", "2026-12-24"), await day("Run", "2026-12-23"), await day("Water", "2026-12-24"), await day("Water", "2026-12-23")]).toMatchObject([{ state: "skipped" }, { state: "done" }, { state: "off" }, { state: "partly", amount: 6 }, { state: "done", amount: 8 }]);
  });
  it("reads the words newer versions write, and the first version's columns", async () => {
    expect(await look("Date,Run,\n2026-12-24,YES_MANUAL,\n2026-12-23,YES_AUTO,\n2026-12-22,SKIP,\n2026-12-21,NO,\n2026-12-20,UNKNOWN,\n", { loop: true, habits: "Position,Name,Question,Description,NumRepetitions,Interval,Color\n001,Run,,,2,7,#fff\n" })).toMatchObject({ adds: 1, days: 2, sample: [["Run", "Twice a week", "2 days"]] });
  });
  it("without Habits.csv counts every day", async () => {
    expect(await look(LOOP_CHECKS, { loop: true })).toMatchObject({ sample: [["Meditate", "Every day", "3 days"], ["Run", "Every day", "1 day"], ["Every other day", "Every day", "1 day"]], leftOut: 2 });
  });
});

describe("other files", () => {
  it("reads a table with a column for each habit and any plain marks", async () => {
    const p = await look("Day;Read;Walk;Mood\n21.12.2026;x;yes;happy\n22.12.2026;;no;sad\n23.12.2026;✓;1;ok then\n24.12.2026;skip;12,5;fine\n");
    expect(p).toMatchObject({ adds: 2, days: 6, sample: [["Read", "Every day", "3 days"], ["Walk", "Every day", "3 days"]], leftReasons: ["1 thing holds no marks that were understood."] });
  });
  it("reads a list with a habit, a day and a status in each row", async () => {
    const p = await look("task_id,title,entry_type,entry_date\n1,Read,completed_manually,20261223\n1,Read,missed_auto,20261222\n1,read,skipped,20261221\n2,Walk,completed_auto,20261224\n2,Walk,strange,20261220\n,,completed,20261220\n");
    expect(p).toMatchObject({ adds: 2, days: 3, leftReasons: ["1 thing has a status that was not understood.", "1 thing has no habit."] });
    expect(await look("Habit,Date\nRead,2026-12-20\nRead,2026-12-21\n")).toMatchObject({ adds: 1, days: 2 });
  });
  it("asks which number is the day only when nothing says it", async () => {
    expect(await look("Date,Read\n03/12/2026,x\n")).toMatchObject({ dayFirst: true, dayExample: { text: "03/12/2026", date: "2026-12-03" } });
    expect(await look("Date,Read\n03/12/2026,x\n", { dayFirst: false })).toMatchObject({ dayFirst: false, dayExample: { date: "2026-03-12" } });
  });
  it("leaves out days to come and days of long ago, and says so", async () => {
    expect((await look("Date,Read\n2027-01-01,x\n1999-01-01,x\n2026-12-01,x\n")).notes).toContain("2 marks are from more than ten years ago or for a day to come, and left out.");
  });
});

describe("a habit that is here already", () => {
  it("only gets days on which it has nothing, and gives exactly those back", async () => {
    await run("habits.add.v1", { name: "read", amount: 20, unit: "pages" });
    await run("habits.tick.v1", { name: "read", date: "2026-12-20", amount: 5 });
    const before = kept(), text = "Date,Read,Walk\n2026-12-19,x,\n2026-12-20,x,x\n2026-12-21,skip,x\n";
    const p = await look(text);
    expect(p).toMatchObject({ adds: 2, made: 1, days: 4, message: "1 habit and 2 days in you have to add, with 4 days marked." });
    const r = await bring(text);
    expect([await day("read", "2026-12-19"), await day("read", "2026-12-20"), await day("read", "2026-12-21")]).toMatchObject([{ state: "done", amount: 20 }, { state: "partly", amount: 5 }, { state: "skipped" }]);
    expect(await bring(text)).toMatchObject({ added: 0, days: 0, message: "Nothing was added." });
    expect((await run("habits.import.undo.v1", { id: r.id })).message).toBe("Took back 1 habit and 2 days from file.csv.");
    expect(kept()).toEqual(before);
    expect([...host.kv.keys()].some((k) => k.startsWith("came:"))).toBe(false);
  });
});

describe("taking an import back", () => {
  it("leaves a habit that was used since, and days that were changed", async () => {
    await run("habits.add.v1", { name: "Read" });
    const r = await bring("Date,Read,Walk,Run\n2026-12-20,x,x,x\n2026-12-21,x,x,x\n");
    expect((await run("habits.import.last.v1", {})).last).toMatchObject({ id: r.id, name: "file.csv" });
    await run("habits.tick.v1", { name: "Walk" });
    await run("habits.tick.v1", { name: "Read", date: "2026-12-20", done: false });
    expect((await run("habits.import.undo.v1", { id: r.id })).message).toBe("Took back 1 habit and 1 day from file.csv. 1 habit you changed or deleted since was left as it is. 1 day you changed since was left as it is.");
    expect(await names()).toEqual(["Read", "Walk"]);
    await expect(run("habits.import.undo.v1", { id: r.id })).rejects.toThrow("can no longer be taken back");
    expect((await run("habits.import.last.v1", {})).last).toBeUndefined();
  });
});

it("reads a column called Habit 1 as a habit, not as a column of names", async () => {
  expect((await look("Date,Habit 1,Habit 2\n2026-12-20,1,\n2026-12-21,yes,x\n")).sample.map((s) => [s[0], s[2]])).toEqual([["Habit 1", "2 days"], ["Habit 2", "1 day"]]);
  expect((await look("Date,Habit,Status\n2026-12-20,Read,done\n")).sample.map((s) => s[0])).toEqual(["Read"]);
});

describe("hostile files", () => {
  it("refuses what it cannot read", async () => {
    for (const bad of ["", "a,b", "a,b\n1,2\n", "\u0000\u0001", "Date\n2026-12-01\n"]) await expect(look(bad), bad).rejects.toThrow("not a file that Habits can read");
    await expect(look("x".repeat(1_000_001))).rejects.toThrow();
  });
  it("keeps names as words, and reads its own last row with care", async () => {
    const head = "Date,__proto__,<b>x</b>,'=1+1,Same,same,\n2026-12-20,1,1,1,1,1,\n";
    expect((await look(head)).sample.map((s) => s[0])).toEqual(["__proto__", "<b>x</b>", "'=1+1", "Same", "same 2"]);
    for (const cell of ["{", "null", "[]", '{"from":"x"}', '{"from":"2026-12-01","plans":[{"every":"week","times":99}],"pauses":5,"__proto__":{"stopped":"2026-12-01"}}']) {
      expect(await look(`Date,Read\n2026-12-20,1\nKept by Mini,"${cell.replaceAll('"', '""')}"\n`), cell).toMatchObject({ adds: 1, days: 1 });
    }
  });
  it("holds a full Habits to its limit, and brings ten years of it in good time", async () => {
    const wide = `Date,${Array.from({ length: 120 }, (_, i) => `H${i}`).join(",")}\n2026-12-20,${"1,".repeat(119)}1\n`;
    expect(await look(wide)).toMatchObject({ adds: 100, leftOut: 20, leftReasons: ["20 things do not fit: Habits keeps up to 100."] });
    const rows = Array.from({ length: 3600 }, (_, i) => `${back(i)},${"2,".repeat(60)}`).join("\n"), began = performance.now();
    expect(await bring(`Date,${Array.from({ length: 60 }, (_, i) => `H${i}`).join(",")},\n${rows}\n`, { loop: true })).toMatchObject({ added: 60, days: 216_000 });
    expect(performance.now() - began).toBeLessThan(20_000);
  }, 40_000);
});

it("leaves a habit that is kept together with others since it came in", async () => {
  const r = await bring(`Date,Read,Run\n${back(1)},1,1\n`), id = [...host.kv].find(([k, v]) => k.startsWith("habit:") && (v as { name: string }).name === "Read")?.[0].slice(6);
  host.kv.set("together", { v: 1, tag: "abcdefgh", list: [{ habit: id, place: "w:1", id: "abcdefgh", since: back(0), made: true }] });
  expect((await run("habits.import.undo.v1", { id: r.id })).message).toBe("Took back 1 habit from file.csv. 1 habit you changed or deleted since was left as it is.");
  expect(Object.keys(kept())).toEqual(["Read"]);
});
