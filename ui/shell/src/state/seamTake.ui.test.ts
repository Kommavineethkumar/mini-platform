// @vitest-environment happy-dom
// Living seams, a living source: an app may name what a copy or drag lifted with a token (ids only) and later say that it
// changed there (`seam.changed`). The seam marks the crossings that carried it; only "Take the change" asks the source pane
// for the passage as it reads now and hands it to the pane it went into. The words are never on the log.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAppMessage } from "./bridgeMsg";
import { labSeams, resetLabsForTest } from "./labs";
import { makeSeam } from "./seams";
import { crossingSource, liftAfter, NO_LIFTS, recordAppCrossing, recordAppLift } from "./seamsCrossed";
import { clearSeams, markChangeTaken, markSeamUndone, markSourceChanged, recordSeam, seamLog } from "./seamsSession";
import { sourceChanged, takeChange, type TakeRow } from "./seamTake";
import { ledgerRows, changedCount } from "./seamDivider";

const N = "dev.mini.notes";
const left = { app: N, item: "n1" }, right = { app: N, item: "n2" };
const row: TakeRow = { source: "n1", sourceApp: N, lift: "s1", target: "n2", targetApp: N, landing: "n9" };
const names = { from: "Notes", to: "Notes" };

describe("the source token on the bridge", () => {
  const win = {};
  const msg = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win, "http://127.0.0.1:7410");
  it("keeps a source token of ids only on a copy or drag start, and drops one that could carry words", () => {
    expect(msg({ mini: 1, type: "seam.lifted", via: "copy", source: "s1" })).toEqual({ type: "seam.lifted", via: "copy", ended: false, source: "s1" });
    expect(msg({ mini: 1, type: "seam.lifted", via: "drag", ended: true, source: "s1" })).toEqual({ type: "seam.lifted", via: "drag", ended: true });
    for (const source of ["two words", "https://fixture.invalid", "a/b", "", "x".repeat(65), 3]) {
      expect(msg({ mini: 1, type: "seam.lifted", via: "copy", source })).toEqual({ type: "seam.lifted", via: "copy", ended: false });
    }
  });
  it("takes seam.changed with a token only, and nothing else", () => {
    expect(msg({ mini: 1, type: "seam.changed", source: "s1", text: "the new words" })).toEqual({ type: "seam.changed", source: "s1" });
    expect(msg({ mini: 1, type: "seam.changed", source: "the new words" })).toBeNull();
    expect(msg({ mini: 1, type: "seam.changed" })).toBeNull();
  });
  it("is kept on the log only for a paste or drop from a known pane", () => {
    expect(makeSeam({ from: left, to: right, kind: "paste", content: "text", source: "s1" }, 1)?.source).toBe("s1");
    expect(makeSeam({ from: { app: N }, to: right, kind: "paste", content: "text", source: "s1" }, 1)?.source).toBeUndefined();
    expect(makeSeam({ from: left, to: right, kind: "share", content: "text", source: "s1" }, 1)?.source).toBeUndefined();
    expect(makeSeam({ from: left, to: right, kind: "paste", content: "text", source: "no way" }, 1)?.source).toBeUndefined();
  });
  it("rides from the lift to the crossing", () => {
    const lifts = liftAfter(NO_LIFTS, left, { via: "copy", ended: false, source: "s4" }, 1000);
    expect(crossingSource(lifts, right, "paste", 2000)).toEqual({ ...left, source: "s4" });
  });
});

describe("a change where it came from", () => {
  beforeEach(() => { resetLabsForTest(); labSeams.value = true; clearSeams(); });
  afterEach(() => { clearSeams(); resetLabsForTest(); vi.restoreAllMocks(); });

  it("marks the crossings that carried it, from that pane only, and not one taken back out", () => {
    expect(recordAppLift(left, { via: "copy", ended: false, source: "s1" }, {}, 1000)).toBe(true);
    expect(recordAppCrossing(right, { kind: "text", via: "paste", landing: "n9" }, 2000)).toBe(true);
    recordSeam({ from: left, to: right, kind: "paste", content: "text", source: "s1", landing: "n10" }, 3000);
    recordSeam({ from: right, to: left, kind: "paste", content: "text", source: "s1", landing: "n11" }, 4000);
    markSeamUndone("n2", "n10");
    expect(markSourceChanged("n3", "s1")).toBe(0);
    expect(markSourceChanged("n1", "s1")).toBe(1);
    expect(seamLog.value.map((s) => !!s.changed)).toEqual([true, false, false]);
    expect(markSourceChanged("n1", "s1")).toBe(0); // once
    const shown = [{ id: "n1", appId: N }, { id: "n2", appId: N }];
    const { rows } = ledgerRows(seamLog.value, { left: "n1", right: "n2" }, shown);
    expect(rows.find((r) => r.landing === "n9")).toMatchObject({ lift: "s1", changed: true });
    expect(changedCount(seamLog.value, { left: "n1", right: "n2" }, shown)).toBe(1);
    expect(JSON.stringify(seamLog.value)).not.toMatch(/words/);
  });

  it("is not kept with the lab off", () => {
    recordSeam({ from: left, to: right, kind: "paste", content: "text", source: "s1", landing: "n9" }, 1000);
    labSeams.value = false;
    expect(sourceChanged("n1", "s1", "Notes")).toBe(false);
  });

  it("asks the source pane for the passage on the press, hands it only to the pane it went into, and keeps no words", async () => {
    recordSeam({ from: left, to: right, kind: "paste", content: "text", source: "s1", landing: "n9" }, 1000);
    expect(sourceChanged("n1", "s1", "Notes")).toBe(true);
    const call = vi.fn(async (_item: string, _app: string, name: string) => (name === "seam.source" ? { output: { ok: true, text: "the passage as it reads now" } } : { output: { ok: true } }));
    expect(await takeChange(row, names, { call })).toEqual({ ok: true });
    expect(call.mock.calls).toEqual([
      ["n1", N, "seam.source", { source: "s1" }],
      ["n2", N, "seam.update", { landing: "n9", text: "the passage as it reads now" }],
    ]);
    expect(seamLog.value[0]?.changed).toBeUndefined();
    expect(JSON.stringify(seamLog.value)).not.toContain("passage");
    expect(markChangeTaken("n2", "n9")).toBe(false);
  });

  it("says why not, and leaves the mark, when either app cannot", async () => {
    recordSeam({ from: left, to: right, kind: "paste", content: "text", source: "s1", landing: "n9" }, 1000);
    markSourceChanged("n1", "s1");
    const sourceSays = vi.fn(async () => ({ output: { ok: false, reason: "That passage is no longer in the note." } }));
    expect(await takeChange(row, names, { call: sourceSays })).toEqual({ ok: false, note: "That passage is no longer in the note." });
    expect(sourceSays).toHaveBeenCalledTimes(1); // nothing sent on to the other pane
    const targetSays = vi.fn(async (_i: string, _a: string, name: string) => (name === "seam.source" ? { output: { ok: true, text: "x" } } : { output: { ok: false, reason: "It was changed since, so Notes left it as it is." } }));
    expect(await takeChange(row, names, { call: targetSays })).toEqual({ ok: false, note: "It was changed since, so Notes left it as it is." });
    const tooLong = vi.fn(async () => ({ output: { ok: true, text: "x".repeat(20_001) } }));
    expect(await takeChange(row, names, { call: tooLong })).toEqual({ ok: false, note: "That passage is too long to carry." });
    const gone = { call: async () => ({ error: { code: "gone", message: "" } }) };
    expect(await takeChange(row, names, gone)).toEqual({ ok: false, note: "Notes is no longer open in that pane." });
    const unknown = { call: async () => ({ error: { code: "not_found", message: "" } }) };
    expect(await takeChange(row, names, unknown)).toEqual({ ok: false, note: "Notes in that pane can't give the change." });
    expect(seamLog.value[0]?.changed).toBe(true);
  });

  it("sends nothing with the lab off, and only one take at a time for a crossing", async () => {
    let release: (v: { output: unknown }) => void = () => {};
    const call = vi.fn(() => new Promise<{ output: unknown }>((r) => { release = r; }));
    const first = takeChange(row, names, { call });
    expect(await takeChange(row, names, { call })).toEqual({ ok: false, note: "Still waiting for Notes." });
    release({ output: { ok: false } });
    await first;
    expect(call).toHaveBeenCalledTimes(1);
    labSeams.value = false;
    expect(await takeChange(row, names, { call })).toEqual({ ok: false, note: "“Remember what moved between panes” is off." });
    expect(call).toHaveBeenCalledTimes(1);
  });
});
