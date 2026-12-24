// Putting a conversation aside (src/aside.ts): what brings it back, and which moments are offered.
import { describe, expect, it } from "vitest";
import type { Message } from "@mini/types";
import { backWords, momentsOf, placeOf, readAside, type Aside } from "../src/aside";
import type { DayPoint } from "../src/brief";

const ME = "user:usr_me", AVA = "user:usr_ava";
const msg = (seq: number, from: string): Message => ({ id: `m${seq}`, conversation: "c", seq, from, body: "x", mentions: [], hops: 0, at: seq }) as unknown as Message;
const done: Aside = { how: "done", seq: 5, at: 0 };
// A Thursday, 10:00 on this device's clock.
const NOW = new Date(2026, 11, 24, 10).getTime();
const day = (d: string, text: string) => ({ day: d, line: { text } }) as unknown as DayPoint;

describe("what brings a conversation back", () => {
  it("stays away until someone else writes", () => {
    expect(placeOf(undefined, 5, [], ME, 0)).toBe("in");
    expect(placeOf(done, 5, [msg(5, AVA)], ME, 0)).toBe("away");
    expect(placeOf(done, 6, [msg(5, AVA), msg(6, ME)], ME, 0)).toBe("away");
    expect(placeOf(done, 7, [msg(5, AVA), msg(6, ME), msg(7, AVA)], ME, 0)).toBe("in");
  });
  it("comes back when what came since is not all known", () => {
    expect(placeOf(done, 7, [msg(7, ME)], ME, 0)).toBe("in");
    expect(placeOf(done, 6, undefined, ME, 0)).toBe("in");
  });
  it("comes back on its day", () => {
    const later: Aside = { how: "later", seq: 5, at: 0, until: 100 };
    expect(placeOf(later, 5, [], ME, 99)).toBe("away");
    expect(placeOf(later, 5, [], ME, 100)).toBe("due");
  });
  it("reads only records it wrote", () => {
    expect(readAside({ how: "later", seq: 1, at: 2, until: 3, x: 1 })).toEqual({ how: "later", seq: 1, at: 2, until: 3 });
    for (const bad of [null, "done", {}, { how: "gone", seq: 1, at: 1 }, { how: "done", seq: "1", at: 1 }]) expect(readAside(bad)).toBeNull();
  });
});

describe("when it can come back", () => {
  const ids = (now: number, days: DayPoint[] = []) => momentsOf(now, days, "en-US").map((m) => m.id);
  it("offers the usual moments", () => {
    expect(ids(NOW)).toEqual(["evening", "tomorrow", "monday", "reply"]);
    expect(ids(new Date(2026, 11, 24, 19).getTime())).toEqual(["tomorrow", "monday", "reply"]);
  });
  it("puts the days the conversation names first, each day once", () => {
    const m = momentsOf(NOW, [day("2026-12-20", "past"), day("2026-12-28", "Can we move the tasting to 28 December?"), day("2026-12-30", "b"), day("2027-01-01", "c")], "en-US");
    expect(m.map((x) => x.id)).toEqual(["day:2026-12-28", "day:2026-12-30", "evening", "tomorrow", "reply"]);
    expect(m[0]?.sub).toBe("Can we move the tasting to 28 December?");
    expect(new Date(m[0]?.until ?? 0).getHours()).toBe(9);
  });
  it("on a Sunday, tomorrow and Monday are the same day, offered once", () => {
    expect(ids(new Date(2026, 11, 27, 10).getTime())).toEqual(["evening", "tomorrow", "reply"]);
  });
  it("on a Monday, Monday is next week", () => {
    const m = momentsOf(new Date(2026, 11, 28, 10).getTime(), []).find((x) => x.id === "monday");
    expect(new Date(m?.until ?? 0).getDate()).toBe(4);
  });
  it("says when in words", () => {
    expect(backWords(done, NOW)).toBe("Done");
    expect(backWords({ how: "later", seq: 1, at: 0 }, NOW)).toBe("When they write back");
    expect(backWords({ how: "later", seq: 1, at: 0, until: new Date(2026, 11, 25, 9).getTime() }, NOW)).toBe("Tomorrow");
  });
});
