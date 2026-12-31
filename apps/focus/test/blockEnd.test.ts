import { describe, expect, it } from "vitest";
import { endAsTyped, endsWithin, minutesWith, typedOf, wentOn, withBlock, withEnd, withoutBlock, type Ended } from "../src/blockEnd";

const at = (h: number, m = 0, day = 3) => new Date(2026, 5, day, h, m).getTime();
const block = (start: number, min: number, focused = min, title = "Rota"): Ended => ({ id: new Date(start).toISOString(), title, completedAt: new Date(start + min * 60_000).toISOString(), focusedMin: focused, plannedMin: min });
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };

describe("when a block really ended", () => {
  it("offers what was worked since the last block ran out, for a while and on the same day only", () => {
    const list = [block(at(10), 25), block(at(8), 50)];
    expect(wentOn(list, at(10, 29))).toBeNull();
    expect(wentOn(list, at(10, 48))).toEqual({ block: list[0], minutes: 23 });
    expect(wentOn(list, at(13, 26))).toBeNull();
    expect(wentOn([block(at(23, 20), 30)], at(0, 10, 4))).toBeNull();
    // One finished early was stopped on purpose.
    expect(wentOn([block(at(10), 25, 12)], at(10, 48))).toBeNull();
    expect(wentOn([], at(10))).toBeNull();
  });

  it("keeps an end between the block's start and the next block or now", () => {
    const a = block(at(10), 25), b = block(at(11), 25), range = must(endsWithin(a, [b, a], at(12)));
    expect(range).toEqual({ from: at(10, 1), to: at(11) });
    expect(endAsTyped("10:48", range)).toBe(at(10, 48));
    for (const bad of ["11:01", "10:00", "", "25:00", "ten"]) expect(endAsTyped(bad, range)).toBeNull();
    const late = must(endsWithin(block(at(23, 50), 5), [], at(1, 0, 4)));
    expect(endAsTyped("00:15", late)).toBe(at(0, 15, 4));
    expect(typedOf(at(9, 5))).toBe("09:05");
    expect(endsWithin({ ...a, id: "not a time" }, [], at(12))).toBeNull();
  });

  it("takes a time that comes twice, the night the clocks go back, as the one that fits", () => {
    const prior = process.env.TZ;
    try {
      for (const [zone, began, ended, now, typed] of [
        ["America/New_York", "2026-11-01T01:40:00-04:00", "2026-11-01T01:15:00-05:00", "2026-11-01T01:30:00-05:00", "01:15"],
        ["Australia/Lord_Howe", "2026-04-05T01:50:00+11:00", "2026-04-05T01:45:00+10:30", "2026-04-05T01:50:00+10:30", "01:45"],
      ] as const) {
        process.env.TZ = zone;
        const range = must(endsWithin(block(Date.parse(began), 25), [], Date.parse(now)));
        expect(endAsTyped(typed, range)).toBe(Date.parse(ended));
      }
    } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
  });

  it("moves the minutes with the end, and what a pause took off stays off", () => {
    const paused = block(at(10), 50, 31);
    expect(minutesWith(paused, at(11, 5))).toBe(46);
    expect(minutesWith(paused, at(10, 30))).toBe(11);
    expect(minutesWith(paused, at(10, 5))).toBe(0);
  });

  it("changes that record alone, and refuses one that is not as it was shown", () => {
    const a = block(at(10), 25), other = { id: "x", odd: true }, log = [other, { ...a, startedAt: a.id, linkedTaskId: "t1", summary: "old" }];
    const next = withEnd(log, a, at(10, 48));
    expect(next[0]).toBe(other);
    expect(next[1]).toMatchObject({ linkedTaskId: "t1", startedAt: a.id, focusedMin: 48, plannedMin: 25, summary: 'Focused 48 min on "Rota"', completedAt: new Date(at(10, 48)).toISOString() });
    expect(() => withEnd(next, a, at(10, 50))).toThrow("changed since");
    expect(() => withEnd(undefined, a, at(10, 50))).toThrow();
  });

  it("takes one record out and puts it back where it stood, once", () => {
    const [a, b, c] = [block(at(9), 25), block(at(10), 25), block(at(11), 25)], log = [a, { ...b, linkedTaskId: "t1" }, c];
    const { log: left, gone } = withoutBlock(log, b);
    expect(left).toEqual([a, c]);
    expect(withBlock(left, gone)).toEqual(log);
    expect(withBlock(log, gone)).toEqual(log);
    expect(withBlock(undefined, gone)).toEqual([gone]);
    expect(() => withoutBlock(left, b)).toThrow("changed since");
  });
});
