// The timeline of notes: the days, what stands over them, where their cards lie, and the strip's bars.
import { afterEach, describe, expect, it } from "vitest";
import { SIZE, layoutCards } from "../src/cards/model";
import type { NoteView } from "../src/core";
import { barsOf, dayFor, dayName, quietWords, startOf, ticksIn, timelineOf, unitFor } from "../src/timeline/model";

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 12, 26, 15);
const note = (id: string, updatedAt: number, text = `Note ${id}\nsome words`): NoteView => ({ id, text, title: text.split("\n")[0] ?? "", pinned: false, createdAt: updatedAt, updatedAt }) as NoteView;
const rank = (n: NoteView) => n.updatedAt;
const all = [note("a", at(2026, 12, 26, 9)), note("b", at(2026, 12, 25)), note("c", at(2026, 12, 24, 23)), note("d", at(2026, 12, 24, 1)), note("e", at(2026, 11, 2)), note("f", at(2025, 3, 1))];

describe("the days", () => {
  const line = timelineOf([...all].reverse(), { now: NOW, rank });
  it("stand newest first, each with its notes newest first, by their names", () => {
    expect(line.map((g) => g.items.map((n) => n.id))).toEqual([["a"], ["b"], ["c", "d"], ["e"], ["f"]]);
    expect(line.map((g) => g.label).slice(0, 2)).toEqual(["Today", "Yesterday"]);
    expect(dayName(line[4]?.stop.day ?? 0, NOW)).toContain("2025");
    expect(line[2]?.label).not.toContain("2026");
  });
  it("name the month where it begins, with its notes, and a long quiet stretch before it", () => {
    expect(line.map((g) => g.stop.month?.notes)).toEqual([4, undefined, undefined, 1, 1]);
    expect(line.map((g) => g.stop.quiet)).toEqual([undefined, undefined, undefined, "Nothing for 7 weeks", "Nothing for 20 months"]);
    expect(quietWords(14)).toBe("Nothing for 2 weeks");
    expect(quietWords(800)).toBe("Nothing for 2 years");
  });
  it("has nothing after today when a clock ran ahead", () => {
    expect(timelineOf([note("x", at(2027, 1, 9))], { now: NOW, rank })[0]?.label).toBe("Today");
  });
  it("leave the room for what stands over them, and none for a date beside the cards", () => {
    const m = { width: 700, scale: 1, pictures: false }, over = layoutCards(line, m), beside = layoutCards(line, { ...m, beside: true });
    expect(over.rows[0]?.top).toBe(SIZE.month + SIZE.head);
    expect(beside.rows[0]?.top).toBe(SIZE.month);
    const e = beside.sections[3], first = beside.rows.find((r) => r.section === 3);
    expect((first?.top ?? 0) - (e?.top ?? 0)).toBe(SIZE.month + SIZE.quiet);
    expect(e?.stop?.month?.notes).toBe(1);
    expect(beside.left).toBe(0);
  });
});

describe("the strip", () => {
  it("takes days, weeks, months or quarters, by how far back the notes go", () => {
    expect([at(2026, 12, 1), at(2026, 1, 1), at(2020, 1, 1), at(2005, 1, 1)].map((d) => unitFor(d, NOW))).toEqual(["day", "week", "month", "quarter"]);
  });
  it("counts every note once, ends today, and is never less than two weeks", () => {
    const days = (l: NoteView[]) => timelineOf(l, { now: NOW, rank }).map((g) => ({ day: g.stop.day, notes: g.items.length }));
    for (const some of [all, all.slice(0, 1), all.slice(0, 4), [note("old", at(2003, 5, 5)), ...all]]) {
      const bars = barsOf(days(some), NOW, 1);
      expect(bars.reduce((n, b) => n + b.notes, 0)).toBe(some.length);
      expect(bars.length).toBeGreaterThanOrEqual(14);
      expect(bars.at(-1)?.to).toBeGreaterThan(NOW);
      expect(bars.at(-1)?.from).toBeLessThanOrEqual(NOW);
      bars.forEach((b, i) => { if (i) expect(b.from).toBe(bars[i - 1]?.to); });
    }
    expect(barsOf([], NOW, 1)).toHaveLength(14);
  });
  it("says a few times under it, none over another", () => {
    const bars = barsOf([{ day: at(2025, 6, 1), notes: 1 }], NOW, 1), ticks = ticksIn(bars, 640, 44);
    expect(ticks.length).toBeGreaterThan(3);
    ticks.forEach((t, i) => { if (i) expect(t.at - (ticks[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(44); });
    expect(ticks.some((t) => t.words === "2026")).toBe(true);
  });
  it("goes to the newest day of a bar, or the nearest there is", () => {
    const days = [at(2026, 12, 24, 0), at(2026, 12, 22, 0), at(2026, 11, 2, 0)], week = { from: at(2026, 12, 21, 0), to: at(2026, 12, 28, 0), notes: 2, name: "" };
    expect(dayFor(week, days)).toBe(days[0]);
    expect(dayFor({ ...week, from: at(2026, 11, 9, 0), to: at(2026, 11, 16, 0) }, days)).toBe(days[2]);
    expect(dayFor(week, [])).toBeUndefined();
  });
});

describe("where the clocks go forward at midnight", () => {
  const was = process.env.TZ;
  afterEach(() => { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; });
  it("the notes of each day after it are counted under that day, not the one before", () => {
    process.env.TZ = "Africa/Cairo"; // 24 April 2026 begins at 01:00
    const at = (d: number) => startOf(new Date(2026, 3, d, 12).getTime()), now = new Date(2026, 3, 28, 9).getTime();
    expect(new Date(at(24)).getHours()).toBe(1);
    const bars = barsOf([{ day: at(28), notes: 3 }, { day: at(26), notes: 2 }, { day: at(23), notes: 1 }], now, 1, "day");
    expect(bars.filter((b) => b.notes).map((b) => [new Date(b.from).getDate(), b.notes])).toEqual([[23, 1], [26, 2], [28, 3]]);
    expect(bars.at(-1)?.from).toBe(at(28));
  });
});
