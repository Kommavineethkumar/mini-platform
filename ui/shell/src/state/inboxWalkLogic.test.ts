import { describe, expect, it } from "vitest";
import { NEW_WALK, again, asking, dealt, follow, leftOf, partDone, placeWords, step, sumWords, takenBack, type Unread, type Walk } from "./inboxWalkLogic";

const u = (work: string, ...keys: string[]): Unread => ({ work, keys: keys.length ? keys : [`${work}1`] });
const start = (...rows: Unread[]): Walk => follow(NEW_WALK, rows);
const ids = (w: Walk) => w.stops.map((s) => s.id);

describe("going through the inbox", () => {
  it("keeps the order it was given and says where the person is", () => {
    const w = start(u("a"), u("b"), u("c"));
    expect([ids(w), placeWords(w), partDone(w)]).toEqual([["a", "b", "c"], "1 of 3", 0]);
    expect(placeWords(step(w, 1))).toBe("2 of 3");
    expect(step(w, -1)).toBe(w);
  });
  it("puts what arrives at the end and leaves the card in front as it is", () => {
    const w = step(start(u("a"), u("b")), 1);
    // News about `b`, which is in front, about `a`, which is still to do, and something new before both in the inbox.
    const next = follow(w, [u("n"), u("a", "a1", "a2"), u("b", "b1", "b2")]);
    expect(ids(next)).toEqual(["a", "b", "n", "b 1"]);
    expect([next.at, next.stops[1].keys, next.stops[0].keys]).toEqual([1, ["b1"], ["a1", "a2"]]);
    expect(follow(next, [u("n"), u("a", "a1", "a2"), u("b", "b1", "b2")])).toBe(next);
  });
  it("lets go of a card that was read elsewhere, but not of the one in front or one that is done", () => {
    const w = dealt(start(u("a"), u("b"), u("c")), "a", "read");
    const next = follow(w, []);
    expect([ids(next), next.at]).toEqual([["a", "b"], 1]);
  });
  it("keeps a card whose answer is on its way, although the row is read by then", () => {
    const w = step(asking(start(u("a"), u("b")), "a"), 1);
    const next = follow(w, [u("b")]);
    expect(ids(next)).toEqual(["a", "b"]);
    expect(sumWords(dealt(next, "a", "answered"))).toBe("1 answered");
    expect(dealt(next, "a", "answered").at).toBe(1);
  });
  it("goes on to the next that is not done, and ends with a truthful sum and what is left", () => {
    let w = start(u("a"), u("b"), u("c"), u("d"));
    w = dealt(w, "a", "read"); w = step(w, 1); w = dealt(w, "c", "snoozed"); w = dealt(w, "d", "answered");
    expect([w.over, partDone(w), sumWords(w), leftOf(w).map((s) => s.id)]).toEqual([true, 1, "1 read, 1 answered, 1 snoozed", ["b"]]);
    w = again(w);
    expect([w.over, w.at]).toEqual([false, 1]);
    w = dealt(w, "b", "read");
    expect([w.over, sumWords(w)]).toEqual([true, "2 read, 1 answered, 1 snoozed"]);
    w = takenBack(w, "a");
    expect([w.over, w.at, sumWords(w)]).toEqual([false, 0, "1 read, 1 answered, 1 snoozed"]);
    expect(sumWords(start(u("a")))).toBe("");
  });
  it("stays at the end when something arrives there", () => {
    const w = follow(dealt(start(u("a")), "a", "read"), [u("b")]);
    expect([w.over, leftOf(w).length, again(w).at]).toEqual([true, 1, 1]);
  });
});
