// @vitest-environment happy-dom
// The 4 s island sweep in store.ts: `islands` is a map keyed by app id, so "any islands?" and "did the sweep drop one?"
// cannot be read off a `.length` (a map has none, and every sweep was skipped).
import { afterEach, describe, expect, it } from "vitest";
import { effect } from "@preact/signals";
import { DONE_TTL_MS, type IslandEntry } from "./island";
import { islands, sweepIslands } from "./store";

const entry = (appId: string, kind: IslandEntry["kind"], at: number): IslandEntry => ({ appId, kind, text: appId, at });

afterEach(() => { islands.value = {}; });

describe("the island sweep", () => {
  it("drops a finished island once its time is up and keeps the rest", () => {
    islands.value = { a: entry("a", "done", 1000), b: entry("b", "needs", 1000) };
    sweepIslands(1000 + DONE_TTL_MS);
    expect(Object.keys(islands.value)).toEqual(["a", "b"]);
    sweepIslands(1001 + DONE_TTL_MS);
    expect(Object.keys(islands.value)).toEqual(["b"]);
  });

  it("writes nothing when there are no islands or none is due", () => {
    let writes = -1;
    const stop = effect(() => { void islands.value; writes++; });
    sweepIslands(5_000_000);
    islands.value = { b: entry("b", "needs", 0) };
    sweepIslands(5_000_000);
    stop();
    expect(writes).toBe(1); // only the assignment above
  });
});
