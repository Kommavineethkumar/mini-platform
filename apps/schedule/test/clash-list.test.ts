import { describe, expect, it } from "vitest";
import { clashPairs, clashesSaid, freeTimeFor, movesOf, takenAround, withLeft } from "../src/clashList";
import { expandEvents, type ScheduleEvent } from "../src/model";

const me = { id: "u1", name: "Rico" }, asha = { id: "u2", name: "Asha" }, on = (d: number, h: number, m = 0) => new Date(2024, 1, d, h, m).getTime();
const s = (id: string, start: number, end: number, more: Partial<ScheduleEvent> = {}, priv = false, readOnly = false) =>
  ({ id, value: { title: id, kind: "meeting" as const, start, end, host: me, attendees: [], ...more }, private: priv, readOnly });
const occ = (...all: ReturnType<typeof s>[]) => expandEvents(all, { start: on(5, 0), end: on(27, 0) });

describe("what clashes", () => {
  it("is two events at once, a series that meets another once with how often, and no whole day", () => {
    const found = clashPairs(occ(s("a", on(6, 10), on(6, 11), { repeat: "weekly" }), s("b", on(6, 10, 30), on(6, 12), { repeat: "weekly" }), s("trip", on(6, 0), on(8, 0)), s("next", on(6, 12), on(6, 13))), on(5, 9));
    expect(found.map((c) => [c.a.eventId, c.b.eventId, c.again, c.travel])).toEqual([["a", "b", 2, false]]);
  });
  it("is the way to an event over another one's hours, and not two ways over each other", () => {
    const holds = (min: number) => (o: { value: { start: number; end: number } }) => ({ start: o.value.start - min * 60_000, end: o.value.end + min * 60_000 });
    const all = occ(s("a", on(6, 10), on(6, 11)), s("b", on(6, 11, 20), on(6, 12)));
    expect(clashPairs(all, on(5, 9), holds(30))[0]).toMatchObject({ travel: true });
    expect(clashPairs(all, on(5, 9), holds(15))).toEqual([]);
  });
});

it("moves the one that fewer people hear of, never one that is somebody else's", () => {
  const pair = (a: ReturnType<typeof s>, b: ReturnType<typeof s>) => { const [p] = clashPairs(occ(a, b), on(5, 9)); if (!p) throw new Error("no clash"); return movesOf(p, me)?.eventId; };
  expect(pair(s("team", on(6, 10), on(6, 11), { attendees: [asha] }), s("own", on(6, 10), on(6, 11)))).toBe("own");
  expect(pair(s("hers", on(6, 10), on(6, 11), { host: asha, attendees: [me] }), s("mine", on(6, 10), on(6, 11), { attendees: [asha] }))).toBe("mine");
  const [own] = clashPairs(occ(s("imported", on(6, 10), on(6, 11), { host: asha }), s("other", on(6, 10), on(6, 12), { host: asha })), on(5, 9));
  expect(own && [movesOf(own, me), movesOf(own, me, true)?.eventId]).toEqual([null, "imported"]);
  expect(pair(s("hers", on(6, 10), on(6, 11), { host: asha, attendees: [me] }), s("locked", on(6, 10), on(6, 11), {}, false, true))).toBeUndefined();
});

it("offers the first free time after it that day, else the same time on a day like it", () => {
  const [o] = occ(s("own", on(9, 10), on(9, 11)));
  if (!o) throw new Error("none");
  expect(freeTimeFor(o, [{ start: on(9, 10, 30), end: on(9, 12, 10) }], on(5, 9))).toEqual({ start: on(9, 12, 15), end: on(9, 13, 15) });
  // Friday is full: Monday, not the weekend.
  expect(freeTimeFor(o, [{ start: on(9, 8), end: on(9, 18) }], on(5, 9))).toEqual({ start: on(12, 10), end: on(12, 11) });
});

it("minds what the others on it have on, and a clash that was left comes back once it changes", () => {
  const all = occ(s("own", on(6, 10), on(6, 11), { attendees: [asha] }), s("hers", on(6, 12), on(6, 13), { host: asha }), s("away", on(6, 14), on(6, 15), { host: { id: "u9", name: "Zed" } }));
  const [own] = all.filter((x) => x.eventId === "own");
  if (!own) throw new Error("none");
  expect(takenAround(own, all, me, () => null)).toEqual([{ start: on(6, 12), end: on(6, 13) }]);
  const key = (h: number) => clashPairs(occ(s("a", on(6, 10), on(6, 11)), s("b", on(6, 10), on(6, h))), on(5, 9))[0]?.key;
  expect(key(12)).not.toBe(key(13));
  expect(withLeft(withLeft([], "x", true), "x", false)).toEqual([]);
  expect([clashesSaid(2), clashesSaid(0)]).toEqual(["2 in the next 4 weeks", "None new"]);
});
