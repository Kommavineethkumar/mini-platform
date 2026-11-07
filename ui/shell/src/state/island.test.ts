import { describe, expect, it } from "vitest";
import { applyIsland, DONE_TTL_MS, normalizeIslandState, pickIsland, progressOf, requestEntry, sortEntries, sweepIsland, type IslandEntry } from "./island";

const e = (appId: string, kind: IslandEntry["kind"], at: number, text = ""): IslandEntry => ({ appId, kind, text, at });

describe("island priority", () => {
  it("picks Needs you › Listening › Working › Done › Admin › Rest", () => {
    const now = 1000;
    const order: IslandEntry["kind"][] = ["needs", "listening", "working", "done", "admin", "rest"];
    for (let i = 0; i < order.length - 1; i++) {
      // the newer low-priority entry must not beat the older high-priority one
      const hi = e("hi", order[i]!, now - 500), lo = e("lo", order[i + 1]!, now);
      const got = pickIsland([lo, hi], now);
      expect(got?.appId).toBe("hi");
    }
    expect(pickIsland([e("a", "rest", 1)], now)).toBeNull();
    expect(pickIsland([], now)).toBeNull();
  });
  it("latest wins within a priority", () => {
    expect(pickIsland([e("a", "working", 1), e("b", "working", 5), e("c", "working", 3)], 10)?.appId).toBe("b");
  });
  it("expired done entries do not show", () => {
    expect(pickIsland([e("a", "done", 0), e("b", "admin", 5)], DONE_TTL_MS + 1)?.appId).toBe("b");
    expect(pickIsland([e("a", "done", 0)], 100)?.appId).toBe("a");
  });
  it("sorts for the expanded card", () => {
    expect(sortEntries([e("a", "done", 9), e("b", "needs", 1), e("c", "working", 5)]).map((x) => x.appId)).toEqual(["b", "c", "a"]);
  });
});

describe("applyIsland", () => {
  it("normalises states and aliases", () => {
    expect(["Needs you", "needs_you", "LISTENING", "running", "complete", "idle", "", "weird"].map(normalizeIslandState)).toEqual(["needs", "needs", "listening", "working", "done", "rest", "rest", "working"]);
  });
  it("sets, replaces and clears an app's entry", () => {
    let m = applyIsland({}, { appId: "a", state: "working", text: "Hi", progress: 0.4 }, 5);
    expect(m.a).toMatchObject({ kind: "working", text: "Hi", progress: 0.4, at: 5 });
    m = applyIsland(m, { appId: "a", state: "done", text: "Bye" }, 9);
    expect(m.a!.kind).toBe("done");
    expect(applyIsland(m, { appId: "a", state: "rest" })).toEqual({});
    const same = {};
    expect(applyIsland(same, { appId: "zzz", state: "rest" })).toBe(same);
  });
  it("progress in several shapes", () => {
    expect(progressOf(0.5)).toEqual({ frac: 0.5 });
    expect(progressOf(50)).toEqual({ frac: 0.5 });
    expect(progressOf({ done: 3, total: 5 })).toEqual({ frac: 0.6, label: "3 of 5" });
    expect(progressOf("x")).toBeUndefined();
    expect(progressOf(NaN)).toBeUndefined();
  });
  it("sweeps expired done entries", () => {
    const m = { a: e("a", "done", 0), b: e("b", "working", 0) };
    expect(Object.keys(sweepIsland(m, DONE_TTL_MS + 1))).toEqual(["b"]);
    expect(sweepIsland(m, 5)).toBe(m);
  });
});

describe("requestEntry", () => {
  const r = (id: string, summary: string, createdAt: number) => ({ id, summary, createdAt });
  it("one request shows its summary, several show a count", () => {
    expect(requestEntry([r("1", "Allow typing on github.com?", 5)])).toMatchObject({ kind: "needs", text: "Allow typing on github.com?", requestId: "1" });
    expect(requestEntry([r("1", "a", 1), r("2", "b", 2)])).toMatchObject({ text: "2 requests need you", at: 2 });
    expect(requestEntry([])).toBeNull();
  });
  it("dismissed requests are ignored", () => {
    expect(requestEntry([r("1", "a", 1), r("2", "b", 2)], new Set(["2"]))?.requestId).toBe("1");
    expect(requestEntry([r("1", "a", 1)], new Set(["1"]))).toBeNull();
  });
  it("a pending request beats a working run", () => {
    const need = requestEntry([r("1", "a", 1)])!;
    expect(pickIsland([e("agent", "working", 99), need], 100)?.kind).toBe("needs");
  });
});
