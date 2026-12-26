// Plan today puts its tasks in the schedule one after another: the words it says, and what stops it.
import { describe, expect, it, vi } from "vitest";
import { type Placing, placeAll, placedWords, takeBackAll } from "../src/planPlaces";
import { type Slot, plannedAt } from "../src/taskTime";

const slot = (day: string, hour: number): Slot => { const [y = 0, m = 1, d = 1] = day.split("-").map(Number), start = new Date(y, m - 1, d, hour).getTime(); return { day, stamp: `${day}T${String(hour).padStart(2, "0")}:00`, start, end: start + 1_800_000 }; };
const TODAY = "2026-12-24", tasks = ["a", "b", "c"].map((id) => ({ id, title: `Task ${id}`, minutes: 30 }));
const way = (o: Partial<Parameters<typeof placeAll>[1]> = {}) => { let n = 0; return { still: () => true, next: vi.fn(async () => slot(TODAY, 14 + n)), add: vi.fn(async () => ({ id: `e${++n}`, version: n })), ...o }; };

describe("placing", () => {
  it("asks for each time only after the one before was taken", async () => {
    const w = way(), r = await placeAll(tasks, w);
    expect(r.made.map((m) => [m.task, m.id, m.slot.stamp.slice(11)])).toEqual([["a", "e1", "14:00"], ["b", "e2", "15:00"], ["c", "e3", "16:00"]]);
    expect(placedWords(r, TODAY)).toBe("3 tasks are in your schedule now.");
  });
  it("goes on past a task with no time, and stops at a refusal, a silence and a workspace that was left", async () => {
    const some = await placeAll(tasks, way({ next: async () => null }));
    expect([some.made.length, placedWords(some, TODAY)]).toEqual([0, "No open time is long enough for 3 of them."]);
    let k = 0;
    const waits = way({ add: vi.fn(async () => (k++ ? "It waits for your approval in Mini." : { id: "e", version: 1 })) });
    expect(placedWords(await placeAll(tasks, waits), TODAY)).toBe("1 task is in your schedule now. The rest were not added. It waits for your approval in Mini.");
    expect(waits.add).toHaveBeenCalledTimes(2);
    expect(placedWords(await placeAll(tasks, way({ next: async () => undefined })), TODAY)).toBe("Schedule did not answer.");
    const left = way({ still: () => false }), asked = vi.mocked(left.next);
    expect([(await placeAll(tasks, left)).made, asked.mock.calls.length]).toEqual([[], 0]);
  });
  it("says what went to another day", () => {
    const made = (...days: string[]): Placing => ({ made: days.map((d, i) => ({ id: `e${i}`, version: 1, task: `${i}`, slot: slot(d, 9) })), without: [], problem: "" });
    expect(placedWords(made(TODAY, "2026-12-25"), TODAY)).toBe("2 tasks are in your schedule now. For 1 of them the next open time was on another day.");
    expect(placedWords(made("2026-12-25"), TODAY)).toBe("1 task is in your schedule now. The next open time was on another day.");
    expect([slot(TODAY, 14), slot("2026-12-25", 9), slot("2026-12-28", 9)].map((s) => plannedAt(s, TODAY))).toEqual(["Planned 2:00 PM", "Planned tomorrow 9:00 AM", "Planned Mon 9:00 AM"]);
  });
  it("takes back what it can, and names what stays", async () => {
    const { made } = await placeAll(tasks, way());
    expect(await takeBackAll(made, async () => true)).toEqual({ left: [], words: "3 tasks taken off your schedule." });
    const r = await takeBackAll(made, async (e) => e.id !== "e2");
    expect([r.left.map((m) => m.id), r.words]).toEqual([["e2"], "2 tasks taken off your schedule. 1 event could not be taken off. Open it in Schedule."]);
  });
});
