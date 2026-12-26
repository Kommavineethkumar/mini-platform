// Rows under the values of a column, without their drawing: which column, which values, their order, what they add up to, and a long table.
import { newTable } from "@mini/tables/file";
import { answer } from "@mini/tables/ask";
import { describe, expect, it } from "vitest";
import { huesOf } from "../src/hues";
import { guess } from "../src/views/cardParts";
import { bestLanes, keeping, keptOf, lanesHues, lanesOf, MOST, REST, sumOn, usual } from "../src/views/lanes";

const sheet = async (columns: string[], rows: string[][]) => (await newTable({ columns, rows }, { dayFirst: true })).sheet(0);
const all = (n: number) => Array.from({ length: n }, (_, i) => i);
const said = (lanes: ReturnType<typeof lanesOf>) => lanes.map((l) => [l.name, l.rows]);

describe("rows under the values of a column", () => {
  it("reads a value whatever its case, keeps the order of the rows, and puts those without one last", async () => {
    const s = await sheet(["Task", "Status"], [["a", "Done"], ["b", "open"], ["c", ""], ["d", "Open "], ["e", "Open"], ["f", "In progress"]]);
    expect(said(lanesOf(s, [5, 4, 3, 2, 1, 0], 1))).toEqual([["Open", [4, 3, 1]], ["In progress", [5]], ["Done", [0]], ["No Status", [2]]]);
  });
  it("keeps the order that was set, also for a value no row has any more, and new ones come after it", async () => {
    const s = await sheet(["Task", "Status"], [["a", "Done"], ["b", "Open"], ["c", "Late"], ["d", ""]]);
    expect(said(lanesOf(s, all(4), 1, ["done", "Review", "OPEN", ""]))).toEqual([["Done", [0]], ["Review", []], ["Open", [1]], ["Late", [2]], ["No Status", [3]]]);
    expect(lanesOf(s, [1], 1).map((l) => l.rows.length)).toEqual([1, 0, 0, 0]);
  });
  it("knows the order of well known words and of numbered steps, and otherwise takes them as they come", () => {
    expect(usual(["done", "blocked", "to do", "doing"])).toEqual(["to do", "doing", "blocked", "done"]);
    expect(usual(["low", "urgent", "high", "medium"])).toEqual(["urgent", "high", "medium", "low"]);
    expect(usual(["step 10", "step 2", "step 1"])).toEqual(["step 1", "step 2", "step 10"]);
    expect(usual(["sam", "ann", "lin"])).toEqual(["sam", "ann", "lin"]);
  });
  it("gives the most common of many values a place and puts the rest together", async () => {
    const s = await sheet(["Task", "Owner"], all(100).flatMap((i) => (i < 40 ? [["x", `P${i}`], ["y", `P${i}`]] : [["x", `P${i}`]]))), lanes = lanesOf(s, all(s.rows), 1);
    expect([lanes.length, lanes.at(-1)?.key, lanes.at(-1)?.values, lanes[0].rows.length]).toEqual([MOST + 1, REST, 70, 2]);
    expect(lanes.reduce((n, l) => n + l.rows.length, 0)).toBe(s.rows);
    // One that the person asked for has its place all the same.
    expect(lanesOf(s, all(s.rows), 1, ["P99"])[0]).toMatchObject({ name: "P99", rows: [139] });
  });
  it("keeps every value's colour when one of them is emptied, and gives the same as the rest of the app while none is", async () => {
    const at = async (...states: string[]) => sheet(["Task", "Status"], states.map((x, i) => [`t${i}`, x])), full = await at("Open", "Done", "Late", "Review"), less = await at("Open", "Open", "Late", "Review"), order = ["Open", "Late", "Review", "Done"];
    const hues = (s: Awaited<ReturnType<typeof at>>) => { const h = lanesHues(lanesOf(s, all(4), 1, order)); return order.map(h); };
    expect(hues(less)).toEqual(hues(full));
    expect(hues(full)).toEqual(order.map(huesOf(full, 1)));
    expect(new Set(hues(full)).size).toBe(4);
  });
  it("adds up exactly, as an answer does, in the look of the column", async () => {
    const s = await sheet(["Status", "Amount"], [["Open", "$0.10"], ["Open", "$0.20"], ["Done", "$1,204.50"], ["Open", "TBC"], ["Late", ""], ...all(8).map((i) => ["Later", `$${i}.05`])]), lanes = lanesOf(s, all(s.rows), 0);
    const by = answer(s, { measure: { of: "sum", column: 1 }, by: { column: 0 }, only: [] }).groups;
    expect(lanes.map((l) => sumOn(s, 1, l.rows))).toEqual([{ shown: "$0.30", out: 1 }, { shown: "–", out: 0 }, { shown: "$28.40", out: 0 }, { shown: "$1,204.50", out: 0 }]);
    for (const l of lanes) expect(sumOn(s, 1, l.rows).shown).toBe(by.find((g) => g.label === l.name)?.shown);
  });
  it("is quick with 200,000 rows", async () => {
    const words = ["Open", "Done", "Late", "Review"], s = await sheet(["Task", "Status", "Amount"], all(200_000).map((i) => [`Task ${i}`, words[i % 4], String(i % 100)])), rows = all(200_000);
    lanesOf(s, rows, 1); sumOn(s, 2, rows);
    const from = performance.now(), lanes = lanesOf(s, rows, 1), sums = lanes.map((l) => sumOn(s, 2, l.rows).shown);
    expect(performance.now() - from).toBeLessThan(250);
    expect([lanes.map((l) => l.rows.length), sums[0]]).toEqual([[50_000, 50_000, 50_000, 50_000], "2,400,000"]);
  }, 30_000);
});

describe("which column", () => {
  it("takes a few values that come back, a name like Status first, and none where every value is another", async () => {
    const rows = all(12).map((i) => [`Task ${i}`, ["Lin", "Sam", "Ann"][i % 3], ["Open", "Done"][i % 2], `Note about ${i}`]);
    expect(bestLanes(await sheet(["Task", "Owner", "Status", "Note"], rows))).toBe(2);
    expect(bestLanes(await sheet(["Task", "Owner", "Thing", "Note"], rows))).toBe(1);
    expect(bestLanes(await sheet(["Task", "Note"], rows.map((r) => [r[0], r[3]])))).toBe(-1);
    expect(bestLanes(await sheet(["Task", "Status"], rows.map((r) => [r[0], ""])))).toBe(1);
  });
  it("names a card by its task and colours what sorts", async () => {
    const s = await sheet(["Id", "Task", "Owner", "Status", "Amount"], all(12).map((i) => [`A-${i}`, `Do thing ${i}`, ["Lin", "Sam"][i % 2], ["Open", "Done"][i % 2], `$${i}`]));
    expect(guess(s, 3)).toMatchObject({ title: 1, show: [0, 2, 4], edge: 3 });
    expect(guess(s, 3).chips).toEqual([2, 3]);
  });
});

it("keeps the order of the last few columns that were chosen, and reads nothing else from storage", async () => {
  const s = await sheet(["A", "B", "C", "D"], [["1", "2", "3", "4"]]);
  let per: unknown;
  for (const c of [0, 1, 2, 3]) per = keeping(s, per, c, { order: [`v${c}`] });
  expect([keptOf(s, per, 3), keptOf(s, per, 1), keptOf(s, per, 0)]).toEqual([{ order: ["v3"], shut: [] }, { order: ["v1"], shut: [] }, { order: [], shut: [] }]);
  for (const bad of [null, "x", [4], [{ by: 3, order: 5 }], [{ by: { col: "A" }, order: [1, {}] }]]) expect(keptOf(s, bad, 0)).toEqual({ order: [], shut: [] });
});
