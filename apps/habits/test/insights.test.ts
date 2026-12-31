// How it is going, days off and runs that can be put right, through the actions that a person and the Agent use.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestHost } from "@mini/sdk/testing";
import manifest from "../manifest.json";
import { axisLabels, moveInYear } from "../src/charts";
import { shortcuts } from "../src/DaysOffDialog";
import { dateText, localDay, parseDate } from "../src/days";
import { percent, shade } from "../src/insights";
import worker, { type Actions } from "../src/worker";
import { problems, type Schema } from "./schema";

/** Thursday 24 December 2026, in the morning. */
const NOW = new Date(2026, 11, 24, 9, 0);
let host: ReturnType<typeof createTestHost>, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: NOW }); restore = host.clock.install(); });
afterEach(() => restore());

async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  const def = manifest.actions.find((a) => a.id === action);
  if (!def) throw new Error(`${action} is not in the manifest`);
  expect(problems(def.input as unknown as Schema, input), `${action} input`).toEqual([]);
  const out = await worker[action](structuredClone(input), host.ctx) as Actions[K]["output"];
  expect(problems(def.output as unknown as Schema, out), `${action} output`).toEqual([]);
  return JSON.parse(JSON.stringify(out));
}
const undo = (u: { action: string; input: unknown } | null) => { if (!u) throw new Error("There is no way back"); return run(u.action as "habits.daysoff.set.v1", u.input as never); };
const refused = (action: keyof Actions & string, input: unknown) => expect(worker[action](input as never, host.ctx)).rejects;
const back = (days: number) => dateText(localDay() - days);
const add = async (input: Actions["habits.add.v1"]["input"]) => (await run("habits.add.v1", input)).habit;
const tick = async (id: string, days: number[]) => { for (const d of days) await run("habits.tick.v1", { id, date: back(d), done: true }); };
const range = (from: number, to: number) => Array.from({ length: Math.abs(to - from) + 1 }, (_, i) => Math.min(from, to) + i);
const list = async () => (await run("habits.list.v1", {})).habits;

describe("days off", () => {
  it("ask for nothing, and leave every run as it is", async () => {
    const h = await add({ name: "Read", from: back(20) }), piano = await add({ name: "Piano", from: back(20), days: ["mon", "tue", "wed", "thu"] });
    await tick(h.id, range(4, 13));
    expect((await list())[0]).toMatchObject({ run: { count: 0 } });
    const { daysOff, undo: way } = await run("habits.daysoff.set.v1", { from: back(3), to: back(0), name: "Trip" });
    expect(daysOff).toMatchObject({ days: 4, all: true, when: "now", text: "Trip, Monday 21 December to Thursday 24 December, for all habits" });
    const [read, other] = await list();
    expect(read).toMatchObject({ run: { count: 10 }, today: { due: false, state: "dayoff" }, note: "Day off today · 10 days in a row", last30: { done: 10, of: 17 } });
    expect(read?.recent.map((d) => d.state)).toEqual(["done", "done", "done", "dayoff", "dayoff", "dayoff", "dayoff"]);
    expect(other).toMatchObject({ id: piano.id, today: { state: "dayoff" } });
    expect(await run("habits.today.v1", {})).toMatchObject({ total: 0, text: "A day off today" });
    // Done all the same, it counts.
    expect((await run("habits.tick.v1", { id: h.id })).habit).toMatchObject({ run: { count: 11 }, today: { state: "done" } });
    await undo(way);
    expect((await list())[0]).toMatchObject({ run: { count: 1 } });
  });
  it("hold for the habits they name, and a week with one in it is never held against the person", async () => {
    const a = await add({ name: "Run", from: back(40), times: 3 }), b = await add({ name: "Read", from: back(40) });
    // Weeks of 30 November, 7 and 21 December; that of 14 December was away.
    await tick(a.id, [22, 23, 24, 15, 16, 17, 1, 2, 3]);
    await run("habits.daysoff.set.v1", { from: back(8), to: back(5), habits: ["run"] });
    const [run1, read] = await list();
    expect(run1).toMatchObject({ run: { count: 3, unit: "weeks" } });
    expect(read?.recent.some((d) => d.state === "dayoff")).toBe(false);
    // The week of 23 November was short of three, the one with the days off of none.
    expect((await run("habits.insights.v1", { id: a.id, range: "month" })).habits[0]).toMatchObject({ done: 9, of: 12, percent: 75 });
    expect(b.id).toBe(read?.id);
  });
  it("are listed, changed and removed, each with a way back that writes over nothing newer", async () => {
    await add({ name: "Read" });
    const { daysOff: first, undo: none } = await run("habits.daysoff.set.v1", { from: "2027-01-01", to: "2027-01-04" });
    expect((await run("habits.daysoff.set.v1", { from: "2027-01-01", to: "2027-01-04" })).undo).toBeNull();
    const changed = await run("habits.daysoff.set.v1", { id: first.id, to: "2027-01-06", name: "Goa" });
    expect(changed.daysOff).toMatchObject({ id: first.id, from: "2027-01-01", to: "2027-01-06", name: "Goa" });
    await undo(changed.undo);
    expect((await run("habits.daysoff.list.v1", {})).daysOff).toMatchObject([{ to: "2027-01-04", name: "" }]);
    await run("habits.daysoff.set.v1", { id: first.id, name: "Home" });
    await refused("habits.daysoff.set.v1", changed.undo?.input).toThrow("Those days off were changed again since");
    const gone = await run("habits.daysoff.remove.v1", { id: first.id });
    expect((await run("habits.daysoff.list.v1", {})).daysOff).toEqual([]);
    await undo(gone.undo);
    expect((await run("habits.list.v1", {})).daysOff).toMatchObject([{ name: "Home", when: "ahead" }]);
    expect(none?.action).toBe("habits.daysoff.remove.v1");
  });
  it("refuse what cannot be right, and keep what they cannot read", async () => {
    await add({ name: "Read" });
    await refused("habits.daysoff.set.v1", { from: "2026-12-30", to: "2026-12-28" }).toThrow("The last day off comes after the first one");
    await refused("habits.daysoff.set.v1", { from: "2027-01-01", to: "2027-06-01" }).toThrow("up to 92 days long");
    await refused("habits.daysoff.set.v1", { from: "soon" }).toThrow("Give the first day off as year, month and day");
    await refused("habits.daysoff.set.v1", { habits: ["Swim"] }).toThrow("No habit is called “Swim”");
    await refused("habits.daysoff.remove.v1", { id: "x" }).toThrow("not there any more");
    host.kv.set("daysoff", { v: 1, list: [{ odd: true }], more: 1 });
    await run("habits.daysoff.set.v1", { from: "2027-01-01" });
    expect(host.kv.get("daysoff")).toMatchObject({ more: 1, list: [{ from: "2027-01-01" }, { odd: true }] });
    host.kv.set("daysoff", "?");
    await refused("habits.daysoff.set.v1", { from: "2027-01-01" }).toThrow("could not be read");
    expect(host.kv.get("daysoff")).toBe("?");
  });
});

describe("a run that ended on one missed day", () => {
  it("is asked about for three days, and a tick or a skip brings it back", async () => {
    const h = await add({ name: "Read", from: back(20) });
    await tick(h.id, range(2, 11));
    const { mends } = await run("habits.list.v1", {});
    expect(mends).toEqual([{ id: h.id, name: "Read", date: back(1), run: { count: 10, unit: "days", text: "10 days in a row" } }]);
    expect((await run("habits.skip.v1", { id: h.id, date: back(1) })).habit.run.count).toBe(10);
    expect((await run("habits.list.v1", {})).mends).toEqual([]);
  });
  it("is let go when the person says so, after two missed days, a short run, or a week", async () => {
    const h = await add({ name: "Read", from: back(20) });
    await tick(h.id, range(2, 11));
    host.kv.set("letgo", { v: 1, days: { [h.id]: back(1) } });
    expect((await run("habits.list.v1", {})).mends).toEqual([]);
    const two = await add({ name: "Walk", from: back(20) }), short = await add({ name: "Tidy", from: back(20) }), old = await add({ name: "Swim", from: back(20) });
    await tick(two.id, range(3, 9)); await tick(short.id, [2, 3]); await tick(old.id, [0, 1, 2, 3, ...range(5, 12)]);
    expect((await run("habits.list.v1", {})).mends).toEqual([]);
  });
});

describe("how it is going", () => {
  it("is the share done of what was due, beside the time before", async () => {
    const h = await add({ name: "Read", from: back(100) });
    await tick(h.id, [...range(1, 24), ...range(30, 44)]);
    const out = await run("habits.insights.v1", { range: "month" });
    // Today is not over, so it is not counted before it is done.
    expect(out).toMatchObject({ done: 24, of: 29, percent: 83, change: 33, from: back(29), to: back(0) });
    expect(out.text).toMatch(/^83% done of what was due in the last 30 days, 33 points more than in the 30 days before\./);
    expect(out.parts).toHaveLength(30);
    expect(out.parts.at(-1)).toEqual({ from: back(0), to: back(0), done: 0, of: 0 });
    expect(out.habits[0]).toMatchObject({ run: { count: 24 }, best: { count: 24 }, next: { from: 21, to: 30 } });
  });
  it("adds up by week and month, by weekday, and by day for a year", async () => {
    const h = await add({ name: "Read", from: back(400) }), all = range(1, 400).filter((d) => new Date(`${back(d)}T00:00Z`).getUTCDay() !== 0);
    host.kv.set(`ticks:${h.id}:2026`, { v: 1, skipped: [], days: Object.fromEntries(all.map(back).filter((d) => d.startsWith("2026")).map((d) => [d.slice(5).replace("-", ""), 1])) });
    const year = await run("habits.insights.v1", { range: "year", map: true, name: "read" });
    expect(year.parts.map((p) => p.from.slice(5))).toEqual(["01-01", "02-01", "03-01", "04-01", "05-01", "06-01", "07-01", "08-01", "09-01", "10-01", "11-01", "12-01"]);
    expect(year).toMatchObject({ leastDay: "sun" });
    expect(year.weekdays.find((d) => d.day === "sun")).toMatchObject({ done: 0, percent: 0 });
    expect(year.map).toHaveLength(52 * 7 + 4);
    expect(year.runs?.[0]).toMatchObject({ count: 6, now: false });
    const quarter = await run("habits.insights.v1", {});
    expect(quarter.range).toBe("quarter");
    expect(quarter.parts).toHaveLength(13);
    expect(quarter.parts[0]).toMatchObject({ done: 6, of: 7, percent: 86 });
    expect(quarter.runs).toBeUndefined();
  });
  it("counts times a week by the week, up to the number asked, and says nothing of nothing", async () => {
    expect(await run("habits.insights.v1", {})).toMatchObject({ done: 0, of: 0, text: "Nothing was due in the last 13 weeks.", habits: [] });
    const h = await add({ name: "Run", from: back(60), times: 2 });
    // Last week three times of two, and none in the whole weeks before it since the start.
    await tick(h.id, [4, 5, 6]);
    const out = await run("habits.insights.v1", { range: "month" });
    expect(out.habits[0]).toMatchObject({ done: 2, of: 8 });
    expect(out.weekdays.every((d) => d.of === 0)).toBe(true);
    await refused("habits.insights.v1", { range: "week" }).toThrow("Choose month, quarter or year");
  });
  it("reads a long run whole, however far back it goes", async () => {
    const h = await add({ name: "Read", from: "2024-06-01" });
    for (const y of [2024, 2025, 2026]) host.kv.set(`ticks:${h.id}:${y}`, { v: 1, skipped: [], days: Object.fromEntries(range(0, localDay() - (parseDate("2024-06-01") ?? 0)).map(back).filter((d) => d.startsWith(String(y))).map((d) => [d.slice(5).replace("-", ""), 1])) });
    const out = await run("habits.insights.v1", { range: "year" });
    expect(out.habits[0]).toMatchObject({ run: { count: 937 }, best: { count: 937 }, next: { from: 730, to: 1000 } });
  });
});

it("says one day that has been, with every habit there was", async () => {
  const read = await add({ name: "Read", from: back(10) }), water = await add({ name: "Water", from: back(10), amount: 8, unit: "glasses" });
  await add({ name: "New" });
  await tick(read.id, [3]); await run("habits.tick.v1", { id: water.id, date: back(3), amount: 5 });
  const day = await run("habits.day.v1", { date: back(3) });
  expect(day).toMatchObject({ done: 1, of: 2, text: "Monday 21 December: 1 of 2 done." });
  expect(day.habits.map((h) => [h.name, h.text])).toEqual([["Read", "done"], ["Water", "5 of 8 glasses"]]);
  await run("habits.daysoff.set.v1", { from: back(2), to: back(2) });
  expect(await run("habits.day.v1", { date: back(2) })).toMatchObject({ text: "Tuesday 22 December: a day off.", daysOff: [{ days: 1 }] });
  await refused("habits.day.v1", { date: "2027-01-01" }).toThrow("That day has not come yet");
});

it("lists the run that is said to be the best one, also over the new year in weeks that begin on Sunday", async () => {
  host.kv.set("week", { v: 1, first: 7 }); host.clock.set(new Date(2027, 0, 7, 9));
  const h = await add({ name: "Swim", from: "2026-12-01", times: 1 });
  // A Sunday and the Monday after it are two weeks by Monday and one by Sunday. The longer run is the one that counts.
  for (const date of ["2026-12-13", "2026-12-14", "2026-12-21", "2026-12-28", "2027-01-04"]) await run("habits.tick.v1", { id: h.id, date, done: true });
  const { habits: [share], runs = [] } = await run("habits.insights.v1", { id: h.id });
  expect([share?.run.count, share?.best.count, runs[0]?.count]).toEqual([5, 5, 5]);
  expect(runs[0]).toMatchObject({ from: "2026-12-07", to: "2027-01-07", now: true, text: "5 weeks in a row" });
});

describe("the pictures", () => {
  it("say everything only of everything, and nothing only of nothing", () => {
    expect([percent({ done: 199, of: 200 }), percent({ done: 1, of: 400 }), percent({ done: 0, of: 3 }), percent({ done: 0, of: 0 })]).toEqual([99, 1, 0, undefined]);
    expect([0, 1, 2, 3, 4].map((done) => shade({ done, of: 4 }))).toEqual([0, 1, 2, 3, 4]);
  });
  it("name their parts where there is room, and the arrows move through the year by a day and a week", () => {
    const today = parseDate("2026-12-24") ?? 0;
    expect(axisLabels(range(0, 29).reverse().map((d) => ({ from: dateText(today - d) })), "month", today).filter(Boolean)).toEqual(["26 Nov", "3 Dec", "10 Dec", "17 Dec", "24 Dec"]);
    expect([moveInYear(10, "ArrowRight", 371), moveInYear(10, "ArrowUp", 371), moveInYear(3, "ArrowLeft", 371), moveInYear(370, "ArrowDown", 371)]).toEqual([17, 9, null, null]);
  });
  it("offer the weekend that is on or comes next", () => {
    const weekend = (d: string) => { const w = shortcuts(parseDate(d) ?? 0)[2]; return [dateText(w?.from ?? 0), dateText(w?.to ?? 0)]; };
    expect([weekend("2026-12-24"), weekend("2026-12-26"), weekend("2026-12-27")]).toEqual([["2026-12-26", "2026-12-27"], ["2026-12-26", "2026-12-27"], ["2026-12-27", "2026-12-27"]]);
  });
});
