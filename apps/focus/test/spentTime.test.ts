import { homeOf } from "@mini/types/region";
import { describe, expect, it } from "vitest";
import { KEPT_BLOCKS, shownRows, spentOf, weekBefore, weekOf, weekSaid, weekStart, weekText, type Spent } from "../src/spentTime";

// Weeks begin on Monday where these are read, whatever this computer says.
Object.assign(globalThis, { miniHome: homeOf({ country: "GB" }) });

// Wednesday 3 June 2026, 12:00. That week began on Monday 1 June.
const NOW = new Date(2026, 5, 3, 12).getTime(), day = (d: number, h = 9) => new Date(2026, 5, d, h).getTime();
const s = (title: string, minutes: number, at: number, taskId?: string): Spent => ({ title, minutes, at, ...(taskId ? { taskId } : {}) });
const say = (m: number) => `${m} min`;
const list = (...x: Spent[]) => x.sort((a, b) => b.at - a.at);
const thisWeek = (x: Spent[]) => weekOf(x, weekStart(NOW), Number.POSITIVE_INFINITY);

describe("minutes by task", () => {
  it("counts titles that differ in case or spaces as one, a task by its id, and puts the largest first", () => {
    const w = thisWeek(list(s("Email", 20, day(1)), s("  email ", 10, day(2)), s("Spec", 25, day(1), "tsk_1"), s("Spec, renamed", 30, day(2), "tsk_1"), s("", 5, day(3))));
    expect(w.rows).toEqual([
      { key: "task:tsk_1", title: "Spec, renamed", minutes: 55, blocks: 2 },
      { key: "title:email", title: "  email ", minutes: 30, blocks: 2 },
      { key: "title:", title: "Without a title", minutes: 5, blocks: 1 },
    ]);
    expect([w.minutes, w.blocks]).toEqual([90, 5]);
  });
  it("puts a block with no task beside the one task of that title, and keeps two tasks of one title apart", () => {
    expect(thisWeek(list(s("Spec", 10, day(1)), s("spec", 25, day(2), "tsk_1"))).rows).toHaveLength(1);
    expect(thisWeek(list(s("Spec", 10, day(1)), s("spec", 25, day(2), "tsk_1"), s("Spec", 5, day(2), "tsk_2"))).rows.map((r) => r.key)).toEqual(["task:tsk_1", "title:spec", "task:tsk_2"]);
  });
  it("adds the tail up as one, but never one alone", () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `${i}`, title: `${i}`, minutes: 50 - i, blocks: 1 }));
    expect(shownRows(rows(6))).toEqual({ rows: rows(6) });
    expect(shownRows(rows(8))).toEqual({ rows: rows(5), other: { things: 3, minutes: 45 + 44 + 43, blocks: 3 } });
  });
});

describe("the week", () => {
  it("begins on Sunday for someone whose weeks do, as in Schedule", () => {
    const home = globalThis as { miniHome?: unknown }, was = home.miniHome;
    home.miniHome = homeOf({ country: "US" });
    try {
      expect(new Date(weekStart(new Date(2026, 5, 3, 12).getTime())).toDateString()).toBe("Sun May 31 2026");
      expect(new Date(weekStart(new Date(2026, 4, 31, 12).getTime())).toDateString()).toBe("Sun May 31 2026");
      expect(new Date(weekStart(new Date(2026, 5, 3, 12).getTime(), 1)).toDateString()).toBe("Sun May 24 2026");
    } finally { home.miniHome = was; }
  });
  it("begins on Monday, over a clock change too", () => {
    expect(new Date(weekStart(NOW)).toDateString()).toBe("Mon Jun 01 2026");
    expect(new Date(weekStart(new Date(2026, 5, 7, 23).getTime())).toDateString()).toBe("Mon Jun 01 2026");
    for (let d = 0; d < 370; d++) { const t = new Date(2026, 0, d, 15).getTime(), m = new Date(weekStart(t, 1)); expect([m.getDay(), m.getHours()]).toEqual([1, 0]); expect(new Date(weekBefore(t)).getHours()).toBe(15); }
  });
  it("is held against the same stretch of last week, in one sentence", () => {
    const last = [s("a", 30, new Date(2026, 4, 26, 9).getTime()), s("a", 60, new Date(2026, 4, 29, 9).getTime())];
    expect(weekSaid("this", list(s("a", 50, day(1)), ...last), NOW, say)).toBe("50 min in 1 block so far this week, 20 min more than by this time last week.");
    expect(weekSaid("this", list(s("a", 10, day(1)), s("a", 10, day(2)), ...last), NOW, say)).toBe("20 min in 2 blocks so far this week, 10 min less than by this time last week.");
    expect(weekSaid("this", list(s("a", 30, day(1)), ...last), NOW, say)).toBe("30 min in 1 block so far this week, the same as by this time last week.");
    expect(weekSaid("this", list(s("a", 30, day(1))), NOW, say)).toBe("30 min in 1 block so far this week, and none last week.");
    expect(weekSaid("this", list(...last), NOW, say)).toBe("No finished blocks yet this week. By this time last week it was 30 min.");
    expect(weekSaid("this", [], NOW, say)).toBe("No finished blocks yet this week.");
    expect(weekSaid("last", list(...last), NOW, say)).toBe("90 min in 2 blocks last week.");
    expect(weekSaid("last", [], NOW, say)).toBe("No finished blocks last week.");
    expect(weekSaid("this", list(s("a", 0, day(1))), NOW, say)).toBe("Under 1 min in 1 block so far this week, and none last week.");
  });
  it("says when it may be missing blocks: only when the list is full and starts inside it", () => {
    const full = (from: number) => Array.from({ length: KEPT_BLOCKS }, (_, i) => s("a", 1, from + (KEPT_BLOCKS - i) * 60_000));
    expect(thisWeek(full(day(2))).since).toBeDefined();
    expect(thisWeek(full(day(2)).slice(1)).since).toBeUndefined();
    expect(thisWeek(full(new Date(2026, 4, 31, 20).getTime())).since).toBeUndefined();
    // Last week cannot be told from what is left, so nothing is held against it.
    expect(weekSaid("this", full(day(2)), NOW, say)).toBe("200 min in 200 blocks so far this week.");
  });
  it("copies as text, every row", () => {
    const w = weekOf(list(s("Email", 20, day(1)), s("Spec", 40, day(2))), weekStart(NOW), Number.POSITIVE_INFINITY);
    expect(weekText(w, "60 min.", say, (ms) => new Date(ms).toDateString())).toBe("Focus, Mon Jun 01 2026 to Sun Jun 07 2026\n60 min.\n\n- Spec: 40 min · 1 block\n- Email: 20 min · 1 block");
  });
});

it("reads the kept blocks and drops anything without a time", () => {
  expect(spentOf({ digests: [{ title: " A  b ", completedAt: new Date(day(1)).toISOString(), focusedMin: 5, linkedTaskId: "tsk_1" }, { completedAt: "x", focusedMin: 1 }, null, { completedAt: new Date(day(2)).toISOString(), focusedMin: 3 }] })).toEqual([{ title: "", minutes: 3, at: day(2) }, { title: "A b", minutes: 5, at: day(1), taskId: "tsk_1" }]);
  expect(spentOf({})).toBeNull();
});
