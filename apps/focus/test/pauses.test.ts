import { describe, expect, it } from "vitest";
import { between, blockSaid, countsOf, countWords, OWN_MAX, parsePauses, PAUSES_MAX, pauseOf, pausesSaid, withPause, withReason, type Pause, type Pauses, type Reason } from "../src/pauses";

const at = (d: number, h: number, m = 0) => new Date(2026, 5, d, h, m).getTime();
let n = 0;
const p = (reason?: Reason, when = at(3, 10), block = "b1", words?: string): Pause => ({ block, end: `e${n++}`, at: when, ...(reason ? { reason } : {}), ...(words ? { words } : {}) });
const hourOf = (h: number) => new Date(2026, 0, 5, h).toLocaleTimeString("en-US", { hour: "numeric" });
const none: Pauses = { list: [], own: [] };

describe("a pause", () => {
  it("is named by its block and the end it had, and began when the time stood still", () => {
    const s = { status: "paused", startedAt: "2026-06-03T10:00:00.000Z", endsAt: "2026-06-03T10:25:00.000Z", remainingMs: 15 * 60_000 };
    expect(pauseOf(s)).toEqual({ block: s.startedAt, end: s.endsAt, at: Date.parse("2026-06-03T10:10:00.000Z") });
    expect(pauseOf({ ...s, status: "active" })).toBeUndefined();
    expect(pauseOf(undefined)).toBeUndefined();
  });
  it("is noted once, answered with one press, and the same press takes the answer back", () => {
    const pause = p(), noted = withPause(withPause(none, pause), pause);
    expect(noted.list).toHaveLength(1);
    const said = withReason(noted, pause, "message");
    expect(said.list[0]).toEqual({ ...pause, reason: "message" });
    expect(withReason(said, pause, "asked").list[0]?.reason).toBe("asked");
    expect(withReason(said, pause, "message").list).toEqual([pause]);
  });
  it("remembers the last few own words, each once, and forgets none it did not say", () => {
    let all = none;
    for (const w of ["Phone", "Door", " phone ", "Dog", "Lunch"]) all = withReason(all, p(), "other", w);
    expect(all.own).toEqual(["Lunch", "Dog", "phone"]);
    expect(all.own).toHaveLength(OWN_MAX);
    expect(withReason(none, p(), "other", "x".repeat(90)).own[0]).toHaveLength(40);
  });
  it("reads back only pauses, and keeps the latest", () => {
    expect(parsePauses(null)).toEqual(none);
    expect(parsePauses({ list: [null, {}, { block: "b", end: "e", at: "now" }, { block: "b", end: "e", at: 1, reason: "nope", words: "x" }], own: [3, " a  b "] })).toEqual({ list: [{ block: "b", end: "e", at: 1 }], own: ["a b"] });
    let all = none;
    for (let i = 0; i < PAUSES_MAX + 5; i++) all = withPause(all, p());
    expect(all.list).toHaveLength(PAUSES_MAX);
  });
});

describe("the line of a block", () => {
  it("says how often and why, and only what was said", () => {
    expect(blockSaid([p("message"), p("asked"), p("thought", at(3, 9), "b0")], "b1")).toBe("Paused twice: a message, someone asked");
    expect(blockSaid([p("message"), p("message"), p()], "b1")).toBe("Paused 3 times: a message twice");
    expect(blockSaid([p("message"), p("message")], "b1")).toBe("Paused twice: a message");
    expect(blockSaid([p("other", at(3, 9), "b1", "Phone call")], "b1")).toBe("Paused once: Phone call");
    expect(blockSaid([p()], "b1")).toBe("Paused once");
    expect(blockSaid([p()], "b2")).toBe("");
  });
});

describe("the week", () => {
  const week = [p("message", at(1, 14)), p("message", at(1, 15)), p("message", at(2, 14, 30)), p("message", at(3, 15, 10)), p("message", at(3, 14)), p("asked", at(3, 14)), p("asked", at(2, 9)), p("thought", at(2, 11)), p(undefined, at(2, 17))];
  it("is one sentence, from five pauses up", () => {
    expect(pausesSaid(week, "this", hourOf)).toBe("Paused 9 times this week, 5 of them for messages, mostly between 2 and 4 PM.");
    expect(pausesSaid(week.slice(0, 4), "this", hourOf)).toBeNull();
    expect(pausesSaid(week.slice(0, 5), "last", hourOf)).toBe("Paused 5 times last week, all of them for messages, mostly between 2 and 3 PM.");
  });
  it("names no reason and no hours when none stand out", () => {
    expect(pausesSaid([p("message", at(1, 6)), p("asked", at(1, 9)), p("message", at(1, 12)), p("asked", at(1, 15)), p("break", at(1, 18)), p(undefined, at(1, 21))], "this", hourOf)).toBe("Paused 6 times this week.");
  });
  it("counts every answer, what was not said last", () => {
    expect(countsOf(week).map(countWords)).toEqual(["A message 5", "Someone asked 2", "A thought 1", "Not said 1"]);
  });
  it("says two hours as a person would", () => {
    expect(between("2 PM", "4 PM")).toBe("between 2 and 4 PM");
    expect(between("11 AM", "1 PM")).toBe("between 11 AM and 1 PM");
    expect(between("14", "16")).toBe("between 14 and 16");
  });
});
