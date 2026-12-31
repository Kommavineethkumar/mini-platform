import { describe, expect, it } from "vitest";
import { askFor, breaksThatFit, cutShort, cutWords, eventsOf, idleWords, inWords, nextOf, onNow, onWords, runningWords, untilMinutes, type DayEvent } from "../src/nextEvent";

const at = (h: number, m = 0, s = 0) => new Date(2026, 5, 3, h, m, s).getTime();
const timeOf = (ms: number) => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
const event = (over: Partial<DayEvent> = {}): DayEvent => ({ title: "Design review", start: at(11), team: false, ...over });
const row = (over: Record<string, unknown> = {}) => ({ id: "e", title: "Design review", start: "2026-06-03T11:00", end: "2026-06-03T11:30", day: "2026-06-03", ...over });

describe("eventsOf", () => {
  it("sorts by start, keeps no title for a busy block, and drops what is not an event", () => {
    expect(eventsOf({ events: [row(), { title: "A private event", start: "2026-06-03T09:30", busy: true }, null, "x", row({ start: "soon" }), row({ start: "2026-06-31T10:00" }), row({ start: 5 })] }, false))
      .toEqual([{ title: "", start: at(9, 30), team: false }, event({ until: at(11, 30) })]);
    for (const bad of [null, "x", {}, { events: {} }]) expect(eventsOf(bad, false)).toEqual([]);
  });
  it("on a team schedule leaves out what is not the person's, and does not claim one it cannot tell", () => {
    expect(eventsOf({ events: [row({ yours: true }), row({ yours: false, title: "Sales sync" }), row({ title: "Town hall", start: "2026-06-03T12:00" }), { title: "A private event", start: "2026-06-03T13:00", busy: true }] }, true))
      .toEqual([event({ until: at(11, 30) }), event({ title: "Town hall", start: at(12), team: true }), { title: "", start: at(13), team: false }]);
  });
  it("makes a title one short line without hidden characters", () => {
    const [e] = eventsOf({ events: [row({ title: `Plan\n\u202e${"🎉 very long ".repeat(20)}` })] }, false);
    expect([...(e?.title ?? "")].length).toBeLessThanOrEqual(60);
    expect(e?.title).toMatch(/^Plan 🎉 .*…$/u);
    expect(e?.title).not.toMatch(/[\p{Cc}\p{Cf}]/u);
  });
});

it("asks for today only", () => { expect(askFor(at(23, 59))).toEqual({ from: "2026-06-03", to: "2026-06-03", limit: 100 }); });

it("asks for tomorrow too when a block may last until then, and takes no birthday there for an event at midnight", () => {
  expect(askFor(at(23, 40), at(23, 40) + 60 * 60_000)).toEqual({ from: "2026-06-03", to: "2026-06-04", limit: 100 });
  const events = eventsOf({ events: [row({ title: "Zoe's birthday", start: "2026-06-04T00:00", end: "2026-06-05T00:00" }), row({ title: "Call with New York", start: "2026-06-04T00:15", end: "2026-06-04T00:45" })] }, false);
  expect(idleWords(nextOf(events, at(23, 40)) as DayEvent, 50, at(23, 40), timeOf)).toBe("A 50 minute block would run into Call with New York at 0:15.");
});

it("finds the next event still to start, within a time when one is given", () => {
  const events = [event({ start: at(9) }), event()];
  expect(nextOf(events, at(10))?.start).toBe(at(11));
  expect(nextOf(events, at(11))).toBeUndefined();
  expect(nextOf(events, at(7, 59), 180 * 60_000)?.start).toBe(at(9));
  expect(nextOf([event()], at(7, 59), 180 * 60_000)).toBeUndefined();
});

describe("what is on now", () => {
  const on = (now: number, ...rows: Record<string, unknown>[]) => onNow(eventsOf({ events: rows }, false), now)?.title;
  it("is the event the person is in until the minute it ends, the one that ends last when two overlap", () => {
    expect([at(10, 59), at(11), at(11, 29), at(11, 30)].map((now) => on(now, row()))).toEqual([undefined, "Design review", "Design review", undefined]);
    expect(on(at(11, 10), row({ title: "Interview", start: "2026-06-03T10:30", end: "2026-06-03T12:00" }), row())).toBe("Interview");
  });
  it("is not time set aside to work, a day-long event, one without a proper end, or one of the team's that may not be theirs", () => {
    const now = at(11, 10);
    expect(on(now, row({ kind: "build" }), row({ start: "2026-06-03T00:00", end: "2026-06-04T00:00" }), row({ end: undefined }), row({ end: "2026-06-03T10:00" }))).toBeUndefined();
    expect(onNow(eventsOf({ events: [row()] }, true), now)).toBeUndefined();
    expect(onNow(eventsOf({ events: [row({ mine: true })] }, true), now)?.title).toBe("Design review");
  });
  it("is not a whole day either when the clocks go forward in it, and the day has 23 hours", () => {
    // Whichever day that is where this runs; where the clocks stay, any day will do.
    const days = Array.from({ length: 365 }, (_, i) => i + 1), short = days.find((d) => new Date(2026, 0, d + 1).getTime() - new Date(2026, 0, d).getTime() < 24 * 60 * 60_000) ?? 1;
    const day = (n: number) => `${askFor(new Date(2026, 0, n, 12).getTime()).from}T00:00`;
    expect(on(new Date(2026, 0, short, 11).getTime(), row({ start: day(short), end: day(short + 1) }))).toBeUndefined();
  });
  it("is named with its end, and keeps the words of one that Schedule keeps to itself", () => {
    expect(onWords({ title: "Design review", until: at(11, 30) }, timeOf)).toBe("Design review is on until 11:30.");
    expect(onWords({ title: "", until: at(11, 30) }, timeOf)).toBe("Something on your schedule is on until 11:30.");
  });
});

it("sets a length that ends in the minute the button names, from 10 to 180 minutes", () => {
  for (const s of [0, 1, 40, 59]) {
    const now = at(10, 17, s), n = untilMinutes(event(), now) ?? 0;
    expect(timeOf(now + n * 60_000)).toBe("10:55");
  }
  expect(untilMinutes(event(), at(10, 45))).toBe(10);
  expect(untilMinutes(event(), at(10, 46))).toBeNull();
  expect(untilMinutes(event(), at(10, 58))).toBeNull();
  expect(untilMinutes(event(), at(7, 55))).toBe(180);
  expect(untilMinutes(event(), at(7, 54))).toBeNull();
});

it("says when the event starts, or that the block would run into it", () => {
  const now = at(10, 17);
  expect(idleWords(event(), 25, now, timeOf)).toBe("Design review starts at 11:00, in 43 minutes.");
  expect(idleWords(event(), 43, now, timeOf)).toBe("Design review starts at 11:00, in 43 minutes.");
  expect(idleWords(event(), 50, now, timeOf)).toBe("A 50 minute block would run into Design review at 11:00.");
  expect(idleWords(event(), 80, now, timeOf)).toMatch(/^An 80 minute/);
  expect(idleWords(event(), null, now, timeOf)).toBe("Design review starts at 11:00, in 43 minutes.");
  expect(idleWords(event({ title: "" }), 25, now, timeOf)).toBe("Something on your schedule starts at 11:00, in 43 minutes.");
  expect(idleWords(event({ title: "" }), 50, now, timeOf)).toBe("A 50 minute block would run into something on your schedule at 11:00.");
  expect(idleWords(event({ team: true }), 25, now, timeOf)).toBe("On the team schedule, Design review starts at 11:00, in 43 minutes.");
  expect(idleWords(event({ team: true }), 50, now, timeOf)).toBe("A 50 minute block would run into Design review at 11:00, on the team schedule.");
  expect([cutWords(event()), cutWords(event({ title: "" })), cutWords(undefined)]).toEqual(["Set to end before Design review.", "Set to end before something on your schedule.", "Set to end sooner."]);
  expect(runningWords(event(), timeOf)).toBe("Design review starts at 11:00, before this block ends.");
  expect([inWords(20_000), inWords(60_000), inWords(3_600_000), inWords(7_500_000)]).toEqual(["in 1 minute", "in 1 minute", "in 1 hour", "in 2 hours 5 minutes"]);
});

it("ends a running block five minutes before, only when it would run into the event and there is a minute left", () => {
  expect(cutShort([event()], at(11, 7), at(10, 17))).toEqual({ event: event(), endAt: at(10, 55) });
  expect(cutShort([event()], at(11), at(10, 17))).toBeNull();
  expect(cutShort([event()], at(11, 7), at(10, 54, 30))).toEqual({ event: event(), endAt: null });
  expect(cutShort([event()], at(11, 30), at(11, 5))).toBeNull();
});

it("offers only the breaks that end before the next event", () => {
  expect(breaksThatFit([5, 15], [event()], at(10, 45))).toEqual([5, 15]);
  expect(breaksThatFit([5, 15], [event()], at(10, 48))).toEqual([5]);
  expect(breaksThatFit([5, 15], [event()], at(10, 57))).toEqual([]);
  expect(breaksThatFit([5, 15], [], at(10, 57))).toEqual([5, 15]);
});
