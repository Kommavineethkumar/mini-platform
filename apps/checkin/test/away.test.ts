// Who is away by Schedule, as far as it can be told, and what that says of a check-in day and a round.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { awayLine, daysAsked, daysAway, meanwhile, NOBODY_AWAY, readSaid, type Said } from "../src/away";
import { dayNow, KEY, type DaysEntry, type Plan } from "../src/checkinDays";
import type { Update } from "../src/core";
import { localDay, dayStart } from "../src/days";
import { dayLine, dayStatus } from "../src/dayStatus";
import { roundProblem, step, takeNow, type RoundValue } from "../src/round";
import type { Member } from "../src/whosin";

// 14 December 2026 is a Monday. Schedule's days are dates, so this holds in any time zone.
const MON = "2026-12-14", at = (d: number, h: number) => new Date(2026, 11, d, h).getTime();
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: at(14, 9) }); });
afterEach(() => { vi.useRealTimers(); });
const people: Member[] = [{ id: "me", name: "Mira" }, { id: "u1", name: "Asha" }, { id: "u2", name: "Rico" }, { id: "u3", name: "Sam" }];
const row = (person: string, from: string, to: string, more: object = {}) => ({ person, from, to, ...more });
const says = (...away: object[]): Said[] => readSaid({ events: [], away });
const of = (said: Said[], list: Member[] | null | undefined = people, feed: Update[] = []) => daysAway(said, list, feed, "me");
const post = (id: string, who: string, when: number, name = who): Update => ({ id, createdAt: when, health: "on_track", body: "## Completed\n- x\n\n## Up next\nNone\n\n## Blockers\nNone", author: { name, ...{ id: who } } });
const RICO = row("Rico", "2026-12-10", "2026-12-18", { cover: "Sam" });

it("reads only who is away, and nothing from an older Schedule, a refusal, or what does not fit", () => {
  expect(says(RICO)).toEqual([{ name: "Rico", from: "2026-12-10", end: "2026-12-19", cover: "Sam", yours: false }]);
  for (const out of [null, "x", {}, { events: [] }, { away: "Rico" }, { away: [RICO], problem: "Mini is locked." }]) expect(readSaid(out)).toEqual([]);
  expect(says({ person: "", from: MON, to: MON }, { person: "Rico", from: MON, to: "2026-12-13" }, { person: "Rico", from: "soon", to: MON }, null as never)).toEqual([]);
  // A whole day of somebody's own, and one that is Only me, are events and no word that they are away.
  expect(readSaid({ private: true, events: [{ title: "Holiday", start: `${MON}T00:00`, end: "2026-12-19T00:00", private: true, busy: true }] })).toEqual([]);
  // Schedule answers 31 days at most.
  const { from, to } = daysAsked(MON);
  expect(localDay(dayStart(to)) - localDay(dayStart(from)) + 1).toBeLessThanOrEqual(31);
});

it("knows whose days they are by the one name they can mean, the day they are back, and who covers", () => {
  const out = of(says(RICO));
  expect(out.on("u2", MON)).toEqual({ back: "2026-12-21", cover: { id: "u3", name: "Sam" } });
  expect(out.on("u2", "2026-12-19")).toBeUndefined();
  expect(out.on("u1", MON)).toBeUndefined();
  // Friday, and then the whole next week as days of its own.
  expect(of(says(row("Rico", "2026-12-14", "2026-12-18"), row("Rico", "2026-12-21", "2026-12-22"))).on("u2", MON)?.back).toBe("2026-12-23");
  expect(of(says(row("  rico ", MON, MON))).on("u2", MON)).toEqual({ back: "2026-12-15" });
});

it("claims nothing where it is not sure", () => {
  const said = says(RICO), two = { id: "u9", name: "Rico" };
  expect(of(said, [...people, two]).on("u2", MON)).toBeUndefined();
  // The other one is not in the project any more, and wrote here.
  expect(of(said, people, [post("a", "u9", at(1, 9), "Rico")]).on("u2", MON)).toBeUndefined();
  for (const list of [null, undefined]) expect(daysAway(said, list, [], "me").on("u2", MON)).toBeUndefined();
  // One person is not away twice on one day.
  expect(of(says(RICO, row("Rico", MON, MON))).on("u2", MON)).toBeUndefined();
  // Two of the name of who covers: that part is left out.
  expect(of(said, [...people, { id: "u8", name: "Sam" }]).on("u2", MON)).toEqual({ back: "2026-12-21" });
  // What is marked as mine is never somebody else's of my name.
  expect(of(says(row("Rico", MON, MON, { yours: true }))).on("u2", MON)).toBeUndefined();
});

it("knows my own days by Schedule's word, or by my name where it did not know who asks", () => {
  expect(of(says(row("M.", MON, MON, { yours: true })), null).on("me", MON)).toEqual({ back: "2026-12-15" });
  expect(of(says(row("Mira", MON, MON))).on("me", MON)).toEqual({ back: "2026-12-15" });
  expect(of(says(row("Mira", MON, MON)), [...people, { id: "u7", name: "Mira" }]).on("me", MON)).toBeUndefined();
});

it("says it in one sentence", () => {
  const rico = { name: "Rico", back: "2026-12-21" }, day = new Date(2026, 11, 16).toLocaleDateString(undefined, { weekday: "long" });
  expect(awayLine([], MON)).toBe("");
  expect(awayLine([{ name: "Rico", back: "2026-12-16" }], MON)).toBe(`Rico is away until ${day}.`);
  expect(awayLine([{ name: "Rico", back: "2026-12-15" }, { name: "Dana", back: "2026-12-16" }], MON)).toBe(`Rico is away until tomorrow, and Dana until ${day}.`);
  expect(awayLine([{ name: "Rico", back: "2026-12-15" }, { name: "Dana", back: "2026-12-15" }], MON)).toBe("Rico and Dana are away until tomorrow.");
  expect(awayLine([rico, { name: "Dana", back: "2026-12-15" }, { name: "Lee", back: "2026-12-16" }], MON)).toBe("Rico, Dana and Lee are away.");
  // Where the reader is, that day has begun already.
  expect(awayLine([{ name: "Rico", back: MON }], MON)).toBe("Rico is away.");
});

const plan: Plan = { days: [1], time: "11:00", zone: "UTC" }, agreed: DaysEntry = { id: KEY, value: { kind: "days", ...plan, name: "Asha" }, seq: 1, by: "u1", at: 1 };
it("a check-in day does not count who is away, and says so by name", () => {
  const now = Date.parse("2026-12-14T08:00Z"), day = dayNow(plan, now);
  const line = (feed: Update[], said: Said[]) => { const s = dayStatus({ day, feed, entries: [agreed], people, me: "me", canWrite: true, nameOf: () => undefined, now, offOn: of(said, people, feed).on }); return { s, text: dayLine(s, day, "me", "UTC", now) }; };
  const all = [post("a", "u1", now - 9, "Asha"), post("s", "u3", now - 5, "Sam"), post("m", "me", now - 3, "Mira")];
  expect(line(all, []).text).toBe("You, Asha and Sam have checked in, 1 to go.");
  expect(line(all, says(row("Rico", "2026-12-10", MON))).text).toBe("Everyone else has checked in. Rico is away until tomorrow.");
  expect(line(all.slice(0, 1), says(row("Rico", "2026-12-10", MON))).s.notYet?.map(p => p.name)).toEqual(["Mira", "Sam"]);
  // Who writes one after all has checked in like anybody else.
  expect(line([...all, post("r", "u2", now, "Rico")], says(row("Rico", "2026-12-10", MON))).text).toBe("Everyone has checked in.");
  const mine = line(all.slice(0, 2), says(row("Mira", MON, MON, { yours: true })));
  expect(mine.s.me).toBe("off");
  expect(mine.text).toBe("You are away until tomorrow. Asha and Sam have checked in, 1 to go.");
});

it("says once what happened meanwhile, only to who is just back and has written nothing since", () => {
  const was = says(row("Mira", "2026-12-07", "2026-12-11", { yours: true })), away = of(was).before("me", MON);
  const feed = [post("1", "u1", at(8, 9), "Asha"), post("2", "u1", at(9, 9), "Asha"), post("3", "u2", at(10, 9), "Rico"), post("0", "u3", at(4, 9), "Sam")];
  expect(away).toMatchObject({ from: "2026-12-07", end: "2026-12-12" });
  expect(meanwhile(away, feed, "me", () => undefined)).toBe("While you were away, Asha and Rico checked in 3 times.");
  expect(meanwhile(away, [...feed, post("m", "me", at(14, 8), "Mira")], "me", () => undefined)).toBe("");
  expect(meanwhile(away, [], "me", () => undefined)).toBe("");
  expect(of(was).before("me", "2026-12-25")).toBeUndefined();
  expect(NOBODY_AWAY.before("me", MON)).toBeUndefined();
});

const stops = ["a", "b", "c", "d"].map(id => ({ id, name: id.toUpperCase() })), round = (more: Partial<RoundValue> = {}): RoundValue => ({ kind: "round", id: "r", since: at(14, 0), stops, at: 0, far: 0, name: "A", ...more });
it("a round passes over who is away both ways, and never whoever it was at", () => {
  const gone = (...ids: string[]) => (id: string) => ids.includes(id);
  const one = step(round(), 1, gone("b", "c"));
  expect(one).toMatchObject({ at: 3, far: 3, passed: ["b", "c"] });
  expect(step(one as RoundValue, -1, gone("b", "c"))).toMatchObject({ at: 0, far: 3 });
  // Back finds whoever has come since, and they are passed over no more.
  expect(step(one as RoundValue, -1, gone("b"))).toMatchObject({ at: 2, passed: ["b"] });
  expect(step(round({ at: 1, far: 2 }), 1, gone("c"))).toMatchObject({ at: 2 });
  expect(step(round({ at: 2, far: 2 }), 1, gone("d"))).toBeNull();
  expect(step(round(), 1)).toEqual(round({ at: 1, far: 1 }));
  expect(roundProblem("round", one)).toBeNull();
});
it("takes somebody now without moving anybody else's place", () => {
  const ids = (v: RoundValue | null) => [v?.stops.map(s => s.id).join(""), v?.at, v?.far, v?.passed];
  expect(ids(takeNow(round({ at: 2, far: 2, passed: ["b"] }), "b"))).toEqual(["acbd", 2, 2, undefined]);
  expect(ids(takeNow(round(), "c"))).toEqual(["acbd", 1, 1, undefined]);
  expect(ids(takeNow(round({ at: 2, far: 2, passed: ["b"] }), "d"))).toEqual(["abcd", 3, 3, ["b"]]);
  expect(takeNow(round(), "a")).toBeNull();
  expect(takeNow(round(), "x")).toBeNull();
});
