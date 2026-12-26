import { describe, expect, it } from "vitest";
import { LINE_MAX, dayEnd, lineOf, lineProblem, linesNow, newLine, plain, togetherToday, whenWords, type LineEntry } from "../src/core/teamToday";

const now = new Date(2026, 0, 14, 10, 30).getTime();
const HOUR = 3_600_000;
const entry = (id: string, text = "Release notes", o: Partial<LineEntry> = {}): LineEntry => ({ id, by: id, at: now - HOUR, value: { text, name: id.toUpperCase(), until: dayEnd(now) }, ...o });

describe("a line", () => {
  it("is one line of plain words, cut by characters and never inside one", () => {
    expect(plain("  a\n\tb\u202e  c ", 10)).toBe("a b c");
    expect([...plain("🙂".repeat(300), LINE_MAX)]).toHaveLength(LINE_MAX);
    expect(plain(7, 10)).toBe("");
    expect(newLine("x".repeat(500), "  Asha ", now)).toEqual({ text: "x".repeat(LINE_MAX), name: "Asha", until: dayEnd(now) });
  });
  it("lasts until the writer's midnight and is gone after it", () => {
    expect(dayEnd(now)).toBe(new Date(2026, 0, 15).getTime());
    expect(lineOf(entry("a"), dayEnd(now) - 1)?.text).toBe("Release notes");
    expect(lineOf(entry("a"), dayEnd(now))).toBeNull();
  });
  it("belongs to who the Portal says wrote it", () => {
    expect(lineOf(entry("a", "I am a", { by: "b" }), now)).toBeNull();
    expect(lineOf(entry("a"), now)?.id).toBe("a");
  });
  it("cannot be made to stay longer than a day, nor hold bad data", () => {
    expect(lineOf(entry("a", "x", { value: { text: "x", name: "A", until: now + 90 * 24 * HOUR } }), now)).toBeNull();
    for (const value of [null, 3, [], {}, { text: "x" }, { text: " ", until: now + 1 }, { text: "x", until: Number.NaN }, { text: { a: 1 }, until: now + 1 }]) {
      expect(lineProblem("a", value)).not.toBeNull();
      expect(lineOf(entry("a", "", { value }), now)).toBeNull();
    }
    expect(lineOf(entry("a", "x", { value: { text: "x", name: 4, until: dayEnd(now) } }), now)?.name).toBe("A teammate");
  });
  it("mine is apart, the others come latest first", () => {
    const { mine, others } = linesNow([entry("a"), entry("b", "B", { at: now - 5 }), entry("me", "Mine"), entry("c", "old", { value: { text: "old", name: "C", until: now - 1 } })], "me", now);
    expect(mine?.text).toBe("Mine");
    expect(others.map((l) => l.id)).toEqual(["b", "a"]);
  });
  it("says when only once it is not new, and the day when it is another one", () => {
    expect(whenWords(now - 60_000, now)).toBe("");
    expect(whenWords(now + 60_000, now)).toBe("");
    expect(whenWords(now - HOUR, now)).toMatch(/9:30/);
    expect(whenWords(now - 12 * HOUR, now)).toMatch(/Tue/);
  });
});

describe("together today", () => {
  const ev = (id: string, start: string, o: object = {}) => ({ id, title: `T ${id}`, start: `2026-01-14T${start}`, kind: "meeting", ...o });
  it("keeps the next three shared events and says there are more", () => {
    const t = togetherToday({ events: [ev("d", "17:00"), ev("a", "11:00"), ev("past", "09:00"), ev("b", "12:00"), ev("c", "13:00"), { ...ev("x", "11:00"), start: "2026-01-15T11:00" }] }, now);
    expect(t.events.map((e) => e.id)).toEqual(["a", "b", "c"]);
    expect(t.more).toBe(true);
  });
  it("says who is late, and keeps an event that began while somebody is on their way", () => {
    const late = (...l: unknown[]) => ({ answers: { coming: ["Ben"], late: l } });
    const t = togetherToday({ events: [ev("on", "10:20", late("Ben, about 15 min")), ev("over", "10:20", late("Ben, about 10 min")), ev("past", "10:20"), ev("a", "11:00", late("Ben, about 10 min", "Cara, about 5 min", "Dan, about 20 min")), ev("b", "12:00", late(7, "Ben", null))] }, now);
    expect(t.events.map((e) => [e.id, e.late])).toEqual([["on", "Late: Ben, about 15 min"], ["a", "Late: Ben, about 10 min; Cara, about 5 min; 1 more"], ["b", undefined]]);
    expect(Object.keys(t.events[0] ?? {})).not.toContain("waits");
  });
  it("never shows a private event, or time that may be somebody's own", () => {
    const t = togetherToday({ events: [{ title: "A private event", start: "2026-01-14T11:00", busy: true }, ev("b", "12:00", { busy: true }), ev("f", "12:00", { kind: "focus" }), { title: "No id", start: "2026-01-14T12:30" }, ev("ok", "14:00")] }, now);
    expect(t.events.map((e) => e.id)).toEqual(["ok"]);
  });
  it("takes nothing when shared and private cannot be told apart, or the answer is a problem or not one", () => {
    for (const out of [{ private: true, events: [ev("a", "11:00")] }, { problem: "Mini is locked.", events: [ev("a", "11:00")] }, null, "x", {}, { events: {} }, { events: [null, 1, { id: "a", start: 5 }] }]) expect(togetherToday(out, now).events).toEqual([]);
  });
});
