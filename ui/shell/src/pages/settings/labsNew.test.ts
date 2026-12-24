// Which labs are new on this device, and for how long.
import { describe, expect, it } from "vitest";
import { NEW_FOR_DAYS, newLabs } from "./labsNew";

const DAY = 86_400_000;
const start = 20_000 * DAY;
const store = (init?: string) => { const m = new Map<string, string>(init === undefined ? [] : [["mini.labs.firstSeen", init]]); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };

describe("new labs", () => {
  it("calls nothing new on the first visit, then a lab that arrives later, for two weeks from the visit that shows it", () => {
    const s = store();
    expect([...newLabs(["a", "b"], start, s)]).toEqual([]);
    expect([...newLabs(["a", "b", "c"], start + 40 * DAY, s)]).toEqual(["c"]);
    expect([...newLabs(["a", "b", "c"], start + (40 + NEW_FOR_DAYS - 1) * DAY, s)]).toEqual(["c"]);
    expect([...newLabs(["a", "b", "c"], start + (40 + NEW_FOR_DAYS) * DAY, s)]).toEqual([]);
  });
  it("forgets a lab that is gone, and starts over when what was kept cannot be read", () => {
    const s = store();
    newLabs(["a", "b"], start, s);
    newLabs(["a"], start, s);
    expect(JSON.parse(s.getItem("mini.labs.firstSeen") ?? "")).toEqual({ a: 0 });
    for (const bad of ["{", "[1]", "7", '"x"']) expect([...newLabs(["a"], start, store(bad))], bad).toEqual([]);
  });
  it("calls nothing new where nothing can be kept", () => {
    expect([...newLabs(["a"], start, { getItem: () => "{}", setItem: () => { throw new Error("full"); } })]).toEqual([]);
  });
});
