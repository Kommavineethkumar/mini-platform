import { describe, expect, it } from "vitest";
import { NEW_FOR_MS, noteSeen, SEEN_KEY } from "./newApps";

const store = (start: Record<string, string> = {}) => {
  const m = new Map(Object.entries(start));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
};

describe("noteSeen", () => {
  it("marks nothing the first time, then only what was added, for a week", () => {
    const s = store();
    expect([...noteSeen(["a", "b"], 1000, s)]).toEqual([]);
    expect([...noteSeen(["a", "b", "c"], 2000, s)]).toEqual(["c"]);
    expect([...noteSeen(["a", "b", "c", "d"], 2000 + NEW_FOR_MS - 1, s)]).toEqual(["c", "d"]);
    expect([...noteSeen(["a", "b", "c", "d"], 2000 + NEW_FOR_MS, s)]).toEqual(["d"]);
  });
  it("an app that was away for a while and came back is not new", () => {
    const s = store();
    noteSeen(["a", "b"], 1000, s);
    noteSeen(["a"], 2000, s);
    expect(noteSeen(["a", "b"], 3000, s).size).toBe(0);
  });
  it("starts over from what it cannot read, and marks nothing on a device that keeps nothing", () => {
    expect(noteSeen(["a"], 1000, store({ [SEEN_KEY]: "[1" })).size).toBe(0);
    const full = { getItem: () => JSON.stringify({ a: 0 }), setItem: () => { throw new Error("full"); } };
    expect(noteSeen(["a", "b"], 1000, full).size).toBe(0);
    expect(noteSeen(["a"], 1000, undefined).size).toBe(0);
  });
});
