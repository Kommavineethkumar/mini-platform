import { describe, expect, it } from "vitest";
import type { ActivityEvent } from "@mini/types";
import { apart, aroundOf, copyWords, latelyOf, placeIn } from "./around";

const T = 1_800_000_000_000, MIN = 60_000;
const ev = (id: string, ago: number, o: Partial<ActivityEvent> = {}): ActivityEvent => ({ id, at: T - ago, actor: { kind: "app", appId: "a" }, appId: "a", action: "x", kind: "action.invoke", summary: id, result: "ok", detail: {}, ...o });

describe("around an event", () => {
  it("gives the nearest on both sides, oldest first, without look-ups or what was hours away", () => {
    const e = ev("e", 10 * MIN);
    const log = [ev("n4", 0), ev("n3", 2 * MIN), ev("n2", 4 * MIN), ev("look", 5 * MIN, { actor: { kind: "user" }, detail: { sideEffect: "none" } }), ev("n1", 6 * MIN), e, ev("o1", 12 * MIN), ev("o2", 14 * MIN), ev("far", 300 * MIN)];
    const near = aroundOf(e, log);
    expect(near.before.map((x) => x.id)).toEqual(["o2", "o1"]);
    expect(near.after.map((x) => x.id)).toEqual(["n1", "n2", "n3"]);
    // The page holds more than an hour back from it: nothing nearer can be missing.
    expect(near.whole).toBe(true);
    expect(aroundOf(e, log.slice(0, 7)).whole).toBe(false);
    expect(aroundOf(ev("older", 900 * MIN), log).whole).toBe(false);
  });
  it("says how far apart", () => {
    const e = ev("e", 0);
    expect([apart(e, ev("x", 0)), apart(e, ev("x", 20_000)), apart(ev("e", 5 * MIN), e)]).toEqual(["Same moment", "20 sec before", "5 min after"]);
  });
  it("counts the same thing in the same app only, and the last trouble", () => {
    const e = ev("e", 0);
    expect(latelyOf(e, [e, ev("other", 1, { action: "y" })])).toBeUndefined();
    const so = latelyOf(e, [e, ev("b", 1, { result: "denied" }), ev("c", 2, { result: "error" }), ev("d", 3)]);
    expect(so).toMatchObject({ times: 4, failed: 1, denied: 1 });
    expect(so?.lastBad?.id).toBe("b");
  });
  it("steps through the list, and stops at its ends", () => {
    expect(placeIn(["a", "b", "c"], "b")).toEqual({ at: 1, prev: "a", next: "c" });
    expect(placeIn(["a"], "a")).toEqual({ at: 0, prev: undefined, next: undefined });
    expect(placeIn(["a"], "z")).toEqual({ at: -1 });
  });
  it("copies only what there is", () => { expect(copyWords([["", "Made a note"], ["App", undefined], ["Result", "Done"]])).toBe("Made a note\nResult: Done"); });
});
