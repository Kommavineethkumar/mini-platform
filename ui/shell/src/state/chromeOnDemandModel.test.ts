// Chrome on demand (labs.chromeond): the pace, the run of sustained work, and the per-pane setting as kept on this device.
import { describe, expect, it } from "vitest";
import {
  afterFor, BREAK_MS, choiceWords, emptyPrefs, isSettleAfter, parsePrefs, PREFS_MAX, runMs, SETTLE_CHOICES, settleLabel, settleProgress,
  shouldSettle, stepRun, withChoice, type BusyRun,
} from "./chromeOnDemandModel";

/** One tick a second for `secs` seconds from `t0`, in `pane`. */
const ticks = (secs: number, pane = "notes", kind: "type" | "read" = "type", t0 = 0, run: BusyRun | null = null) => {
  let r = run;
  for (let i = 0; i < secs; i++) r = stepRun(r, pane, kind, t0 + i * 1000);
  return r;
};

describe("the pace", () => {
  it("offers Never, 8 s, 20 s and 1 min, Never first", () => {
    expect(SETTLE_CHOICES).toEqual([0, 8, 20, 60]);
    expect(SETTLE_CHOICES.map(settleLabel)).toEqual(["Never", "After 8 s", "After 20 s", "After 1 min"]);
    expect(isSettleAfter(8)).toBe(true);
    expect(isSettleAfter(3)).toBe(false);
    expect(isSettleAfter("8")).toBe(false);
  });
  it("says what a choice does in a sentence that names the pane", () => {
    expect(choiceWords("Notes", 8)).toBe("Notes: the top bar hides after 8 s of typing or reading. The window's buttons stay.");
    expect(choiceWords("Notes", 0)).toBe("Notes: the top bar stays.");
  });
});

describe("a run of sustained work", () => {
  it("settles once the run is as long as the pace: eight seconds of typing at 8 s", () => {
    const seven = ticks(7);
    expect(runMs(seven)).toBe(7000);
    expect(shouldSettle(seven, 8)).toBe(false);
    const eight = ticks(8);
    expect(shouldSettle(eight, 8)).toBe(true);
    expect(shouldSettle(eight, 20)).toBe(false);
    expect(settleProgress(ticks(10), 20)).toBe(0.5);
  });
  it("never settles at Never, however long", () => {
    const long = ticks(600);
    expect(shouldSettle(long, 0)).toBe(false);
    expect(settleProgress(long, 0)).toBe(0);
  });
  it("starts again after a pause longer than the kind allows: typing pauses briefly, reading longer", () => {
    const typed = ticks(5);
    const afterShort = stepRun(typed, "notes", "type", 4000 + BREAK_MS.type);
    expect(afterShort.start).toBe(0);
    const afterLong = stepRun(typed, "notes", "type", 4000 + BREAK_MS.type + 1);
    expect(afterLong).toEqual({ pane: "notes", start: 4000 + BREAK_MS.type + 1, last: 4000 + BREAK_MS.type + 1 });
    // A reader scrolls every ten seconds and is still reading.
    let r: BusyRun | null = null;
    for (let t = 0; t <= 60_000; t += 10_000) r = stepRun(r, "browser", "read", t);
    expect(r?.start).toBe(0);
    expect(shouldSettle(r, 60)).toBe(true);
  });
  it("starts again in another pane: the rule follows focus", () => {
    const r = stepRun(ticks(6), "browser", "type", 6000);
    expect(r).toEqual({ pane: "browser", start: 6000, last: 6000 });
  });
  it("is not fooled by a clock that went backwards", () => {
    expect(stepRun(ticks(6), "notes", "type", 1000).start).toBe(1000);
  });
});

describe("the per-pane setting", () => {
  it("is Never for a pane nobody set", () => {
    expect(afterFor(emptyPrefs, "notes")).toBe(0);
    expect(afterFor(emptyPrefs, null)).toBe(0);
  });
  it("keeps a choice per pane, and Never takes the entry out", () => {
    let p = withChoice(emptyPrefs, "notes", 8, 1);
    p = withChoice(p, "browser", 60, 2);
    expect(afterFor(p, "notes")).toBe(8);
    expect(afterFor(p, "browser")).toBe(60);
    p = withChoice(p, "notes", 0, 3);
    expect(p.panes.notes).toBeUndefined();
    expect(Object.keys(p.panes)).toEqual(["browser"]);
  });
  it("reads back what it wrote, and leaves out anything that is not a choice", () => {
    const p = withChoice(withChoice(emptyPrefs, "notes", 20, 5), "term", 8, 6);
    expect(parsePrefs(JSON.stringify(p))).toEqual(p);
    expect(parsePrefs(null)).toEqual(emptyPrefs);
    expect(parsePrefs("not json")).toEqual(emptyPrefs);
    expect(parsePrefs(JSON.stringify({ panes: [] }))).toEqual(emptyPrefs);
    expect(parsePrefs(JSON.stringify({ panes: { a: { after: 3, at: 1 }, b: { after: "8" }, c: { after: 0 }, d: { after: 8, at: "x" } } }))).toEqual({ panes: { d: { after: 8, at: 0 } } });
  });
  it("remembers at most PREFS_MAX panes, forgetting the ones set longest ago", () => {
    let p = emptyPrefs;
    for (let i = 0; i < PREFS_MAX + 5; i++) p = withChoice(p, `pane${i}`, 8, i);
    expect(Object.keys(p.panes)).toHaveLength(PREFS_MAX);
    expect(p.panes.pane0).toBeUndefined();
    expect(p.panes.pane4).toBeUndefined();
    expect(p.panes.pane5?.after).toBe(8);
  });
});
