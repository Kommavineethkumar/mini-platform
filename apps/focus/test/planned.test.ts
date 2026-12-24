import { describe, expect, it } from "vitest";
import { blocksOf, laterWords, leadWords, lengthOf, parseSkips, picksOf, planOf, taskIdOf, withoutSkip, withSkip } from "../src/planned";

const at = (h: number, m = 0) => new Date(2026, 5, 3, h, m).getTime(), DAY = "2026-06-03";
const block = (id: string, title: string, start: number, end: number, taskId?: string) => ({ id, title, start, end, day: DAY, ...(taskId ? { taskId } : {}) });
const none = picksOf(undefined, DAY);
const plan = (blocks: unknown[], tasks: unknown[], now: number, fin?: Parameters<typeof planOf>[3]) => planOf(blocksOf({ blocks, now }), picksOf({ day: DAY, tasks }, DAY), now, fin);
const titles = (p: ReturnType<typeof planOf>) => [p.lead?.title, ...p.later.map((t) => t.title)];

describe("what the plan says now", () => {
  it("is the time block that is on, then the next one, then the first open task picked for today", () => {
    const blocks = [block("b", "Later", at(14), at(15)), block("a", "Now", at(10), at(11))], tasks = [{ id: "tsk_1", title: "Done one", done: true }, { id: "tsk_2", title: "Picked", done: false }];
    expect(titles(plan(blocks, tasks, at(10, 20)))).toEqual(["Now", "Later", "Picked"]);
    expect(titles(plan(blocks, tasks, at(11, 5)))).toEqual(["Later", "Picked"]);
    expect(titles(plan(blocks, tasks, at(15)))).toEqual(["Picked"]);
    expect(titles(plan([], [], at(15)))).toEqual([undefined]);
  });
  it("counts a block with under five minutes left as over, and never shows tomorrow's", () => {
    expect(plan([block("a", "Now", at(10), at(11))], [], at(10, 55)).lead?.title).toBe("Now");
    expect(plan([block("a", "Now", at(10), at(11))], [], at(10, 56)).lead).toBeUndefined();
    expect(plan([block("a", "Tomorrow", at(34), at(35))], [], at(10)).lead).toBeUndefined();
  });
  it("names each task once, by its id or else its title, and keeps two tasks of the same title apart", () => {
    const blocks = [block("a", "Write it", at(10), at(11), "tsk_1"), block("b", "Write it", at(13), at(14), "tsk_1"), block("c", "Read", at(15), at(16))];
    expect(plan(blocks, [{ id: "tsk_1", title: "Write it" }, { id: "tsk_2", title: " READ " }, { id: "tsk_3", title: "Write it" }], at(10)).later.map((t) => t.key)).toEqual([`block:c:${at(15)}`, "task:tsk_3"]);
  });
  it("leaves out a block whose task is done, and shows three later ones at most", () => {
    const blocks = Array.from({ length: 6 }, (_, i) => block(`b${i}`, `T${i}`, at(10 + i), at(11 + i), `tsk_${i}`));
    expect(titles(plan(blocks, [{ id: "tsk_0", title: "T0", done: true }], at(10)))).toEqual(["T1", "T2", "T3", "T4"]);
  });
  it("does not offer the block just finished, but does offer the same title later in the day", () => {
    const blocks = [block("a", "Focus time", at(10), at(11)), block("b", "Focus time", at(14), at(15))];
    expect(plan(blocks, [], at(10, 30), { title: "focus  time", completedAt: at(10, 25) }).lead?.key).toBe(`block:b:${at(14)}`);
    expect(plan([], [{ id: "tsk_1", title: "A" }, { id: "tsk_2", title: "B" }], at(10), { title: "x", taskId: "tsk_1", completedAt: at(9) }).lead?.title).toBe("B");
  });
  it("takes nothing from an answer without the shape, or from another day's list", () => {
    for (const bad of [null, 3, [], { blocks: 1 }, { blocks: [null, 4, {}, { id: "a", title: "x", start: "1", end: 2 }, { id: "a", title: "x", start: 5, end: 5 }, { id: "a", title: " ", start: 1, end: 2 }] }]) expect(blocksOf(bad)).toEqual([]);
    expect(picksOf({ day: "2026-06-02", tasks: [{ id: "tsk_1", title: "Old" }] }, DAY)).toEqual(none);
    expect(picksOf({ day: DAY, tasks: [null, { id: "bad id", title: "x" }, { id: "tsk_1", title: "ok", minutes: -4 }, { id: "tsk_1", title: "again" }] }, DAY).open).toEqual([{ key: "task:tsk_1", title: "ok", taskId: "tsk_1" }]);
    expect(blocksOf({ blocks: [block("a", `a\u202e\n${"x".repeat(400)}`, 1, 2)] })[0]?.title).toHaveLength(200);
  });
});

it("ends a block with the time block that is on, and stays between 10 and 180 minutes", () => {
  const b = { key: "k", title: "t", start: at(10), end: at(11) };
  expect(lengthOf(b, at(10, 13), 25)).toBe(47);
  expect(lengthOf(b, at(10, 53), 25)).toBe(10);
  // Never a moment past its end, where the next one may start.
  expect(lengthOf(b, at(10, 13) - 20_000, 25)).toBe(47);
  // An event before that ends it sooner; one straight after leaves it alone, and so does one that is too close.
  const event = (h: number, m: number) => ({ title: "Review", start: at(h, m), team: false });
  expect(lengthOf(b, at(10), 25, event(10, 45))).toBe(40);
  expect(lengthOf(b, at(10), 25, event(11, 0))).toBe(60);
  expect(lengthOf(b, at(10), 25, event(10, 12))).toBe(60);
  expect(lengthOf(b, at(9), 25)).toBe(60);
  expect(lengthOf({ ...b, end: at(16) }, at(10), 25)).toBe(180);
  expect(lengthOf({ key: "k", title: "t", minutes: 90 }, at(10), 25)).toBe(90);
  expect(lengthOf({ key: "k", title: "t" }, at(10), 50)).toBe(50);
});

it("says when in words", () => {
  const b = { key: "k", title: "t", start: at(10), end: at(11) }, time = (ms: number) => `${new Date(ms).getHours()}h`;
  expect(leadWords(b, at(10), time)).toBe("Planned now, until 11h");
  expect(leadWords(b, at(9), time)).toBe("Planned next, 10h to 11h");
  expect(leadWords({ key: "k", title: "t" }, at(9), time)).toBe("Next on your list for today");
  expect([laterWords(b, at(9), time), laterWords(b, at(10), time), laterWords({ key: "k", title: "t" }, at(9), time)]).toEqual(["10h to 11h", "Until 11h", ""]);
});

it("remembers what was put aside for today only", () => {
  const s = withSkip(parseSkips(undefined, at(10)), "a");
  expect(s).toEqual({ day: DAY, keys: ["a"] });
  expect(withSkip(s, "a")).toBe(s);
  expect(parseSkips(s, at(23)).keys).toEqual(["a"]);
  expect(parseSkips(s, at(24)).keys).toEqual([]);
  expect(withoutSkip(s, "a").keys).toEqual([]);
  expect(parseSkips({ day: DAY, keys: [1, "b"] }, at(1)).keys).toEqual(["b"]);
});

it("takes a task id only when it looks like one", () => {
  expect([taskIdOf("tsk_1a"), taskIdOf(""), taskIdOf("a b"), taskIdOf(4), taskIdOf("x".repeat(101)), taskIdOf("<b>")]).toEqual(["tsk_1a", "", "", "", "", ""]);
});
