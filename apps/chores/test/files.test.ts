import { parseCsv } from "@mini/bring/csv";
import { readIcs } from "@mini/bring/icsRead";
import { createTestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";
import { misfit, type Schema } from "./schema";

let host: ReturnType<typeof createTestHost>, restore: () => void;
const start = (now = new Date(2026, 11, 24, 10)) => { host = createTestHost({ manifest, now }); restore = host.clock.install(); };
beforeEach(() => start());
afterEach(() => restore());

async function run<K extends keyof Actions>(action: K, input: Actions[K]["input"]): Promise<Actions[K]["output"]> {
  host.clock.advance(3);
  const out = await host.run<Actions[K]["output"]>(worker, action, input);
  expect(misfit(JSON.parse(JSON.stringify(out)), (manifest.actions.find((a) => a.id === action)?.output ?? {}) as Schema), action).toBeNull();
  return out;
}
const look = (text: string, x: object = {}) => run("chores.import.preview.v1", { text, ...x });
const bring = (text: string, x: object = {}) => run("chores.import.v1", { text, name: "list.csv", ...x });
const list = async () => (await run("chores.list.v1", {})).chores;
const kept = () => [...host.kv].filter(([k]) => k.startsWith("chore:")).map(([, v]) => { const { id: _id, ...rest } = v as Record<string, unknown>; return rest; }).sort((a, b) => (String(a.name) < String(b.name) ? -1 : 1));

async function fill() {
  await run("chores.add.v1", { name: "Water filter, kitchen", rhythm: "3 months", lastDone: "2026-05-02", place: "Kitchen", notes: "Size 10\n\"Blue\" one" });
  await run("chores.done.v1", { name: "Water filter", date: "2026-08-04", note: "Was very dirty" });
  await run("chores.done.v1", { name: "Water filter", date: "2026-11-10" });
  await run("chores.add.v1", { name: "=Mow", rhythm: "every 10 days", months: [4, 5, 6, 7, 8, 9, 10], lastDone: "2026-10-20" });
  await run("chores.add.v1", { name: "Boiler", rhythm: "yearly", months: [1, 3, 11, 12] });
  await run("chores.add.v1", { name: "Sheets", rhythm: "every 2 weeks", lastDone: "2026-12-12" });
  await run("chores.putoff.v1", { name: "Sheets", by: "month" });
  await run("chores.add.v1", { name: "Car wash", rhythm: "every 45 days", lastDone: "2026-01-01" });
  const car = (await list()).find((c) => c.name === "Car wash");
  await run("chores.update.v1", { id: car?.id ?? "", paused: true });
}

it("goes by every column of days to see which number is the month", async () => {
  // Nothing was done yet, so only the days to come say that this file is written month first.
  await bring("Task,Every,Last done,Next due\nFilter,3 months,,1/2/2027\nGutters,6 months,,12/31/2026\n");
  expect((await list()).map((c) => [c.name, c.due]).sort()).toEqual([["Filter", "2027-01-02"], ["Gutters", "2026-12-31"]]);
});

describe("a CSV of its own", () => {
  it("comes back exactly, on another day and in another copy of the app", async () => {
    await fill();
    const { text, count, name } = await run("chores.export.v1", {}), before = kept();
    expect([count, name]).toEqual([5, "chores-2026-12-24.csv"]);
    expect(parseCsv(text).rows[0]?.slice(0, 4)).toEqual(["Name", "How often", "Last done", "Place"]);
    expect(await look(text)).toMatchObject({ adds: 0, notes: ["5 are already here, so they are not added again."] });
    restore(); start(new Date(2027, 5, 1, 10));
    expect(await bring(text)).toMatchObject({ added: 5, leftOut: 0, message: "Added 5 chores from list.csv." });
    expect(kept()).toEqual(before);
  });
  it("goes by what the person changed in a spreadsheet", async () => {
    await fill();
    const text = (await run("chores.export.v1", {})).text.replace('"Water filter, kitchen",every 3 months,2026-11-10', '"Water filter, kitchen",every 6 months,2026-12-01');
    restore(); start(); await bring(text);
    expect((await list()).find((c) => c.name.startsWith("Water"))).toMatchObject({ every: 6, unit: "month", lastDone: "2026-12-01", times: 1 });
  });
});

describe("lists from elsewhere", () => {
  it("reads a name, days between, last done, who and room, and says what does not come", async () => {
    const p = await look("Task,Every N days,Last done,Who,Room,Points\nVacuum,7,12/20/2026,Sam,Living room,5\nDust,14,never,,Bedroom,3\nDust,14,12/01/2026,,Kitchen,3\nWindows,730,,,,\nMop,sometimes,,,,\n,7,,,,\nTrash,2,12/31/2026,,,\nOven,30,soon,,,\n");
    expect(p).toMatchObject({ adds: 4, used: { name: 0, often: 1, last: 2, place: 4 }, dayFirst: false, leftOut: 4 });
    expect(p.sample).toEqual([["Vacuum", "every 7 days", "Due in 3 days"], ["Dust", "every 14 days", "Not done yet"], ["Dust, Kitchen", "every 14 days", "Due 9 days ago"], ["Windows", "every 2 years", "Not done yet"]]);
    expect(p.leftRows.map((r) => [r.line, r.reason])).toEqual([[6, "does not say how often in words Chores knows"], [7, "has no name"], [8, "was last done on a day still to come"], [9, "has a day that was not understood"]]);
    expect(p.notes).toEqual([
      "There is more than one “Dust”, so this one is added as “Dust, Kitchen”.", "2 do not say when it was last done, so they are due now.", "Chores has no people, so who does it is kept in the notes.", "These columns do not come along: Points.",
    ]);
    const text = "Task,Every N days,Last done,Who,Room\nVacuum,7,12/20/2026,Sam,Living room\nDust,14,,,Bedroom\nDust,14,,,Kitchen\n";
    await bring(text);
    expect((await list()).find((c) => c.name === "Vacuum")).toMatchObject({ notes: "Who: Sam", place: "Living room" });
    expect(await look(text)).toMatchObject({ adds: 0, notes: ["3 are already here, so they are not added again."] });
  });
  it("reads weeks from the column's name, words for how often, and a next date without a last one", async () => {
    expect((await look("Name;Interval (weeks);Next due\nPlants;2;2027-01-10\nBins;1;\n")).sample).toEqual([["Plants", "every 2 weeks", "Put off to 10 Jan"], ["Bins", "every week", "Not done yet"]]);
    expect((await look("Chore,Frequency\nA,Monthly\nB,bi-weekly\nC,every other month\n")).sample.map((s) => s[1])).toEqual(["every month", "every 2 weeks", "every 2 months"]);
  });
  it("reads a list without column names, and lets the person choose the columns", async () => {
    expect(await look("Vacuum,weekly,2026-12-20\nDust,monthly,2026-12-01\n")).toMatchObject({ adds: 2, columns: ["Column 1", "Column 2", "Column 3"], sample: [["Vacuum", "every week", "Due in 3 days"], ["Dust", "every month", "Due 1 Jan"]].map((r) => [r[0], r[1], expect.any(String)]) });
    const text = "Wat,Hoe\nStofzuigen,7\n";
    expect(await look(text)).toMatchObject({ adds: 0, message: "Choose which columns hold the name and how often.", used: { name: -1, often: -1 } });
    expect(await look(text, { columns: { name: 0, often: 1 } })).toMatchObject({ adds: 1 });
  });
  it("asks which number is the day only when the file does not say", async () => {
    const text = "Name,Every,Last done\nA,7,03/12/2026\n";
    expect(await look(text, { dayFirst: true })).toMatchObject({ adds: 1, dayExample: { text: "03/12/2026", date: "2026-12-03" } });
    expect(await look(text, { dayFirst: false })).toMatchObject({ dayExample: { date: "2026-03-12" } });
  });
});

describe("taking an import back", () => {
  it("removes what came in, and leaves what was done since", async () => {
    const r = await bring("name,often,last\nA,7,2026-12-20\nB,7,\nC,7,\n");
    expect((await run("chores.import.last.v1", {})).last).toMatchObject({ id: r.id, name: "list.csv", count: 3 });
    await run("chores.done.v1", { name: "B" });
    expect(await run("chores.import.undo.v1", { id: r.id })).toEqual({ removed: 2, message: "Took back 2 chores from list.csv. 1 you did, changed or deleted since was left as it is." });
    expect((await list()).map((c) => c.name)).toEqual(["B"]);
    expect(await run("chores.import.last.v1", {})).toEqual({});
    await expect(run("chores.import.undo.v1", { id: r.id })).rejects.toThrow("can no longer be taken back");
  });
});

describe("the calendar file", () => {
  it("holds each chore that is on once, on the day it is due next and never in the past", async () => {
    await fill();
    const f = await run("chores.export.v1", { format: "ics" }), { events } = readIcs(f.text);
    expect(f).toMatchObject({ name: "chores-2026-12-24.ics", count: 4 });
    expect(events.map((e) => [e.title, e.start.day, e.repeat])).toEqual([["Boiler", "2026-12-24", ""], ["Sheets", "2027-01-26", ""], ["Water filter, kitchen", "2027-02-10", ""], ["=Mow", "2027-04-01", ""]]);
    expect(events[2]).toMatchObject({ place: "Kitchen", note: 'Every 3 months. Last done 10 Nov.\n\nSize 10\n"Blue" one' });
  });
});

describe("hostile files", () => {
  it("refuses what is too large and holds the rest to the rules", async () => {
    await expect(look("")).rejects.toThrow("This file is empty.");
    await expect(look("x".repeat(1_000_001))).rejects.toThrow();
    await expect(look(`name,often\n${"a,7\n".repeat(2001)}`)).rejects.toThrow("more than 2,000 rows");
    expect(await look(`name,often\n${Array.from({ length: 305 }, (_, i) => `c${i},7`).join("\n")}`)).toMatchObject({ adds: 300, leftOut: 5, leftReasons: ["5 rows do not fit: Chores holds at most 300."] });
    expect((await look("name,often\n<img src=x onerror=alert(1)>,7\n__proto__,7\nconstructor,7\n\"open,7")).sample.map((s) => s[0])).toEqual(["<img src=x onerror=alert(1)>", "__proto__", "constructor"]);
  });
  it("does not trust its own last column", async () => {
    for (const cell of ["{", "{}", "[]", '{"log":5,"putOff":"x"}', '{"log":"20261220 99999999 junk","logNotes":{"__proto__":"x","2026-01-01":"no such day"},"months":[13,"a"]}']) {
      expect(await look(`name,how often,last done,kept by mini\nA,7,2026-12-20,"${cell.replaceAll('"', '""')}"\n`), cell).toMatchObject({ adds: 1, sample: [["A", "every 7 days", "Due in 3 days"]] });
    }
  });
});
