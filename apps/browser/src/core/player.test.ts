import { describe, expect, it } from "vitest";
import { CONTINUE_FROM_S, HEARD_MS, LINGER_MS, LONG_S, REST_MS, clock, continueAt, mayChangeSpeed, readPlayer, stepLife, words, type Life, type Spot } from "./player";

const T = 1_700_000_000_000;

describe("a player's life", () => {
  it("shows after two seconds of sound, so a ding never does", () => {
    let l = stepLife(undefined, true, T);
    expect(l).toEqual({ since: T, shown: false });
    expect(stepLife(l, false, T + 600)).toBeUndefined();
    l = stepLife(l, true, T + HEARD_MS - 1);
    expect(l?.shown).toBe(false);
    expect(stepLife(l, true, T + HEARD_MS)?.shown).toBe(true);
  });
  const on: Life = { since: T, shown: true };
  it("stays a minute after a pause, then leaves", () => {
    const l = stepLife(on, false, T + 10_000);
    expect(l?.pausedAt).toBe(T + 10_000);
    expect(stepLife(l, false, T + 10_000 + LINGER_MS - 1)).toBe(l);
    expect(stepLife(l, false, T + 10_000 + LINGER_MS)).toBeUndefined();
    expect(stepLife(l, false, T + 10_000 + LINGER_MS, true)).toBe(l);
  });
  it("playing again starts it anew, in front", () => {
    expect(stepLife({ ...on, pausedAt: T + 1 }, true, T + 5000)).toEqual({ since: T + 5000, shown: true });
  });
  it("closed, it stays away through a short gap and comes back when it plays again after a rest", () => {
    const shut = { ...on, closed: true };
    expect(stepLife(shut, true, T + 60_000)).toBe(shut);
    expect(stepLife({ ...shut, pausedAt: T }, true, T + REST_MS - 1)?.closed).toBe(true);
    expect(stepLife({ ...shut, pausedAt: T }, true, T + REST_MS)?.closed).toBeUndefined();
  });
});

describe("what a page answers is checked", () => {
  const ok = { found: 1, on: true, sound: true, video: false, at: 5, length: 100, seek: true, rate: 1, title: "A", by: "B" };
  it.each([null, undefined, 3, "x", [], {}, { on: "yes", found: 1 }, { on: true }])("refuses %j", (v) => { expect(readPlayer(v)).toBeNull(); });
  it("drops what is not a number, not a time, or not words", () => {
    const r = readPlayer({ ...ok, at: -1, length: "9", rate: 1e9, title: { a: 1 }, by: "\u202e\u0000 ", pip: "yes" });
    expect(r).toEqual({ reach: true, on: true, sound: true, video: false, ended: false, seek: false });
  });
  it("keeps a position inside its length, and one line of words", () => {
    expect(readPlayer({ ...ok, at: 500 })?.at).toBe(100);
    expect(words(" a\n\u202eb\t c ")).toBe("a b c");
  });
  it("offers speed for a video or something long, never a song or a live stream", () => {
    const may = (o: object) => { const r = readPlayer({ ...ok, ...o }); return r && mayChangeSpeed(r); };
    expect([may({}), may({ length: LONG_S }), may({ video: true }), may({ video: true, length: -1 })]).toEqual([false, true, true, false]);
  });
});

describe("continue where it was", () => {
  const was: Spot = { url: "https://a.example/ep", at: 1450, length: 1920, load: "1" };
  const now: Spot = { ...was, at: 2, load: "2" };
  it("offers the place on a new load of the same page that starts over", () => { expect(continueAt(was, now)).toBe(1450); });
  it.each<[string, Spot | undefined, Spot]>([
    ["nothing was kept", undefined, now],
    ["the same load", was, { ...now, load: "1" }],
    ["another address", was, { ...now, url: "https://a.example/other" }],
    ["another length", was, { ...now, length: 1800 }],
    ["the page went on by itself", was, { ...now, at: 1448 }],
    ["it had only begun", { ...was, at: CONTINUE_FROM_S - 1 }, now],
    ["it was over", { ...was, at: 1915 }, now],
    ["something short", { ...was, length: 300, at: 200 }, { ...now, length: 300 }],
  ])("not when %s", (_, a, b) => { expect(continueAt(a, b)).toBeUndefined(); });
  it("writes times", () => { expect([clock(1450), clock(9), clock(3723)]).toEqual(["24:10", "0:09", "1:02:03"]); });
});
