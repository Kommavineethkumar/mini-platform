// "Am I free next Thursday afternoon?" in the search box: which lines are a question, and what is answered (freeAsk.ts).
import { describe, expect, it } from "vitest";
import { answerOf, answerSaid, askSaid, openSaid, readAsk, toAdd, type FreeAsk, type Taken } from "../src/freeAsk";

// Tuesday 6 February 2024, 9:30 in the morning.
const on = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const now = on(6, 9, 30);
const read = (line: string, at = now) => readAsk(line, { now: at, weekStart: 1 });
const asked = (line: string, at = now): FreeAsk => { const a = read(line, at); if (!a) throw new Error(`"${line}" was not read`); return a; };
const takes = (title: string, start: number, end: number): Taken => ({ title, start, end });

describe("what is a question", () => {
  it("reads a day, a part of it and a time, with or without the words of a question", () => {
    expect(asked("thursday afternoon")).toMatchObject({ part: "afternoon", exact: false, start: on(8, 12), end: on(8, 18) });
    expect(asked("Am I free on Friday evening?")).toMatchObject({ part: "evening", start: on(9, 18), end: on(9, 22) });
    expect(asked("tomorrow")).toMatchObject({ part: null, start: on(7, 8), end: on(7, 22) });
    expect(asked("tonight")).toMatchObject({ start: on(6, 18), end: on(6, 22) });
    expect(asked("this afternoon")).toMatchObject({ start: on(6, 12), end: on(6, 18) });
    expect(asked("free thursday 3pm")).toMatchObject({ exact: true, start: on(8, 15), end: on(8, 16) });
    expect(asked("thursday 2-4pm")).toMatchObject({ exact: true, start: on(8, 14), end: on(8, 16) });
    expect(asked("what’s on 14 feb")).toMatchObject({ start: on(14, 8) });
  });
  it("means the next one once today's has passed, but not of a day that was named exactly", () => {
    expect(asked("tuesday morning", on(6, 15)).start).toBe(on(13, 8));
    expect(asked("today morning", on(6, 15)).start).toBe(on(6, 8));
  });
  it("leaves a search alone", () => {
    for (const line of ["", "mon", "sun", "standup", "Friday drinks", "every tuesday", "lunch", "budget 2024", "dinner with Sam tomorrow", "may"]) expect(read(line), line).toBeNull();
  });
});

describe("what is answered", () => {
  const afternoon = asked("thursday afternoon");
  it("gives the open times round what is planned", () => {
    const a = answerOf(afternoon, [takes("Retro", on(8, 13), on(8, 14)), takes("Call", on(8, 13, 30), on(8, 14, 30)), takes("Tomorrow", on(9, 13), on(9, 14))], now);
    expect(a.open).toEqual([{ start: on(8, 12), end: on(8, 13) }, { start: on(8, 14, 30), end: on(8, 18) }]);
    expect(a.taken.map((t) => t.title)).toEqual(["Retro", "Call"]);
    expect(answerSaid(afternoon, a)).toBe("You are free:");
  });
  it("says so when all of it is free, or none of it", () => {
    expect(answerSaid(afternoon, answerOf(afternoon, [], now))).toBe("You are free all afternoon.");
    const none = answerOf(afternoon, [takes("Workshop", on(8, 9), on(8, 17, 50))], now);
    expect(none.open).toEqual([]);
    expect(answerSaid(afternoon, none)).toBe("You are not free.");
  });
  it("answers yes or no about a time that was named", () => {
    const three = asked("thursday 3pm");
    expect(answerSaid(three, answerOf(three, [], now))).toBe("You are free.");
    const taken = answerOf(three, [takes("Call", on(8, 15, 30), on(8, 16, 30))], now);
    expect(taken.open).toEqual([]);
    expect(answerSaid(three, taken)).toBe("You are not free.");
  });
  it("says a whole day of something first, without taking the hours", () => {
    const a = answerOf(afternoon, [takes("Trip to Lisbon", on(7), on(10)), takes("Retro", on(8, 13), on(8, 14))], now);
    expect(a.days).toEqual(["Trip to Lisbon"]);
    expect(answerSaid(afternoon, a)).toBe("Trip to Lisbon, all day. Otherwise free:");
    expect(answerSaid(afternoon, answerOf(afternoon, [takes("Trip to Lisbon", on(7), on(10))], now))).toBe("Trip to Lisbon, all day. Nothing else then.");
  });
  it("counts from now today, and offers nothing of a time that has gone by", () => {
    const today = asked("today");
    const a = answerOf(today, [takes("Over", on(6, 8), on(6, 9))], on(6, 9, 40));
    expect(a.all).toBe(true);
    expect(a.open).toEqual([{ start: on(6, 9, 45), end: on(6, 22) }]);
    const morning = asked("today morning", on(6, 15));
    expect(answerOf(morning, [], on(6, 15))).toMatchObject({ over: true, open: [] });
    expect(answerSaid(morning, answerOf(morning, [], on(6, 15)))).toBe("That time has passed.");
  });
  it("says when, and takes an hour of an open time", () => {
    expect(askSaid(afternoon, now, true)).toBe("Thu, Feb 8, afternoon");
    expect(askSaid(asked("thursday 3pm"), now, true)).toBe("Thu, Feb 8, 3 – 4 PM");
    expect(openSaid({ start: on(7, 19), end: on(7, 22) }, asked("tomorrow"), true)).toBe("from 7 PM");
    expect(toAdd({ start: on(8, 14), end: on(8, 18) }, afternoon)).toEqual({ start: on(8, 14), end: on(8, 15) });
    expect(toAdd({ start: on(8, 14), end: on(8, 14, 30) }, afternoon)).toEqual({ start: on(8, 14), end: on(8, 14, 30) });
  });
});
