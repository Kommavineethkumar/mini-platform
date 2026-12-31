// "How full each day is": what counts as booked, the few words for it, and when the week gets a sentence.
import { describe, expect, it } from "vitest";
import { dayLoads, weekSaid } from "../src/dayLoad";
import { labsOf } from "../src/labs";
import { addDays, expandEvents, weekDays, type Person, type ScheduleEvent, type Stored } from "../src/model";

const me: Person = { id: "u1", name: "Rico" };
const asha: Person = { id: "u2", name: "Asha" };
// Monday is 5 February 2024.
const on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const stored = (id: string, o: Partial<ScheduleEvent>, mine = false): Stored =>
  ({ id, private: mine, readOnly: false, value: { title: id, kind: "meeting", start: on(7, 9), end: on(7, 10), host: me, attendees: [], ...o } });
const at = (events: Stored[], now: number, who: Person | null = me, week = weekDays(now, 1)) => {
  const occurrences = expandEvents(events, { start: week[0] ?? 0, end: addDays(week[6] ?? 0, 1) });
  const loads = dayLoads(occurrences, week, who, now);
  return { loads, words: loads.map((l) => l.words), said: weekSaid(loads, occurrences, who, now) };
};
const inZone = <T,>(zone: string, run: () => T): T => {
  const prior = process.env.TZ;
  process.env.TZ = zone;
  try { return run(); } finally { if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior; }
};

describe("how full a day is", () => {
  it("covers working hours of weekdays only, and counts overlapping time once", () => {
    const { loads, words } = at([
      stored("a", { start: on(6, 7), end: on(6, 11) }), stored("b", { start: on(6, 10), end: on(6, 12, 30) }), stored("late", { start: on(6, 17), end: on(6, 21) }),
      stored("weekend", { start: on(10, 9), end: on(10, 17) }),
    ], on(5, 9));
    expect(loads.map((l) => l.day)).toEqual([5, 6, 7, 8, 9].map((d) => on(d, 0)));
    expect(words).toEqual(["Nothing booked", "5 hr 30 min booked", "Nothing booked", "Nothing booked", "Nothing booked"]);
    expect(loads[1]?.said).toBe("5 hr 30 min of 10 hr booked in working hours");
    expect(loads[0]?.said).toBe("nothing booked in working hours");
  });
  it("counts what this person hosts or is on, and their Only me events; everything where the schedule is theirs", () => {
    const events = [
      stored("theirs", { host: asha, start: on(6, 8), end: on(6, 18) }), stored("on it", { host: asha, attendees: [me], start: on(7, 8), end: on(7, 18) }),
      stored("mine", { start: on(8, 9), end: on(8, 12) }, true),
    ];
    expect(at(events, on(5, 9)).words).toEqual(["Nothing booked", "Nothing booked", "Fully booked", "3 hr booked", "Nothing booked"]);
    expect(at(events, on(5, 9), null).words[1]).toBe("Fully booked");
  });
  it("counts what takes the person's time in another workspace, where that is shown", () => {
    const now = on(5, 9), week = weekDays(now, 1), away = [{ start: on(6, 10), end: on(6, 13) }];
    const loads = dayLoads([], week, me, now, undefined, away);
    expect(loads.map((l) => l.words)).toEqual(["Nothing booked", "3 hr booked", "Nothing booked", "Nothing booked", "Nothing booked"]);
    expect(weekSaid(loads, [], me, now, undefined, away)).toBe("Tuesday is the fullest day; Wednesday is open.");
  });
  it("does not say nothing is booked over an event before or after working hours", () => {
    const { words, loads } = at([stored("dinner", { start: on(6, 19), end: on(6, 21) })], on(5, 9));
    expect(words).toEqual(["Nothing booked", "Working hours free", "Nothing booked", "Nothing booked", "Nothing booked"]);
    expect(loads[1]?.said).toBe("nothing booked in working hours");
  });
  it("calls a light day mostly free while it is still ahead, and says the amount once it is over", () => {
    const events = [stored("early", { start: on(5, 9), end: on(5, 10) }), stored("later", { start: on(7, 9), end: on(7, 11) })];
    expect(at(events, on(6, 9)).words.slice(0, 3)).toEqual(["1 hr booked", "Nothing booked", "Mostly free"]);
  });
  it("holds in a week when clocks change", () => {
    inZone("America/New_York", () => {
      const now = new Date(2024, 2, 11, 7).getTime();
      const { loads } = at([stored("a", { start: new Date(2024, 2, 11, 8).getTime(), end: new Date(2024, 2, 11, 18).getTime(), repeat: "weekdays" })], now, me, weekDays(now, 0));
      expect(loads.map((l) => l.words)).toEqual(Array(5).fill("Fully booked"));
      expect(loads.map((l) => l.of)).toEqual(Array(5).fill(600 * 60_000));
    });
  });
});

describe("the sentence for the week", () => {
  const day = (d: number, from: number, to: number) => stored(`${d}-${from}`, { start: on(d, from), end: on(d, to) });
  it("names the fullest day and the first open part of another", () => {
    const events = [day(5, 9, 13), day(6, 8, 16), day(7, 9, 13), day(8, 9, 11), day(9, 9, 14)];
    expect(at(events, on(5, 7)).said).toBe("Tuesday is the fullest day; Thursday afternoon is open.");
    expect(at(events.filter((e) => !e.id.startsWith("9")), on(5, 7)).said).toBe("Tuesday is the fullest day; Friday is open.");
    expect(at([...events.filter((e) => !e.id.startsWith("6")), day(6, 13, 18), day(8, 13, 18), day(5, 14, 16), day(9, 14, 18)], on(5, 7)).said).toBe("Friday is the fullest day; tomorrow morning is open.");
  });
  it("is only about what is still ahead", () => {
    const events = [day(6, 8, 18), day(7, 9, 11), day(8, 8, 16), day(9, 9, 14)];
    expect(at(events, on(7, 11, 30)).said).toBe("Thursday is the fullest day left; this afternoon is open.");
    expect(at(events, on(7, 12, 30)).said).toBe("Thursday is the fullest day left.");
    expect(at(events.slice(1), on(7, 12, 30)).said).toBe("Thursday is the fullest day.");
    expect(at(events, on(9, 9)).said).toBeNull();
    expect(at(events, on(20, 9), me, weekDays(on(6, 9), 1)).said).toBeNull();
  });
  it("says nothing when no day stands out", () => {
    expect(at([], on(5, 7)).said).toBeNull();
    expect(at([day(5, 9, 11)], on(5, 7)).said).toBeNull();
    expect(at([day(5, 9, 13), day(6, 9, 13)], on(5, 7)).said).toBeNull();
  });
});

it("is off unless its setting is plainly on", () => {
  expect(labsOf({ labsDayLoad: true }).dayLoad).toBe(true);
  expect(labsOf({ labsDayLoad: 1 }).dayLoad).toBe(false);
});
