import { expect, it } from "vitest";
import type { PlanRow } from "../src/focusTogether";
import { focusRows } from "../src/inFocus";
import { isAway, keptOf, offerOf, parseAway, putAway } from "../src/teamFree";

const MIN = 60_000;
// 3 June 2026 is a Wednesday.
const at = (h: number, m = 0, s = 0) => new Date(2026, 5, 3, h, m, s).getTime();
const NINE = { start: at(9), end: at(11) };
type Ask = Parameters<typeof offerOf>[0];
const ask = (now: number, more: Partial<Ask> = {}) => offerOf({ kept: [NINE], events: [], rows: [], plans: [], last: undefined, usual: 50, now, ...more });
const mates = (now: number, ...who: [string, number][]) => focusRows(who.map(([name, until]) => ({ id: name, by: name, value: { name, until, from: "pc" } })), "me", now);

it("reads the times out of Schedule's answer, and nothing out of an older one's", () => {
  expect(keptOf({ keptFree: [{ start: "2026-06-03T13:00", end: "2026-06-03T14:00" }, { start: "2026-06-03T09:00", end: "2026-06-03T11:00" }, { start: "2026-06-03T09:00", end: "2026-06-03T09:00" }, { start: "soon" }, null] }))
    .toEqual([NINE, { start: at(13), end: at(14) }]);
  for (const bad of [null, {}, { events: [] }, { keptFree: "x" }]) expect(keptOf(bad)).toEqual([]);
});

it("offers it from an hour before it until too little is left, with a block that ends with it", () => {
  expect(ask(at(7, 59))).toBeUndefined();
  expect(ask(at(8, 0))).toMatchObject({ on: false, minutes: 180, toEnd: true });
  expect(ask(at(8, 40, 30))).toMatchObject({ on: false, minutes: 140, toEnd: true });
  expect(ask(at(9))).toMatchObject({ on: true, minutes: 120, toEnd: true });
  expect(ask(at(10, 50))).toMatchObject({ on: true, minutes: 10 });
  expect(ask(at(10, 51))).toBeUndefined();
  expect(ask(at(11))).toBeUndefined();
  // The next one of the day, once there is no more of this one.
  expect(ask(at(10, 55), { kept: [NINE, { start: at(11, 30), end: at(12) }] })).toMatchObject({ start: at(11, 30), on: false });
});

it("one that is too long for a block gets one of the usual length, once it has begun", () => {
  const day = [{ start: at(9), end: at(17) }];
  expect(ask(at(8, 30), { kept: day })).toBeUndefined();
  expect(ask(at(9, 5), { kept: day })).toMatchObject({ minutes: 50, toEnd: false });
  expect(ask(at(14), { kept: day })).toMatchObject({ minutes: 180, toEnd: true });
});

it("gives way to an event in it, to a plan the person is in, and to a block that was the answer to it", () => {
  const event = (start: number) => [{ title: "Review", start, team: false }], plan = (me: boolean, start: number, end: number) => [{ me, start, end } as PlanRow];
  expect(ask(at(8, 30), { events: event(at(10)) })).toBeUndefined();
  expect(ask(at(10, 5), { events: event(at(10)) })).toBeDefined();
  expect(ask(at(8, 30), { events: event(at(11)) })).toBeDefined();
  expect(ask(at(8, 30), { plans: plan(true, at(9, 30), at(10)) })).toBeUndefined();
  expect(ask(at(8, 30), { plans: plan(false, at(9, 30), at(10)) })).toBeDefined();
  expect(ask(at(10, 10), { plans: plan(true, at(9, 30), at(10)) })).toBeDefined();
  expect(ask(at(9, 40), { last: { began: at(9, 5), ends: at(9, 30) } })).toBeUndefined();
  expect(ask(at(9, 40), { last: { began: at(8, 40), ends: at(11, 0, 20) } })).toBeUndefined();
  expect(ask(at(9, 40), { last: { began: at(8, 40), ends: at(9, 5) } })).toBeDefined();
});

it("joins the teammates who are focusing in it, most people first, and none whose block goes past it", () => {
  const now = at(9, 30), rows = mates(now, ["Rico", at(10)], ["Asha", at(10, 30)], ["Ben", at(10, 30)], ["Cy", at(11, 30)], ["Di", at(9, 40)]);
  expect(ask(now, { rows })?.join?.names).toEqual(["Asha", "Ben"]);
  expect(ask(now, { rows: mates(now, ["Cy", at(11, 30)], ["Di", now + 10 * MIN]) })?.join).toBeUndefined();
  expect(ask(at(8, 30), { rows: mates(at(8, 30), ["Rico", at(9, 30)]) })?.join).toBeUndefined();
});

it("is put away for that day and that place, and no longer than that", () => {
  const one = putAway(parseAway(undefined), "w:a", at(9)), two = putAway(one, "w:b", at(10));
  expect([isAway(two, "w:a", at(23)), isAway(two, "w:b", at(11)), isAway(two, "w:c", at(11)), isAway(two, "w:a", at(33))]).toEqual([true, true, false, false]);
  expect(putAway(two, "w:a", at(12))).toBe(two);
  expect(putAway(two, "w:a", at(33)).places).toEqual(["w:a"]);
  for (const bad of [null, "x", { day: 1 }, { day: "2026-06-03", places: "w:a" }]) expect(parseAway(bad)).toEqual({ day: "", places: [] });
});
