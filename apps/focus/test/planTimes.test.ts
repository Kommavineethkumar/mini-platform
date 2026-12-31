import { expect, it } from "vitest";
import { MONDAY_TO_FRIDAY, workDaysOf } from "../src/focusGoal";
import { awayFrom, awayOf, awayOn, daysToAsk, daysToLook, keptWords, takenOf, timesThatFit, type Taken } from "../src/planTimes";

// 3 June 2026 is a Wednesday.
const at = (day: number, h: number, m = 0) => new Date(2026, 5, day, h, m).getTime();
const stamp = (day: number, h: number, m = 0) => `2026-06-${String(day).padStart(2, "0")}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
const ev = (day: number, from: number, to: number, more: object = {}) => ({ title: "Secret", start: stamp(day, from), end: stamp(day, to), ...more });
const none: Taken = { mine: [], others: [] };
const suits = (taken: Taken, now: number, minutes = 45, work = MONDAY_TO_FRIDAY) => { const f = timesThatFit(taken, work, minutes, now); return { ...f, times: f.times.map((t) => { const d = new Date(t); return `${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; }) }; };

it("asks for today and tomorrow, over the end of a month too", () => {
  expect(daysToAsk(at(3, 14))).toEqual({ from: "2026-06-03", to: "2026-06-04", limit: 100 });
  expect(daysToAsk(at(30, 23, 59))).toEqual({ from: "2026-06-30", to: "2026-07-01", limit: 100 });
});

it("tells the person's own time from everybody else's, and keeps no words and no names", () => {
  const taken = takenOf({
    events: [ev(3, 9, 10, { yours: true }), ev(3, 10, 11, { busy: true }), ev(3, 11, 12), ev(3, 13, 14, { yours: false, people: ["Ben"] }), { title: "No time" }, null],
    othersBusy: [{ person: "Ben", start: stamp(3, 15), end: stamp(3, 16) }, { person: "Cara" }, "x"],
    away: [{ person: "Dov", from: "2026-06-04", to: "2026-06-04" }, { person: "Asha", from: "2026-06-03", to: "2026-06-04", yours: true }, { person: "Eve", from: "soon", to: "2026-06-04" }],
  });
  expect(taken).toEqual({
    mine: [{ start: at(3, 9), end: at(3, 10) }, { start: at(3, 10), end: at(3, 11) }, { start: at(3, 11), end: at(3, 12) }, { start: at(3, 0), end: at(5, 0) }],
    others: [{ start: at(3, 13), end: at(3, 14) }, { start: at(3, 15), end: at(3, 16) }, { start: at(4, 0), end: at(5, 0) }],
  });
  expect(JSON.stringify(taken)).not.toMatch(/Secret|Ben|Dov/);
});

it("a birthday on the schedule, from midnight to midnight, leaves the day's times to be offered", () => {
  const birthday = { title: "Zoe's birthday", start: stamp(3, 0), end: stamp(4, 0) }, taken = takenOf({ events: [birthday, { ...birthday, yours: false }, ev(3, 9, 10)], othersBusy: [{ person: "Ben", start: stamp(3, 0), end: stamp(5, 0) }] });
  expect(taken).toEqual({ mine: [{ start: at(3, 9), end: at(3, 10) }], others: [] });
  expect(suits(taken as Taken, at(3, 8))).toEqual({ times: ["3 10:00", "3 13:00", "4 9:00"], clear: true });
  // Overnight is not whole days.
  expect(takenOf({ events: [{ start: stamp(3, 22), end: stamp(4, 0) }] })?.mine).toHaveLength(1);
});

it("an answer that may lack something, or is none, says nothing is free", () => {
  for (const bad of [null, "x", {}, { events: "x" }, { events: [], truncated: true }, { events: [], incomplete: true }, { events: [], problem: "Too many days." }]) expect(takenOf(bad)).toBeNull();
  expect(takenOf({ events: [] })).toEqual(none);
});

it("one before noon and one after it each working day, three at most, none that is about to come", () => {
  expect(suits(none, at(3, 8))).toEqual({ times: ["3 9:00", "3 13:00", "4 9:00"], clear: true });
  expect(suits(none, at(3, 14, 25)).times).toEqual(["3 15:00", "4 9:00", "4 13:00"]);
  // A long one has to end within the day.
  expect(suits(none, at(3, 16, 30), 180).times).toEqual(["4 9:00", "4 13:00"]);
  // Friday evening, and the weekend: the next day is no working day. Sunday looks at Monday.
  expect(suits(none, at(5, 17, 45)).times).toEqual([]);
  expect(suits(none, at(6, 10)).times).toEqual([]);
  expect(suits(none, at(7, 10)).times).toEqual(["8 9:00", "8 13:00"]);
});

it("goes round everybody's time, and only then round the person's own alone, and says which", () => {
  const mine = [{ start: at(3, 9), end: at(3, 10, 15) }], day = (n: number) => ({ start: at(n, 0), end: at(n + 1, 0) });
  expect(suits({ mine, others: [{ start: at(3, 10, 30), end: at(3, 11) }] }, at(3, 8)).times[0]).toBe("3 11:00");
  expect(suits({ mine, others: [day(3), day(4)] }, at(3, 8))).toEqual({ times: ["3 10:30", "3 13:00", "4 9:00"], clear: false });
  expect(suits({ mine: [day(3), day(4)], others: [] }, at(3, 8)).times).toEqual([]);
  // One that ends as another begins is in nobody's way.
  expect(suits({ mine: [{ start: at(3, 9, 45), end: at(3, 12) }], others: [] }, at(3, 8)).times[0]).toBe("3 9:00");
});

it("goes by the working days Schedule knows, and when they end", () => {
  const work = workDaysOf({ own: true, days: [{ day: "2026-06-06", off: false, hours: [{ start: stamp(6, 8), end: stamp(6, 14) }] }, { day: "2026-06-07", off: true, hours: [] }] });
  expect(suits(none, at(6, 7), 60, work).times).toEqual(["6 9:00", "6 13:00"]);
  expect(suits(none, at(6, 7), 90, work).times).toEqual(["6 9:00"]);
});

it("puts a time the team keeps free of meetings first, one that the block fits in whole and nobody shares is busy at", () => {
  const span = (day: number, from: number, to: number, m = 0) => ({ start: at(day, from, m), end: at(day, to) });
  const offer = (kept: { start: number; end: number }[], taken = none, minutes = 45, now = at(3, 8)) => {
    const f = timesThatFit(taken, MONDAY_TO_FRIDAY, minutes, now, kept), say = (t: number) => { const d = new Date(t); return `${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
    return { times: f.times.map(say), kept: f.kept?.map(say), clear: f.clear };
  };
  expect(offer([span(4, 10, 12)])).toEqual({ times: ["4 10:00", "3 9:00", "3 13:00"], kept: ["4 10:00"], clear: true });
  expect(offer([span(3, 14, 16), span(4, 9, 12)])).toEqual({ times: ["3 14:00", "4 9:00", "3 9:00"], kept: ["3 14:00", "4 9:00"], clear: true });
  // It may begin off the half hour, and a block longer than it does not lie in it.
  expect(offer([span(4, 9, 10, 15)]).times[0]).toBe("4 9:15");
  expect(offer([span(4, 9, 10, 15)], none, 60)).toEqual({ times: ["3 9:00", "3 13:00", "4 9:00"], kept: undefined, clear: true });
  // All day is still a time in the working day, and what has begun is offered from here on.
  expect(offer([{ start: at(3, 0), end: at(4, 0) }], none, 45, at(3, 10, 5)).times[0]).toBe("3 10:30");
  // Somebody busy in it: a time that suits both goes before it.
  expect(offer([span(4, 10, 12)], { mine: [], others: [span(4, 9, 12)] })).toEqual({ times: ["3 9:00", "3 13:00", "4 13:00"], kept: undefined, clear: true });
  expect(offer([span(6, 10, 12)], none, 45, at(5, 17)).times).toEqual([]);
  expect([keptWords(1), keptWords(2)]).toEqual(["Your team keeps this free of meetings", "Your team keeps these free of meetings"]);
});

it("says who is away on a day, by the names Schedule gives, once each", () => {
  const away = awayOf({ away: [{ person: "Rico", from: "2026-06-04", to: "2026-06-05" }, { person: "Rico", from: "2026-06-04", to: "2026-06-04" }, { person: "Asha", from: "2026-06-04", to: "2026-06-04", yours: true }, { person: " ", from: "2026-06-04", to: "2026-06-04" }, { from: "2026-06-04", to: "2026-06-04" }, { person: "Eve", from: "x", to: "y" }, null] });
  expect(awayOn(away, at(3, 23, 59))).toBeNull();
  expect(awayOn(away, at(4, 0))).toEqual({ me: true, names: ["Rico"] });
  expect(awayOn(away, at(5, 15))).toEqual({ me: false, names: ["Rico"] });
  for (const bad of [null, {}, { away: "x" }]) expect(awayOf(bad)).toEqual([]);
});

it("of the people in a plan, says who is away and whether that is half of them", () => {
  const away = { me: true, names: ["Rico", "Zoe"] };
  expect(awayFrom({ me: true, names: ["Rico", "Dov"] }, away)).toEqual({ me: true, names: ["Rico"], most: true });
  expect(awayFrom({ me: false, names: ["Rico", "Dov", "Eve"] }, away)).toEqual({ me: false, names: ["Rico"], most: false });
  // Which of the two it is, nobody can say.
  expect(awayFrom({ me: false, names: ["Rico", "Rico"] }, away)).toBeNull();
  expect(awayFrom({ me: true, names: ["Dov"] }, { me: false, names: ["Zoe"] })).toBeNull();
  expect(awayFrom({ me: true, names: ["Dov"] }, null)).toBeNull();
});

it("looks from today to the last plan, and a month ahead at most", () => {
  expect(daysToLook(at(3, 14), at(9, 9))).toEqual({ from: "2026-06-03", to: "2026-06-09", limit: 1 });
  expect(daysToLook(at(3, 14), at(3, 9))).toEqual({ from: "2026-06-03", to: "2026-06-03", limit: 1 });
  expect(daysToLook(at(1, 14), at(1, 9) + 90 * 86_400_000)).toEqual({ from: "2026-06-01", to: "2026-07-01", limit: 1 });
});
