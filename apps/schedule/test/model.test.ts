import { describe, expect, it } from "vitest";
import {
  DAY_MINUTES, LIMITS, MINUTE, addDays, atMinute, clock, eventProblem, isJoinLink, layoutDay, minuteOfDay, moved, rangeLabel,
  resized, snap, spanInDay, startOfDay, startOfWeek, statusOf, upNext, weekDays, type Entry, type ScheduleEvent, type Span,
} from "../src/model";

// February 2024: the 5th is a Monday. Local time throughout, as the model reads it.
const at = (day: number, hour: number, minute = 0) => new Date(2024, 1, day, hour, minute).getTime();
const midnight = (day: number) => at(day, 0);
const span = (id: string, start: number, end: number): Entry<Span> => ({ id, value: { start, end } });
const lanes = (entries: Entry<Span>[], day = 5, minSpan?: number) =>
  Object.fromEntries(layoutDay(entries, midnight(day), minSpan).map(b => [b.id, `${b.column}/${b.columns}`]));

const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({
  title: "Daily check-in", kind: "meeting", start: at(5, 9), end: at(5, 10), host: { id: "u1", name: "Rico" }, attendees: [], ...o,
});

describe("days and weeks", () => {
  it("starts a week on Monday by default and on Sunday when asked", () => {
    expect(startOfWeek(at(7, 15))).toBe(midnight(5));
    expect(startOfWeek(at(7, 15), 0)).toBe(midnight(4));
    expect(startOfWeek(at(11, 23, 59))).toBe(midnight(5)); // a Sunday belongs to the week before it
    expect(startOfWeek(midnight(5))).toBe(midnight(5));
  });

  it("lists the midnights of a week, or of a work week", () => {
    expect(weekDays(at(8, 12))).toEqual([5, 6, 7, 8, 9, 10, 11].map(midnight));
    expect(weekDays(at(8, 12), 1, 5)).toEqual([5, 6, 7, 8, 9].map(midnight));
  });

  it("crosses a month end by the calendar", () => {
    expect(addDays(midnight(29), 1)).toBe(new Date(2024, 2, 1).getTime());
    expect(startOfDay(at(29, 23, 59))).toBe(midnight(29));
  });

  it("reads and writes minutes of the day", () => {
    expect(minuteOfDay(at(5, 9, 15))).toBe(555);
    expect(atMinute(midnight(5), 555)).toBe(at(5, 9, 15));
    expect(atMinute(midnight(5), DAY_MINUTES)).toBe(midnight(6));
  });
});

describe("spanInDay", () => {
  it("clips an event to the day", () => {
    expect(spanInDay({ start: at(5, 9), end: at(5, 10, 30) }, midnight(5))).toEqual({ from: 540, to: 630 });
    expect(spanInDay({ start: at(5, 22), end: at(6, 2) }, midnight(5))).toEqual({ from: 1320, to: DAY_MINUTES });
    expect(spanInDay({ start: at(5, 22), end: at(6, 2) }, midnight(6))).toEqual({ from: 0, to: 120 });
    expect(spanInDay({ start: at(4, 22), end: at(7, 2) }, midnight(5))).toEqual({ from: 0, to: DAY_MINUTES });
  });

  it("leaves out a day the event does not touch", () => {
    expect(spanInDay({ start: at(5, 9), end: at(5, 10) }, midnight(6))).toBeNull();
    expect(spanInDay({ start: at(5, 22), end: midnight(6) }, midnight(6))).toBeNull(); // ends at midnight: not the next day
  });
});

describe("layoutDay", () => {
  it("gives an event the full width when nothing overlaps it", () => {
    expect(lanes([span("a", at(5, 9), at(5, 10)), span("b", at(5, 11), at(5, 12))])).toEqual({ a: "0/1", b: "0/1" });
  });

  it("does not count back-to-back events as overlapping", () => {
    expect(lanes([span("a", at(5, 9), at(5, 10)), span("b", at(5, 10), at(5, 11))])).toEqual({ a: "0/1", b: "0/1" });
  });

  it("puts overlapping events side by side, the earlier and then the longer first", () => {
    expect(lanes([span("b", at(5, 9, 30), at(5, 10, 30)), span("a", at(5, 9), at(5, 10))])).toEqual({ a: "0/2", b: "1/2" });
    expect(lanes([span("short", at(5, 9), at(5, 9, 30)), span("long", at(5, 9), at(5, 11))])).toEqual({ long: "0/2", short: "1/2" });
  });

  it("reuses a lane once it is free, and sizes a whole cluster alike", () => {
    const day = [span("long", at(5, 9), at(5, 12)), span("b", at(5, 9, 30), at(5, 10)), span("c", at(5, 10, 30), at(5, 11))];
    expect(lanes(day)).toEqual({ long: "0/2", b: "1/2", c: "1/2" });
  });

  it("keeps separate clusters independent", () => {
    const day = [span("a", at(5, 9), at(5, 10)), span("b", at(5, 9), at(5, 10)), span("c", at(5, 9), at(5, 10)), span("d", at(5, 14), at(5, 15))];
    expect(lanes(day)).toEqual({ a: "0/3", b: "1/3", c: "2/3", d: "0/1" });
  });

  it("holds a short event's lane for as long as it is drawn", () => {
    const day = [span("standup", at(5, 9), at(5, 9, 5)), span("call", at(5, 9, 10), at(5, 10))];
    expect(lanes(day)).toEqual({ standup: "0/2", call: "1/2" });
    expect(lanes(day, 5, 5)).toEqual({ standup: "0/1", call: "0/1" });
  });

  it("marks an event that runs in from the day before or out into the next", () => {
    const [b] = layoutDay([span("night", at(5, 22), at(6, 2))], midnight(6));
    expect(b).toMatchObject({ from: 0, to: 120, continuesBefore: true, continuesAfter: false });
    const [c] = layoutDay([span("night", at(5, 22), at(6, 2))], midnight(5));
    expect(c).toMatchObject({ from: 1320, to: DAY_MINUTES, continuesBefore: false, continuesAfter: true });
    const [d] = layoutDay([span("late", at(5, 22), midnight(6))], midnight(5));
    expect(d).toMatchObject({ continuesAfter: false });
  });

  it("skips events on other days", () => {
    expect(layoutDay([span("a", at(6, 9), at(6, 10))], midnight(5))).toEqual([]);
  });
});

describe("now and next", () => {
  const e = { start: at(5, 9), end: at(5, 10) };

  it("tells past, live, soon and upcoming apart", () => {
    expect(statusOf(e, at(5, 8))).toBe("upcoming");
    expect(statusOf(e, at(5, 8, 50))).toBe("soon");
    expect(statusOf(e, at(5, 9))).toBe("live");
    expect(statusOf(e, at(5, 9, 59))).toBe("live");
    expect(statusOf(e, at(5, 10))).toBe("past");
  });

  it("lists what is running and what follows, soonest first", () => {
    const all = [span("later", at(5, 14), at(5, 15)), span("done", at(5, 7), at(5, 8)), span("now", at(5, 9), at(5, 10)), span("next", at(5, 11), at(5, 12))];
    expect(upNext(all, at(5, 9, 30)).map(x => x.id)).toEqual(["now", "next", "later"]);
    expect(upNext(all, at(5, 9, 30), 2).map(x => x.id)).toEqual(["now", "next"]);
    expect(upNext(all, at(5, 16))).toEqual([]);
  });
});

describe("dragging", () => {
  it("snaps to the nearest step", () => {
    expect(snap(547)).toBe(540);
    expect(snap(548)).toBe(555);
    expect(snap(547, 30)).toBe(540);
  });

  it("moves an event to another day and time, keeping its length", () => {
    const e = moved({ start: at(5, 9), end: at(5, 10, 30) }, midnight(7), 13 * 60 + 7);
    expect(e).toEqual({ start: at(7, 13), end: at(7, 14, 30) });
  });

  it("keeps a moved event starting inside the day", () => {
    expect(moved({ start: at(5, 9), end: at(5, 10) }, midnight(5), -40).start).toBe(midnight(5));
    expect(moved({ start: at(5, 9), end: at(5, 10) }, midnight(5), 5000).start).toBe(at(5, 23, 45));
  });

  it("resizes from the bottom edge, never below one step or past midnight", () => {
    const e = { start: at(5, 9), end: at(5, 10) };
    expect(resized(e, 11 * 60 + 20).end).toBe(at(5, 11, 15));
    expect(resized(e, 8 * 60).end).toBe(at(5, 9, 15));
    expect(resized(e, 5000).end).toBe(midnight(6));
  });
});

describe("words", () => {
  it("writes a clock time without needless zeros", () => {
    expect(clock(at(5, 9))).toBe("9 AM");
    expect(clock(at(5, 9, 15))).toBe("9:15 AM");
    expect(clock(at(5, 0))).toBe("12 AM");
    expect(clock(at(5, 12))).toBe("12 PM");
    expect(clock(at(5, 14, 5), false)).toBe("14:05");
  });

  it("says the half of the day once when both ends share it", () => {
    expect(rangeLabel(at(5, 9), at(5, 10))).toBe("9 – 10 AM");
    expect(rangeLabel(at(5, 10), at(5, 11, 30))).toBe("10 – 11:30 AM");
    expect(rangeLabel(at(5, 11, 30), at(5, 12, 30))).toBe("11:30 AM – 12:30 PM");
    expect(rangeLabel(at(5, 9), at(5, 10, 30), false)).toBe("09:00 – 10:30");
    // Until midnight, and past it: not the morning that "9 – 12 AM" would be.
    expect(rangeLabel(at(5, 9), at(6, 0))).toBe("9 AM – 12 AM");
    expect(rangeLabel(at(5, 11), at(6, 1))).toBe("11 AM – 1 AM");
    expect(rangeLabel(at(5, 0), at(5, 11, 45))).toBe("12 – 11:45 AM");
  });
});

describe("eventProblem", () => {
  it("accepts a well-formed event", () => {
    expect(eventProblem(event())).toBeNull();
    expect(eventProblem(event({ kind: "brainstorm", notes: "Bring ideas", link: "https://meet.example.com/abc", attendees: [{ id: "u2", name: "Nova" }] }))).toBeNull();
  });

  it("refuses a value that is not an event", () => {
    expect(eventProblem(null)).not.toBeNull();
    expect(eventProblem([])).not.toBeNull();
    expect(eventProblem(event({ title: "   " }))).toBe("Give the event a title.");
    expect(eventProblem(event({ title: "x".repeat(LIMITS.title + 1) }))).not.toBeNull();
    expect(eventProblem({ ...event(), kind: "party" })).toBe("Choose what kind of event this is.");
    expect(eventProblem({ ...event(), host: { name: "No id" } })).toBe("An event needs a host.");
    expect(eventProblem({ ...event(), attendees: [{ id: "" }] })).not.toBeNull();
    expect(eventProblem(event({ attendees: Array.from({ length: LIMITS.attendees + 1 }, (_, i) => ({ id: `u${i}`, name: "P" })) }))).not.toBeNull();
  });

  it("refuses times that do not make an event", () => {
    expect(eventProblem(event({ end: at(5, 9) }))).not.toBeNull();
    expect(eventProblem(event({ end: at(5, 8) }))).not.toBeNull();
    expect(eventProblem(event({ end: at(5, 9) + 4 * MINUTE }))).not.toBeNull();
    expect(eventProblem(event({ start: Number.NaN }))).toBe("An event needs a start and an end time.");
    expect(eventProblem(event({ end: at(5, 9) + (LIMITS.maxDays + 1) * DAY_MINUTES * MINUTE }))).not.toBeNull();
  });

  it("takes only an https join link", () => {
    expect(isJoinLink("https://meet.example.com/abc")).toBe(true);
    expect(isJoinLink("http://meet.example.com/abc")).toBe(false);
    expect(isJoinLink("javascript:alert(1)")).toBe(false);
    expect(isJoinLink("not a link")).toBe(false);
    expect(eventProblem(event({ link: "http://meet.example.com" }))).toBe("The join link must start with https://.");
  });
});
