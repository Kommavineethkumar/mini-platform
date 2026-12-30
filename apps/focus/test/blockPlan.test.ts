import { afterEach, describe, expect, it } from "vitest";
import { addBlock, beginBlock, dayOf, noteCancelled, parsePlan, PLAN_MAX, removeBlock, stateOf, swapBlocks, timeNotes, timesFrom, type BlockPlan, type PlannedBlock } from "../src/blockPlan";

const b = (id: string, minutes = 25, more: Partial<PlannedBlock> = {}): PlannedBlock => ({ id, title: id.toUpperCase(), minutes, ...more });
const plan = (...blocks: PlannedBlock[]): BlockPlan => ({ day: "2026-06-03", blocks });
const T0 = "2026-06-03T09:00:00.000Z", T1 = "2026-06-03T10:00:00.000Z";
const zone = process.env.TZ;
afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });

describe("parsePlan", () => {
  it("keeps only what is a block, at most five", () => {
    const v = { day: "2026-06-03", blocks: [b("a"), b("a"), b("x", 5), b("y", 200), b("z", 25.5), null, { minutes: 25 }, b("c", 50, { startedAt: "nonsense", cancelled: true })] };
    expect(parsePlan(v, "2026-06-03")).toEqual(plan(b("a"), b("c", 50, { cancelled: true })));
    expect(parsePlan({ day: "2026-06-03", blocks: Array.from({ length: 9 }, (_, i) => b(`b${i}`)) }, "2026-06-03").blocks).toHaveLength(PLAN_MAX);
  });
  it("reads anything else as no plan, and another day's as over", () => {
    for (const v of [undefined, null, 3, [], { blocks: [] }, { day: "2026-06-03" }]) expect(parsePlan(v, "2026-06-03")).toEqual(plan());
    expect(parsePlan(plan(b("a")), "2026-06-04")).toEqual(plan());
  });
  it("keeps a block of the shortest length there is, and of the longest", () => {
    expect(parsePlan(plan(b("a", 10), b("b", 180), b("c", 9), b("d", 181)), "2026-06-03").blocks.map((x) => x.id)).toEqual(["a", "b"]);
  });
  it("keeps a task only when it reads as one", () => {
    const v = { day: "2026-06-03", blocks: [{ ...b("a"), task: { taskId: "t" } }] };
    expect(parsePlan(v, "2026-06-03", () => undefined).blocks[0]).toEqual(b("a"));
    expect(parsePlan(v, "2026-06-03", () => ({ taskId: "t", place: { workspace: "w" } })).blocks[0]?.task?.taskId).toBe("t");
  });
});

it("adds up to five, removes and swaps, and answers the same plan when nothing changes", () => {
  const five = plan(b("a"), b("b"), b("c"), b("d"), b("e"));
  expect(addBlock(five, b("f"), "2026-06-03")).toBe(five);
  expect(addBlock(plan(b("a")), b("b"), "2026-06-03").blocks.map((x) => x.id)).toEqual(["a", "b"]);
  expect(addBlock(plan(b("a")), b("b"), "2026-06-04")).toEqual({ day: "2026-06-04", blocks: [b("b")] });
  expect(swapBlocks(five, "a", "c").blocks.map((x) => x.id)).toEqual(["c", "b", "a", "d", "e"]);
  expect(swapBlocks(five, "a", "gone")).toBe(five);
  expect(removeBlock(five, "b").blocks).toHaveLength(4);
  expect(removeBlock(five, "gone")).toBe(five);
});

it("reads each block against the timer", () => {
  const begun = beginBlock(plan(b("a")), "a", T0).blocks[0];
  if (!begun) throw new Error("no block");
  expect(stateOf(b("a"), { status: "completed", startedAt: T0 })).toBe("todo");
  expect(stateOf(begun, { status: "active", startedAt: T0 })).toBe("now");
  expect(stateOf(begun, { status: "paused", startedAt: T0 })).toBe("now");
  expect(stateOf(begun, { status: "completed", startedAt: T0 })).toBe("done");
  expect(stateOf(begun, { status: "cancelled", startedAt: T0 })).toBe("todo");
  expect(stateOf(begun, { status: "active", startedAt: T1 })).toBe("done");
  // Not read since it began.
  expect(stateOf({ ...begun, startedAt: T1 }, { status: "completed", startedAt: T0 })).toBe("now");
  expect(stateOf(begun, undefined)).toBe("now");
  const noted = noteCancelled(plan(begun), T0, true);
  expect(stateOf(noted.blocks[0] ?? begun, { status: "active", startedAt: T1 })).toBe("todo");
  expect(noteCancelled(noted, T0, true)).toBe(noted);
  expect(noteCancelled(noted, T0, false)).toEqual(plan(begun));
  expect(beginBlock(noted, "a", T1).blocks[0]).toEqual({ ...b("a"), startedAt: T1 });
});

describe("times", () => {
  const read = (ms: number) => { const d = new Date(ms); return `${dayOf(ms).slice(8)} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
  const words = (from: Date, ...blocks: PlannedBlock[]) => timesFrom(blocks, from.getTime(), 5).map((t) => `${read(t.start)}-${read(t.end)}`);

  it("puts a break between blocks and none after the last", () => {
    expect(words(new Date(2026, 5, 3, 10), b("a"), b("b", 50), b("c", 15))).toEqual(["03 10:00-03 10:25", "03 10:30-03 11:20", "03 11:25-03 11:40"]);
    expect(timesFrom([], 0, 5)).toEqual([]);
  });

  it("reads right over midnight, and says that the plan clears", () => {
    const from = new Date(2026, 5, 3, 23, 20);
    expect(words(from, b("a"), b("b"))).toEqual(["03 23:20-03 23:45", "03 23:50-04 00:15"]);
    // The second begins before midnight, so it is not lost; a third would be.
    expect(timeNotes(timesFrom([b("a"), b("b")], from.getTime(), 5), from.getTime()).clears).toBe(false);
    expect(timeNotes(timesFrom([b("a"), b("b"), b("c")], from.getTime(), 5), from.getTime()).clears).toBe(true);
  });

  it("counts real minutes when the clocks go forward and back", () => {
    process.env.TZ = "America/New_York";
    const spring = new Date(2026, 2, 8, 1, 30);
    expect(words(spring, b("a"), b("b"))).toEqual(["08 01:30-08 01:55", "08 03:00-08 03:25"]);
    expect(timeNotes(timesFrom([b("a"), b("b")], spring.getTime(), 5), spring.getTime())).toEqual({ clears: false, clocks: true });
    const autumn = Date.UTC(2026, 10, 1, 5, 40); // 01:40, before the clocks go back at 02:00
    expect(words(new Date(autumn), b("a"), b("b"))).toEqual(["01 01:40-01 01:05", "01 01:10-01 01:35"]);
    expect(timeNotes(timesFrom([b("a")], new Date(2026, 5, 3, 10).getTime(), 5), new Date(2026, 5, 3, 10).getTime()).clocks).toBe(false);
  });
});
