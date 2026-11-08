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

import { isTakeoverMode, parseModeRequest, planMode, voiceIslandApp, VOICE_ISLAND_ID } from "./island";

describe("island takeover requests", () => {
  it("accepts only the three modes, from a well-formed bridge message", () => {
    expect(parseModeRequest({ mini: 1, type: "island.mode", mode: "stage", id: "a1" })).toEqual({ mode: "stage", id: "a1" });
    expect(parseModeRequest({ mini: 1, type: "island.mode", mode: "bar" })).toEqual({ mode: "bar", id: undefined });
    for (const bad of [null, "bar", [], { mini: 1, type: "island.mode", mode: "full" }, { mini: 2, type: "island.mode", mode: "bar" }, { mini: 1, type: "island", mode: "bar" },
      { mini: 1, type: "island.mode", mode: "bar", id: 5 }, { mini: 1, type: "island.mode", mode: "bar", id: "" }, { mini: 1, type: "island.mode", mode: "bar", id: "x".repeat(201) }]) {
      expect(parseModeRequest(bad)).toBeNull();
    }
    expect(isTakeoverMode("rest")).toBe(true);
    expect(isTakeoverMode("Bar")).toBe(false);
  });
  it("plans what the shell does for each change", () => {
    expect(planMode("rest", "rest", false)).toBeNull();
    expect(planMode("rest", "bar", false)).toMatchObject({ kind: "enter", during: "band", after: "band" });
    expect(planMode("bar", "stage", false)).toMatchObject({ kind: "unfold", durationMs: 540, during: "stage", after: "stage", amount: 1 });
    expect(planMode("stage", "bar", false)).toMatchObject({ kind: "fold", durationMs: 540, during: "stage", after: "band", amount: 0 });
    expect(planMode("stage", "rest", false)).toMatchObject({ kind: "leave", during: "stage", after: "none" });
    expect(planMode("bar", "rest", false)).toMatchObject({ kind: "leave", during: "band", after: "none" });
    expect(planMode("rest", "stage", false)).toMatchObject({ kind: "enter", during: "stage", after: "stage" });
    expect(planMode("bar", "stage", true)?.durationMs).toBe(160);
  });
  it("finds Voice Island only when it is enabled and has a topbar-island view", () => {
    const app = (o: object = {}) => ({ id: VOICE_ISLAND_ID, enabled: true, manifest: { entry: { ui: "ui/index.html" }, views: [{ id: "bar", slots: ["topbar-island"] }] }, ...o });
    expect(voiceIslandApp([app()])?.id).toBe(VOICE_ISLAND_ID);
    expect(voiceIslandApp([app({ enabled: false })])).toBeNull();
    expect(voiceIslandApp([app({ id: "dev.mini.voice" })])).toBeNull();
    expect(voiceIslandApp([app({ manifest: { entry: { ui: "x" }, views: [{ id: "main", slots: ["pane"] }] } })])).toBeNull();
  });
});

describe("which app shows the island and which answers voice", () => {
  const mk = (id: string, view: string, over: Record<string, unknown> = {}) => ({ id, enabled: true, manifest: { entry: { ui: "x" }, views: [{ id: view, slots: ["topbar-island"] }] }, ...over });
  it("takes the island only from an app the host says came from Mini (source, not the id or publisher in a manifest)", async () => {
    const { islandApp, takeoverApp, voiceCommandApp, voiceSessionApp, ISLAND_ID, VOICE_ID } = await import("./island");
    expect(takeoverApp([mk(ISLAND_ID, "bar", { firstParty: true })])?.id).toBe(ISLAND_ID);
    expect(takeoverApp([mk(ISLAND_ID, "bar")])?.id).toBe(ISLAND_ID); // an older host sends no flag: it only installs first-party ids
    expect(islandApp([mk(ISLAND_ID, "bar", { firstParty: false })])).toBeNull();
    expect(takeoverApp([mk(VOICE_ISLAND_ID, "bar", { firstParty: false })])).toBeNull();
    expect(voiceSessionApp([mk(VOICE_ID, "session", { firstParty: false })])).toBeNull();
    expect(voiceCommandApp([mk(VOICE_ID, "session", { firstParty: false }), mk(VOICE_ISLAND_ID, "bar", { firstParty: false })])).toBeNull();
    // a first-party copy still wins over a non-first-party one listed before it
    expect((islandApp([mk(ISLAND_ID, "bar", { firstParty: false }), mk(ISLAND_ID, "bar", { firstParty: true })]) as { firstParty?: boolean } | null)?.firstParty).toBe(true);
  });
  it("prefers the Island app, then the retired Voice Island", async () => {
    const { islandApp, takeoverApp, voiceCommandApp, voiceSessionApp, ISLAND_ID, VOICE_ID } = await import("./island");
    const isl = mk(ISLAND_ID, "bar"), voice = mk(VOICE_ID, "session"), old = mk(VOICE_ISLAND_ID, "bar");
    expect(takeoverApp([old, isl])?.id).toBe(ISLAND_ID);
    expect(takeoverApp([old])?.id).toBe(VOICE_ISLAND_ID);
    expect(takeoverApp([old, voice])).toBeNull(); // the new Voice shows itself; the retired app would only get in the way
    expect(takeoverApp([voice])).toBeNull();
    expect(islandApp([mk(ISLAND_ID, "bar", { enabled: false })])).toBeNull();
    expect(voiceCommandApp([old, voice])?.id).toBe(VOICE_ID);
    expect(voiceCommandApp([old])?.id).toBe(VOICE_ISLAND_ID);
    expect(voiceCommandApp([isl])).toBeNull();
    // the old Voice app (no `session` view) is not a session provider
    expect(voiceSessionApp([mk(VOICE_ID, "main")])).toBeNull();
  });
});
