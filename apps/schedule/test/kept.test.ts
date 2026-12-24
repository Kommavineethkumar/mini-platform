import { describe, expect, it } from "vitest";
import { clashSaid, goesBy, timesThatSuit } from "../src/findTime";
import {
  KEPT_ID, WORDS_MAX, blankDraft, clockSaid, daySaid, daysSaid, draftOf, draftProblems, hitSaid, isMeeting, keptAfterMove, keptHit, keptOn, keptProblem, keptSpans, keptTime, markSaid, readKept, sameClock, validKept, weekOrder, whenSaid, withTime,
  type KeptTime,
} from "../src/kept";
import type { ScheduleEvent } from "../src/model";
import { openTimes, readOffers } from "../src/openHours";
import { inTheWay } from "../src/whichTime";

const HOUR = 3_600_000;
// Wednesday 7 February 2024 is the 7th; Monday is the 5th.
const on = (d: number, h = 0, m = 0) => new Date(2024, 1, d, h, m).getTime();
const own = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const wed = (o: Partial<KeptTime> = {}): KeptTime => ({ id: "w", days: [3], from: 540, to: 720, zone: own, ...o });
const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" };
const event = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Planning", kind: "meeting", start: on(7, 10), end: on(7, 11), host: me, attendees: [asha], ...o });

describe("what is read", () => {
  it("takes one entry with up to three times, and nothing that is malformed", () => {
    expect(validKept(KEPT_ID, { times: [wed()], name: "Rico" })).toBeNull();
    expect(validKept("mine", { times: [wed()], name: "Rico" })).not.toBeNull();
    const bad: unknown[] = [null, [], { times: [wed()] }, { times: "x", name: "" }, { times: [wed(), wed()], name: "" }, { times: ["a", "b", "c", "d"].map((id) => wed({ id })), name: "" },
      ...[{ days: [] }, { days: [0] }, { days: [8] }, { days: [3, 3] }, { days: [4, 3] }, { days: [1.5] }, { from: -1 }, { to: 1441 }, { from: 720 }, { to: 560 }, { zone: "" }, { words: "x".repeat(WORDS_MAX + 1) }, { words: 4 as never }, { id: "" }, { id: "a b" }].map((o) => ({ times: [wed(o)], name: "" }))];
    for (const v of bad) { expect(keptProblem(v)).not.toBeNull(); expect(readKept(v)).toEqual([]); }
    expect(readKept(undefined)).toEqual([]);
  });
  it("leaves out a zone nobody here knows, cleans the words, and orders by the week", () => {
    const got = readKept({ times: [wed({ id: "f", days: [5] }), wed({ id: "x", zone: "Mars/Base" }), wed({ id: "m", days: [1, 4], words: " Deep\n work " })], name: "" });
    expect(got.map((t) => [t.id, t.words])).toEqual([["m", "Deep work"], ["f", undefined]]);
  });
});

describe("when it is", () => {
  it("is on its weekdays in the range, with a part at either edge", () => {
    const got = keptSpans([wed({ days: [1, 3] })], { start: on(5, 10), end: on(12, 9) });
    expect(got.map((s) => [s.start, s.end])).toEqual([[on(5, 9), on(5, 12)], [on(7, 9), on(7, 12)]]);
  });
  it("stays on the clock and the weekday it was agreed on, for everyone and across a clock change", () => {
    const india = wed({ zone: "Asia/Kolkata" });
    const [s] = keptSpans([india], { start: Date.UTC(2024, 1, 6), end: Date.UTC(2024, 1, 9) });
    expect([s?.start, s?.end]).toEqual([Date.UTC(2024, 1, 7, 3, 30), Date.UTC(2024, 1, 7, 6, 30)]);
    // Berlin goes to summer time on 31 March 2024: nine there is an hour earlier from then on.
    const berlin = keptSpans([wed({ zone: "Europe/Berlin" })], { start: Date.UTC(2024, 2, 26), end: Date.UTC(2024, 3, 5) });
    expect(berlin.map((x) => x.start)).toEqual([Date.UTC(2024, 2, 27, 8), Date.UTC(2024, 3, 3, 7)]);
    // Wednesday morning in Auckland is still Tuesday in UTC.
    expect(keptSpans([wed({ zone: "Pacific/Auckland" })], { start: Date.UTC(2024, 1, 6), end: Date.UTC(2024, 1, 7) }).map((x) => x.start)).toEqual([Date.UTC(2024, 1, 6, 20)]);
  });
  it("a whole day ends at midnight, and is cut at the reader's days", () => {
    const all = keptSpans([wed({ from: 0, to: 1440 })], { start: on(6), end: on(9) });
    expect(all.map((s) => [s.start, s.end])).toEqual([[on(7), on(8)]]);
    const night = [{ start: on(7, 22), end: on(8, 2), time: wed() }];
    expect(keptOn(night, on(7)).map((s) => [s.start, s.end])).toEqual([[on(7, 22), on(8)]]);
    expect(keptOn(night, on(8)).map((s) => [s.start, s.end])).toEqual([[on(8), on(8, 2)]]);
    expect(keptOn(night, on(9))).toEqual([]);
  });
});

describe("which events it is about", () => {
  it("meetings, not one's own work, and no whole days", () => {
    expect(isMeeting(event())).toBe(true);
    expect(isMeeting(event({ attendees: [] }))).toBe(true);
    expect(isMeeting(event({ kind: "build", attendees: [] }))).toBe(false);
    expect(isMeeting(event({ kind: "build" }))).toBe(true);
    expect(isMeeting(event({ start: on(7), end: on(8) }))).toBe(false);
  });
  it("tells of an event that touches it, not of one beside it or one that is over", () => {
    expect(keptHit([wed()], event(), on(5))?.start).toBe(on(7, 9));
    expect(keptHit([wed()], event({ start: on(7, 12), end: on(7, 13) }), on(5))).toBeNull();
    expect(keptHit([wed()], event({ start: on(7, 8), end: on(7, 9) }), on(5))).toBeNull();
    expect(keptHit([wed()], event(), on(7, 11))).toBeNull();
    expect(keptHit([], event(), on(5))).toBeNull();
  });
  it("looks through a repeating one: every day from Monday meets Wednesday, and a series from last year is asked about its next time", () => {
    expect(keptHit([wed()], event({ start: on(5, 10), end: on(5, 11), repeat: "daily" }), on(5))?.start).toBe(on(7, 9));
    const old = event({ start: new Date(2023, 1, 1, 10).getTime(), end: new Date(2023, 1, 1, 11).getTime(), repeat: "weekly" });
    expect(keptHit([wed()], old, on(8))?.start).toBe(on(14, 9));
    expect(keptHit([wed()], { ...old, until: "2023-06-01" }, on(8))).toBeNull();
  });
  it("a move is told of when it goes into that time, not when it stays in it or leaves it", () => {
    const out = event({ start: on(7, 14), end: on(7, 15) }), later = event({ start: on(7, 11), end: on(7, 12) });
    expect(keptAfterMove([wed()], out, event(), on(5))?.start).toBe(on(7, 9));
    expect(keptAfterMove([wed()], event(), later, on(5))).toBeNull();
    expect(keptAfterMove([wed()], event(), out, on(5))).toBeNull();
  });
});

describe("where times are offered", () => {
  const o = { occurrences: [], people: [me, asha], me, length: HOUR, fromDay: on(7), now: on(7, 8) };
  it("Find a time leaves it out and says so", () => {
    expect(timesThatSuit({ ...o, kept: [wed()] }).slice(0, 2).map((s) => s.start)).toEqual([on(7, 8), on(7, 12)]);
    expect(timesThatSuit({ ...o, now: on(7, 9), kept: [wed()] })[0]?.start).toBe(on(7, 12));
    expect(goesBy({ onlyMe: false, offline: false, unknown: [], kept: true })).toContain("Goes by the events on this schedule and the time kept free of meetings.");
  });
  it("a time to ask about is marked, before who is busy", () => {
    const got = inTheWay({ stored: [], people: [me], me, span: { start: on(7, 10), end: on(7, 11) }, shared: [], kept: [wed({ words: "Deep work" })] });
    expect(got.map((c) => clashSaid(c, me))).toEqual(["This is kept free of meetings here: Deep work"]);
    expect(inTheWay({ stored: [], people: [me], me, span: { start: on(7, 13), end: on(7, 14) }, shared: [], kept: [wed()] })).toEqual([]);
  });
  it("open hours offer no time in it", () => {
    const [offer] = readOffers([{ id: `${"a".repeat(32)}~u2`, by: "u2", value: { day: "2024-02-07", from: 660, to: 780, each: 30, zone: own, name: "Asha" } }], { me, names: new Map() });
    if (!offer) throw new Error("no offer");
    const around = { events: [], shared: [], away: [] };
    expect(openTimes(offer, around, on(7, 8))).toHaveLength(4);
    expect(openTimes(offer, { ...around, kept: keptSpans([wed()], { start: on(7), end: on(8) }) }, on(7, 8)).map((s) => s.start)).toEqual([on(7, 12), on(7, 12, 30)]);
  });
});

describe("the form", () => {
  const p = (d: object, others: KeptTime[] = []) => draftProblems({ ...blankDraft(), days: [3], ...d }, { zone: own, others, now: on(5), hour12: true });
  it("says what is missing or cannot be", () => {
    expect(p({})).toEqual({});
    expect(p({ days: [] })).toEqual({ days: "Choose at least one day." });
    expect(p({ from: "", to: "" })).toEqual({ from: "Choose when it starts.", to: "Choose when it ends." });
    expect(p({ to: "08:00" })).toEqual({ to: "The end is before the start." });
    expect(p({ to: "09:15" })).toEqual({ to: "Choose at least 30 min." });
    expect(p({ words: "x".repeat(WORDS_MAX + 1) }).words).toContain("40");
    expect(p({ from: "11:00", to: "13:00" }, [wed()]).days).toBe("Part of this is kept free already: Every Wednesday, 9 AM – 12 PM. Change that one instead.");
    expect(p({ from: "12:00", to: "13:00" }, [wed()])).toEqual({});
    expect(p({}, ["a", "b", "c"].map((id, i) => wed({ id, days: [i + 5] }))).days).toBe("There are 3 already. Delete one that is no longer needed.");
  });
  it("goes from a time to the form and back, midnight at the end too", () => {
    const t = wed({ days: [1, 3], from: 1080, to: 1440, words: "Quiet" });
    expect(draftOf(t)).toEqual({ days: [1, 3], from: "18:00", to: "00:00", words: "Quiet" });
    expect(keptTime({ ...draftOf(t), days: [3, 1] }, { id: "w", zone: own })).toEqual(t);
    expect(withTime([wed()], wed({ to: 660 }))).toEqual([wed({ to: 660 })]);
    expect(withTime([wed()], wed({ id: "n" })).map((x) => x.id)).toEqual(["w", "n"]);
  });
});

describe("in words", () => {
  it("names the days and the hours", () => {
    expect([[3], [2, 4], [1, 3, 5], [1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6, 7]].map(daysSaid)).toEqual(["Every Wednesday", "Every Tuesday and Thursday", "Every Mon, Wed and Fri", "Every weekday", "Every day"]);
    expect(whenSaid(wed(), false)).toBe("Every Wednesday, 09:00 – 12:00");
    expect(whenSaid(wed({ from: 0, to: 1440 }), true)).toBe("Every Wednesday, all day");
    expect(weekOrder(0)).toEqual([7, 1, 2, 3, 4, 5, 6]);
    expect(weekOrder(1)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    const [s] = keptSpans([wed({ words: "Deep work" })], { start: on(7), end: on(8) });
    if (!s) throw new Error("no span");
    expect(hitSaid(s, true)).toBe("Wed, Feb 7, 9 AM – 12 PM is kept free of meetings here: Deep work.");
    expect(daySaid([s], true)).toBe("no meetings 9 AM – 12 PM");
    expect(markSaid({ start: on(7), end: on(8) }, true)).toBe("No meetings, all day");
  });
  it("says whose clock it is only where that is another one", () => {
    expect(sameClock("Asia/Kolkata", "Asia/Calcutta", on(5))).toBe(true);
    // The same in winter, and not in summer.
    expect(sameClock("Europe/London", "UTC", on(5))).toBe(false);
    expect(clockSaid(wed(), own, on(5), true)).toBe("");
    expect(clockSaid(wed({ zone: "Asia/Tokyo" }), "America/New_York", on(5), true)).toMatch(/^On the clock in Tokyo\. The next one for you: .*Feb [67], /);
  });
});
