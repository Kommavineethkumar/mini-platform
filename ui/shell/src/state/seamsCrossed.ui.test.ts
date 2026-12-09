// @vitest-environment happy-dom
// Living seams, crossings apps report (`seam.crossed`): the message is checked, the pane it came from is taken from the
// focus history, nothing is recorded with the lab off or when the source is unknown, and reports are rate-limited.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAppMessage } from "./bridgeMsg";
import { addStep, createCrossingGate, CROSSING_INTERVAL_MS, CROSSING_WINDOW_MS, crossingSource, focusTrailNow, FOCUS_TRAIL_CAP, recordAppCrossing, type FocusStep } from "./seamsCrossed";
import { clearSeams, seamLog } from "./seamsSession";
import { labSeams, resetLabsForTest } from "./labs";
import { focusedId, layout } from "./store";

const B = "dev.mini.browser", N = "dev.mini.notes", E = "dev.mini.editor";
const browser = { app: B, item: "b1" }, notes = { app: N, item: "n1" }, editor = { app: E, item: "e1" };

describe("seam.crossed from an app frame", () => {
  const win = {};
  const ok = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win, "http://127.0.0.1:7410");
  it("is taken with a known kind, paste by default, and nothing else is kept", () => {
    expect(ok({ mini: 1, type: "seam.crossed", kind: "link" })).toEqual({ type: "seam.crossed", kind: "link", via: "paste" });
    expect(ok({ mini: 1, type: "seam.crossed", kind: "file", via: "drop", name: "taxes.pdf", text: "x" })).toEqual({ type: "seam.crossed", kind: "file", via: "drop" });
  });
  it("is dropped with an unknown kind or way", () => {
    expect(ok({ mini: 1, type: "seam.crossed" })).toBeNull();
    expect(ok({ mini: 1, type: "seam.crossed", kind: "html" })).toBeNull();
    expect(ok({ mini: 1, type: "seam.crossed", kind: "text", via: "typed" })).toBeNull();
  });
});

describe("crossingSource", () => {
  const step = (end: FocusStep["end"], until: number): FocusStep => ({ end, until });
  it("a paste comes from the pane the person left most lately, other than the one it landed in", () => {
    const trail = [step(editor, 1000), step(browser, 9000), step(notes, 9500)];
    expect(crossingSource(trail, notes, notes, "paste", 10_000)).toEqual(browser);
  });
  it("too long ago, or no other pane, is unknown", () => {
    expect(crossingSource([step(browser, 1000)], notes, notes, "paste", 1000 + CROSSING_WINDOW_MS + 1)).toBeNull();
    expect(crossingSource([step(browser, 1000)], notes, notes, "paste", 1000 + CROSSING_WINDOW_MS)).toEqual(browser);
    expect(crossingSource([step(notes, 1000)], notes, notes, "paste", 1500)).toBeNull();
    expect(crossingSource([], notes, notes, "paste", 1500)).toBeNull();
    expect(crossingSource([step(browser, 1000)], notes, { app: N }, "paste", 1500)).toBeNull(); // the frame's pane must be known
  });
  it("a drop may come from the pane the person is in now", () => {
    expect(crossingSource([], browser, notes, "drop", 1500)).toEqual(browser);
    expect(crossingSource([], browser, notes, "paste", 1500)).toBeNull(); // a paste lands where the person is
  });
  it("the history keeps the latest few", () => {
    let t: FocusStep[] = [];
    for (let i = 0; i < FOCUS_TRAIL_CAP + 2; i++) t = addStep(t, step(browser, i));
    expect(t).toHaveLength(FOCUS_TRAIL_CAP);
    expect(t[0]!.until).toBe(2);
  });
});

describe("createCrossingGate", () => {
  it("looks at one report a second per pane", () => {
    const gate = createCrossingGate();
    expect(gate("n1", 0)).toBe(true);
    expect(gate("n1", CROSSING_INTERVAL_MS - 1)).toBe(false);
    expect(gate("b1", 10)).toBe(true);
    expect(gate("n1", CROSSING_INTERVAL_MS)).toBe(true);
  });
});

describe("recordAppCrossing", () => {
  let now = 50_000;
  beforeEach(() => {
    vi.spyOn(Date, "now").mockImplementation(() => now);
    layout.value = { mode: 2, items: [{ id: "b1", appId: B, viewId: "main", slot: "pane" }, { id: "n1", appId: N, viewId: "main", slot: "pane" }] };
  });
  afterEach(() => {
    clearSeams(); resetLabsForTest(); focusedId.value = null; layout.value = { mode: 1, items: [] }; vi.restoreAllMocks();
  });
  const moveFocus = (id: string, at: number) => { now = at; focusedId.value = id; };

  it("records a paste into Notes as coming from the Browser pane the person just left", () => {
    labSeams.value = true;
    moveFocus("b1", 100_000);
    moveFocus("n1", 101_000);
    expect(focusTrailNow().at(-1)).toEqual({ end: browser, until: 101_000 });
    expect(recordAppCrossing(notes, { kind: "link", via: "paste" }, 103_000)).toBe(true);
    expect(seamLog.value).toEqual([{ from: browser, to: notes, kind: "paste", content: "link", at: 103_000 }]);
  });

  it("records nothing with the lab off, and keeps no focus history then", () => {
    moveFocus("b1", 200_000);
    moveFocus("n1", 201_000);
    expect(focusTrailNow()).toEqual([]);
    expect(recordAppCrossing(notes, { kind: "text", via: "paste" }, 202_000)).toBe(false);
    expect(seamLog.value).toEqual([]);
  });

  it("records nothing when the source is unknown or too long ago", () => {
    labSeams.value = true;
    moveFocus("b1", 300_000);
    moveFocus("n1", 301_000);
    expect(recordAppCrossing(notes, { kind: "text", via: "paste" }, 301_000 + CROSSING_WINDOW_MS + 1)).toBe(false);
    expect(seamLog.value).toEqual([]);
  });

  it("looks at one report a second per pane", () => {
    labSeams.value = true;
    moveFocus("b1", 400_000);
    moveFocus("n1", 400_500);
    expect(recordAppCrossing(notes, { kind: "text", via: "paste" }, 401_000)).toBe(true);
    expect(recordAppCrossing(notes, { kind: "text", via: "paste" }, 401_500)).toBe(false);
    expect(recordAppCrossing(notes, { kind: "image", via: "paste" }, 402_000)).toBe(true);
    expect(seamLog.value.map((s) => s.content)).toEqual(["text", "image"]);
  });

  it("forgets the focus history when the lab goes off", () => {
    labSeams.value = true;
    moveFocus("b1", 500_000);
    moveFocus("n1", 500_500);
    expect(focusTrailNow()).not.toEqual([]);
    labSeams.value = false;
    expect(focusTrailNow()).toEqual([]);
  });
});
