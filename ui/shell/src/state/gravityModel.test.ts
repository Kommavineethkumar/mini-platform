// Gravity (lab, design hub row 12): the pure tab weights in sidebarModel.ts. Recorder and UI: gravity.ui.test.ts.
import { describe, expect, it } from "vitest";
import {
  GRAVITY, GRAVITY_IDLE, addWeight, decayed, forgetWeights, gravityEligible, gravityStep, keyOf, parseWeights, pruneWeights,
  serializeWeights, weighLens, weightLevel, type GravityTrack, type SbEntry, type Weights,
} from "./sidebarModel";

const DAY = 24 * 3_600_000;
const MIN = 60_000;
const T0 = new Date(2026, 11, 9, 10, 0).getTime();
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => ({ appId: "browser", id, kind: "tab", title: id, ...extra });
const k = (id: string) => keyOf({ appId: "browser", id });

/** Focus `id` for `ms`, stepping every 15 s like the recorder, then move the focus away. */
function visit(weights: Weights, id: string, start: number, ms: number): Weights {
  let w = weights;
  let t: GravityTrack = GRAVITY_IDLE;
  for (let at = start; at < start + ms; at += 15_000) ({ weights: w, track: t } = gravityStep(w, t, k(id), at));
  return gravityStep(w, t, null, start + ms).weights;
}

describe("gravity weights", () => {
  it("halves every two days", () => {
    const w = { w: 4, at: T0 };
    expect(GRAVITY.halfLifeMs).toBe(2 * DAY);
    expect(decayed(w, T0)).toBe(4);
    expect(decayed(w, T0 + 2 * DAY)).toBeCloseTo(2);
    expect(decayed(w, T0 + 4 * DAY)).toBeCloseTo(1);
    expect(decayed(undefined, T0)).toBe(0);
    // A clock that went backwards never adds weight.
    expect(decayed(w, T0 - DAY)).toBe(4);
  });

  it("adds to the faded weight", () => {
    const w = addWeight({ [k("a")]: { w: 2, at: T0 } }, k("a"), 1, T0 + 2 * DAY);
    expect(w[k("a")]?.w).toBeCloseTo(2);
    expect(w[k("a")]?.at).toBe(T0 + 2 * DAY);
    expect(addWeight(w, k("a"), 0, T0)).toBe(w);
  });

  it("counts a visit once the focus holds, not a flick", () => {
    expect(visit({}, "a", T0, 1_000)).toEqual({});
    const w = visit({}, "a", T0, 30_000);
    // One visit plus 30 s of dwell (1 per 5 minutes).
    expect(w[k("a")]?.w).toBeCloseTo(GRAVITY.visit + 30_000 / GRAVITY.dwellUnitMs);
  });

  it("caps dwell per visit", () => {
    const long = visit({}, "a", T0, 3 * 3_600_000)[k("a")]?.w ?? 0;
    const capped = GRAVITY.visit + GRAVITY.dwellCapMs / GRAVITY.dwellUnitMs;
    // Decay over the 3 hours is tiny, so the weight is the cap.
    expect(long).toBeLessThanOrEqual(capped);
    expect(long).toBeGreaterThan(capped * 0.95);
    // A single late step (the machine slept) is capped the same way.
    let r = gravityStep({}, GRAVITY_IDLE, k("b"), T0);
    r = gravityStep(r.weights, r.track, k("b"), T0 + 8 * 3_600_000);
    expect(r.weights[k("b")]?.w).toBeCloseTo(capped);
  });

  it("credits the old tab when the focus moves and starts timing the new one", () => {
    let r = gravityStep({}, GRAVITY_IDLE, k("a"), T0);
    r = gravityStep(r.weights, r.track, k("b"), T0 + 5 * MIN);
    expect(r.weights[k("a")]?.w).toBeCloseTo(2);
    expect(r.weights[k("b")]).toBeUndefined();
    expect(r.track).toMatchObject({ key: k("b"), since: T0 + 5 * MIN, counted: false });
  });

  it("only tabs that are not pinned, private or redacted carry weight", () => {
    expect(gravityEligible(tab("a"))).toBe(true);
    expect(gravityEligible(tab("a", { pinned: true }))).toBe(false);
    expect(gravityEligible(tab("a", { private: true }))).toBe(false);
    expect(gravityEligible(tab("a", { redacted: true }))).toBe(false);
    expect(gravityEligible({ ...tab("a"), kind: "chat" })).toBe(false);
    // The app's declaration counts unless the row says otherwise.
    expect(gravityEligible(tab("a"), true)).toBe(false);
    expect(gravityEligible(tab("a", { private: false }), true)).toBe(true);
  });

  it("forgets private rows, faded weights, and all but the heaviest", () => {
    const w: Weights = { [k("a")]: { w: 1, at: T0 }, [k("b")]: { w: 3, at: T0 }, [k("c")]: { w: 0.02, at: T0 - 4 * DAY } };
    expect(forgetWeights(w, [k("a")])).toEqual({ [k("b")]: w[k("b")], [k("c")]: w[k("c")] });
    expect(forgetWeights(w, [k("x")])).toBe(w);
    expect(Object.keys(pruneWeights(w, T0))).toEqual([k("b"), k("a")]);
    expect(Object.keys(pruneWeights(w, T0, 1))).toEqual([k("b")]);
    const many: Record<string, { w: number; at: number }> = {};
    for (let i = 0; i < 300; i++) many[k(`t${i}`)] = { w: 1 + i, at: T0 };
    expect(Object.keys(pruneWeights(many, T0))).toHaveLength(GRAVITY.maxKeys);
  });

  it("stores compactly and reads only what is well formed", () => {
    const w: Weights = { [k("a")]: { w: 1.23456, at: T0 } };
    const raw = JSON.parse(JSON.stringify(serializeWeights(w)));
    expect(raw).toEqual({ v: 1, w: { [k("a")]: [1.235, T0] } });
    expect(parseWeights(raw)).toEqual({ [k("a")]: { w: 1.235, at: T0 } });
    expect(parseWeights(null)).toEqual({});
    expect(parseWeights({ v: 2, w: {} })).toEqual({});
    expect(parseWeights({ v: 1, w: { a: [1], b: ["1", 2], c: [-1, 2], d: [2, T0] } })).toEqual({ d: { w: 2, at: T0 } });
  });

  it("names the cue by weight", () => {
    expect([0, 0.4, 0.5, 1.9, 2, 4.9, 5, 50].map(weightLevel)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
  });
});

describe("Tabs lens by weight", () => {
  const row = (id: string, at: number) => ({ entry: tab(id, { lastActiveAt: at }), color: null, stack: null });
  const now = new Date(2026, 11, 9, 15, 0).getTime();
  const weights: Record<string, number> = { b: 3, c: 1, old: 2 };
  const weightOf = (e: SbEntry) => weights[e.id] ?? 0;

  it("puts the heaviest first; equal weights keep the lens's order", () => {
    const m = { rows: [row("a", now - MIN), row("b", now - 2 * MIN), row("c", now - 3 * MIN), row("d", now - 4 * MIN)], earlier: null };
    expect(weighLens(m, weightOf, now).rows.map((r) => r.entry.id)).toEqual(["b", "c", "a", "d"]);
  });

  it("keeps a heavy row out of Earlier today; light ones still fold", () => {
    const morning = new Date(2026, 11, 9, 9, 0).getTime();
    const yesterday = new Date(2026, 11, 8, 9, 0).getTime();
    const m = { rows: [row("a", now - MIN)], earlier: { label: "Earlier", rows: [row("old", yesterday), row("light", morning)] } };
    const out = weighLens(m, weightOf, now);
    expect(out.rows.map((r) => r.entry.id)).toEqual(["old", "a"]);
    // The label follows what is left in the fold.
    expect(out.earlier).toEqual({ label: "Earlier today", rows: [m.earlier.rows[1]] });
    expect(weighLens({ rows: [], earlier: { label: "Earlier", rows: [row("old", yesterday)] } }, weightOf, now).earlier).toBeNull();
  });
});
