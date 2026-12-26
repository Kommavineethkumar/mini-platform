// "Catch up on meetings" (catchUp.ts): which meetings, what is new, and what was missed.
import { describe, expect, it } from "vitest";
import type { Left } from "../src/cameOfIt";
import { CATCH_MOST, caughtFrom, caughtKey, caughtSaid, caughtUp, readSeen, showCaught } from "../src/catchUp";
import type { Occurrence } from "../src/model";

const at = (d: number, h = 10) => new Date(2024, 1, d, h).getTime();
const occ = (id: string, d: number, more: Partial<Occurrence> = {}) => ({ id, eventId: id, day: `2024-02-${String(d).padStart(2, "0")}`, private: false, value: { title: id, start: at(d), end: at(d, 11) }, ...more }) as unknown as Occurrence;
const decided = (by: string, when: number) => ({ id: `o${when}`, text: "Yes", by, at: when });
const step = (who: string, by: string, when: number) => ({ id: `s${who}${when}`, text: "Do", who: { id: who, name: who }, by, at: when });
const left = (o: unknown[], s: unknown[] = []) => ({ outcomes: o, steps: s }) as unknown as Left;
const all: Record<string, Left> = {
  a: left([decided("u2", at(5, 12))]), b: left([decided("u1", at(9))], [step("u2", "u2", at(3)), step("u1", "u2", at(3))]), empty: left([]), theirs: left([decided("u2", at(9))]), mine: left([decided("u2", at(9))]), on: left([decided("u2", at(9))]),
};
const run = (over: Partial<Parameters<typeof caughtUp>[0]> = {}) => caughtUp({
  occurrences: [occ("a", 5), occ("b", 6), occ("empty", 7), occ("theirs", 7), occ("mine", 7, { private: true }), occ("on", 10)], left: (x) => all[x.id] as Left, mine: (x) => x.id !== "theirs", missed: (x) => x.id === "a", me: "u1", seen: at(4), now: at(10), ...over,
});

describe("catching up", () => {
  it("has the person's meetings that are over and left something, the latest first, their own steps on top", () => {
    const got = run();
    expect(got.map((c) => [c.occ.id, c.fresh, c.missed])).toEqual([["b", false, false], ["a", true, true]]);
    expect(got[0]?.steps.map((s) => s.who.id)).toEqual(["u1", "u2"]);
    expect(run({ occurrences: Array.from({ length: 30 }, (_, i) => occ("a", 5, { id: `a${i}` })), left: () => all.a as Left })).toHaveLength(CATCH_MOST);
  });
  it("calls nothing new the first time, nor what the person wrote", () => {
    expect(run({ seen: null }).some((c) => c.fresh)).toBe(false);
    expect(run({ seen: at(6) }).some((c) => c.fresh)).toBe(false);
  });
  it("shows one kind at a time and says in a few words what there is", () => {
    const got = run();
    expect([showCaught(got, "all").length, showCaught(got, "fresh").length, showCaught(got, "missed").length]).toEqual([2, 1, 1]);
    expect([caughtSaid(got), caughtSaid(run({ seen: null })), caughtSaid(run({ seen: null, missed: () => false })), caughtSaid([])]).toEqual(["1 with something new", "1 you could not come to", "2 meetings", "Nothing was written down lately"]);
    expect(caughtFrom(at(20, 15))).toBe(at(6, 0));
  });
  it("reads when it was last closed, and distrusts a clock that was ahead", () => {
    expect([readSeen({ at: 5 }, 9), readSeen({ at: 50 }, 9), readSeen({ at: "5" }, 9), readSeen(null, 9)]).toEqual([5, 9, null, null]);
    expect(caughtKey("a/b")).toBe("schedule.caught.v1/a%2Fb");
  });
});
