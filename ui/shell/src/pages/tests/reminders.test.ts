// Reminders' rules: the groups, the clock of the last hour, and what a typed line makes.
import { describe, expect, it } from "vitest";
import { counting, grouped, previewOf, readReminders, readTyped, type Reminder } from "../reminders/logic";

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const NOW = at(24, 11, 20);
const r = (id: string, when: number | null, repeat: string | null = null): Reminder => ({ id, text: id, repeat, at: when });

describe("the list", () => {
  it("reads the answer, soonest first, and leaves out what it cannot read", () => {
    expect(readReminders({ reminders: [{ id: "b", text: "Tea", when: "Once", nextAt: 20 }, { id: "a", text: "Stretch", when: "Every 2 hours", nextAt: 10 }, { id: "", text: "x" }, null] }))
      .toEqual([{ id: "a", text: "Stretch", repeat: "Every 2 hours", at: 10 }, { id: "b", text: "Tea", repeat: null, at: 20 }]);
    expect(readReminders({})).toEqual([]);
  });
  it("is grouped by day, with the repeating ones last", () => {
    const all = [r("now", NOW - 1), r("today", at(24, 23, 59)), r("tomorrow", at(25, 0)), r("later", at(26, 9)), r("daily", at(24, 12), "Every day at 12:00")];
    expect(grouped(all, NOW).map((g) => [g.name, g.rows.map((x) => x.id).join()])).toEqual([["Now", "now"], ["Today", "today"], ["Tomorrow", "tomorrow"], ["Later", "later"], ["Repeating", "daily"]]);
    expect(grouped([], NOW)).toEqual([]);
  });
  it("counts down a one-time reminder in its last hour only", () => {
    expect(counting(r("a", NOW + 60_000), NOW)).toBe(true);
    expect(counting(r("a", NOW + 61 * 60_000), NOW)).toBe(false);
    expect(counting(r("a", NOW + 60_000, "Every hour"), NOW)).toBe(false);
    expect(counting(r("a", NOW - 1), NOW)).toBe(false);
  });
});

describe("the add field", () => {
  const read = (s: string) => readTyped(s, NOW, "dmy");
  it(`needs no "remind me to"`, () => {
    expect(read("call mum at 5pm")?.input).toEqual({ text: "Call mum", at: new Date(at(24, 17)).toISOString() });
    expect(read("remind me to call mum at 5pm")?.input).toEqual({ text: "Call mum", at: new Date(at(24, 17)).toISOString() });
    expect(read("timer 10 min for tea")?.input).toEqual({ text: "Tea", at: new Date(NOW + 600_000).toISOString() });
    expect(read("stretch every 2 hours")?.input).toMatchObject({ text: "Stretch", every: "2h" });
    expect(read("take vitamins every day at 9am")?.input).toMatchObject({ text: "Take vitamins", daily: "09:00" });
  });
  it("says what it will make, or what is missing", () => {
    expect(previewOf(read("call mum at 5pm")!)).toMatch(/^Call mum · Today, 5:00.PM$/);
    expect(previewOf(read("timer 10 min for tea")!)).toMatch(/^Tea · 10 minutes, until 11:30.AM$/);
    expect(read("call mum")?.ask).toBe(true);
    expect(previewOf(read("call mum")!)).toMatch(/^Say when too/);
    expect(read("")).toBeNull();
  });
});
