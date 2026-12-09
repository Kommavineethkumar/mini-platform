// @vitest-environment happy-dom
// Living seams, crossings apps report (`seam.crossed`): the message is checked, the pane it came from is the one whose
// frame lifted it (`seam.lifted`: a copy, or a drag under way), nothing is recorded with the lab off or when the source is
// unknown (a copy in another program, a native page or the shell itself), and reports are rate-limited.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAppMessage } from "./bridgeMsg";
import { COPY_LIFE_MS, createCrossingGate, CROSSING_INTERVAL_MS, crossingSource, DRAG_END_GRACE_MS, DRAG_LIFE_MS, forgetCopy, liftAfter, liftsNow, NO_LIFTS, recordAppCrossing, recordAppLift, type Lifts } from "./seamsCrossed";
import { clearSeams, seamLog } from "./seamsSession";
import { labSeams, resetLabsForTest } from "./labs";
import { layout } from "./store";
import { bindShellHooks } from "./menusCore";

const B = "dev.mini.browser", N = "dev.mini.notes", E = "dev.mini.editor";
const browser = { app: B, item: "b1" }, notes = { app: N, item: "n1" }, editor = { app: E, item: "e1" };

describe("seam.crossed from an app frame", () => {
  const win = {};
  const ok = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win, "http://127.0.0.1:7410");
  it("is taken with a known kind, paste by default, and nothing else is kept", () => {
    expect(ok({ mini: 1, type: "seam.crossed", kind: "link" })).toEqual({ type: "seam.crossed", kind: "link", via: "paste" });
    expect(ok({ mini: 1, type: "seam.crossed", kind: "file", via: "drop", name: "taxes.pdf", text: "x" })).toEqual({ type: "seam.crossed", kind: "file", via: "drop" });
  });
  it("seam.lifted is taken with copy or drag, and nothing else is kept", () => {
    expect(ok({ mini: 1, type: "seam.lifted", via: "copy", text: "x" })).toEqual({ type: "seam.lifted", via: "copy", ended: false });
    expect(ok({ mini: 1, type: "seam.lifted", via: "drag", ended: true })).toEqual({ type: "seam.lifted", via: "drag", ended: true });
    expect(ok({ mini: 1, type: "seam.lifted", via: "paste" })).toBeNull();
  });
  it("seam.lifted keeps a place of ids only, on a copy or a drag that starts, and drops any other (round fifteen)", () => {
    expect(ok({ mini: 1, type: "seam.lifted", via: "copy", place: { noteId: "n_1" } })).toEqual({ type: "seam.lifted", via: "copy", ended: false, place: { noteId: "n_1" } });
    expect(ok({ mini: 1, type: "seam.lifted", via: "drag", place: { tab: 3, pinned: true } })).toEqual({ type: "seam.lifted", via: "drag", ended: false, place: { tab: 3, pinned: true } });
    expect(ok({ mini: 1, type: "seam.lifted", via: "drag", ended: true, place: { noteId: "n_1" } })).toEqual({ type: "seam.lifted", via: "drag", ended: true });
    for (const place of [{ q: "two words" }, { url: "https://fixture.invalid" }, { path: "a/b" }, { to: "me@fixture.invalid" }, { "bad key": "x" }, { a: 1, b: 2, c: 3, d: 4, e: 5 }, { n: { deep: 1 } }, ["n_1"], {}, { long: "x".repeat(65) }]) {
      expect(ok({ mini: 1, type: "seam.lifted", via: "copy", place })).toEqual({ type: "seam.lifted", via: "copy", ended: false });
    }
  });
  it("is dropped with an unknown kind or way", () => {
    expect(ok({ mini: 1, type: "seam.crossed" })).toBeNull();
    expect(ok({ mini: 1, type: "seam.crossed", kind: "html" })).toBeNull();
    expect(ok({ mini: 1, type: "seam.crossed", kind: "text", via: "typed" })).toBeNull();
  });
});

const copy = { via: "copy" as const, ended: false };
const drag = { via: "drag" as const, ended: false };
const dragEnd = { via: "drag" as const, ended: true };

describe("liftAfter and crossingSource", () => {
  it("a paste comes from the pane that made the last copy, not the one it landed in", () => {
    let l: Lifts = liftAfter(NO_LIFTS, editor, copy, 1000);
    l = liftAfter(l, browser, copy, 9000);
    expect(crossingSource(l, notes, "paste", 10_000)).toEqual(browser);
    expect(crossingSource(l, browser, "paste", 10_000)).toBeNull(); // pasted back where it was copied: inside one app
    expect(crossingSource(l, notes, "drop", 10_000)).toBeNull(); // a copy is not a drag
  });
  it("an old copy, an unknown pane or no copy at all is unknown", () => {
    const l = liftAfter(NO_LIFTS, browser, copy, 1000);
    expect(crossingSource(l, notes, "paste", 1000 + COPY_LIFE_MS)).toEqual(browser);
    expect(crossingSource(l, notes, "paste", 1000 + COPY_LIFE_MS + 1)).toBeNull();
    expect(crossingSource(l, { app: N }, "paste", 1500)).toBeNull(); // the frame's pane must be known
    expect(crossingSource(NO_LIFTS, notes, "paste", 1500)).toBeNull();
  });
  it("a drop comes from the pane whose drag is under way, or just ended", () => {
    let l = liftAfter(NO_LIFTS, browser, drag, 1000);
    expect(crossingSource(l, notes, "drop", 2000)).toEqual(browser);
    expect(crossingSource(l, notes, "drop", 1000 + DRAG_LIFE_MS + 1)).toBeNull();
    l = liftAfter(l, browser, dragEnd, 3000);
    expect(l.drag?.endedAt).toBe(3000);
    expect(crossingSource(l, notes, "drop", 3000 + DRAG_END_GRACE_MS)).toEqual(browser);
    expect(crossingSource(l, notes, "drop", 3000 + DRAG_END_GRACE_MS + 1)).toBeNull(); // a file from another program, later
  });
  it("another pane's drag end leaves the drag as it was", () => {
    const l = liftAfter(NO_LIFTS, browser, drag, 1000);
    expect(liftAfter(l, editor, dragEnd, 2000)).toBe(l);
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
  beforeEach(() => {
    layout.value = { mode: 2, items: [{ id: "b1", appId: B, viewId: "main", slot: "pane" }, { id: "n1", appId: N, viewId: "main", slot: "pane" }] };
  });
  afterEach(() => {
    clearSeams(); resetLabsForTest(); layout.value = { mode: 1, items: [] }; vi.restoreAllMocks();
  });

  it("records a paste into Notes as coming from the Browser pane that copied it", () => {
    labSeams.value = true;
    expect(recordAppLift(browser, copy, {}, 100_000)).toBe(true);
    expect(recordAppCrossing(notes, { kind: "link", via: "paste" }, 103_000)).toBe(true);
    expect(seamLog.value).toEqual([{ from: browser, to: notes, kind: "paste", content: "link", at: 103_000 }]);
    // The same copy pasted again is another crossing (once the second is up).
    expect(recordAppCrossing(notes, { kind: "link", via: "paste" }, 105_000)).toBe(true);
  });

  it("keeps the place the source pane gave with its copy or drag on the crossing, and only that (round fifteen)", () => {
    labSeams.value = true;
    recordAppLift(notes, { ...copy, place: { noteId: "n_7" } }, {}, 300_000);
    expect(recordAppCrossing(browser, { kind: "text", via: "paste" }, 301_000)).toBe(true);
    expect(seamLog.value.at(-1)).toEqual({ from: notes, to: browser, kind: "paste", content: "text", at: 301_000, place: { noteId: "n_7" } });
    recordAppLift(notes, copy, {}, 310_000); // a later copy with no place: the old one is gone
    expect(recordAppCrossing(browser, { kind: "text", via: "paste" }, 312_000)).toBe(true);
    expect(seamLog.value.at(-1)).not.toHaveProperty("place");
  });

  it("records a drop from the pane whose drag it was, once", () => {
    labSeams.value = true;
    recordAppLift(browser, drag, {}, 200_000);
    expect(recordAppCrossing(notes, { kind: "link", via: "drop" }, 201_000)).toBe(true);
    expect(seamLog.value.at(-1)).toMatchObject({ from: browser, to: notes, kind: "drop", content: "link" });
    expect(recordAppCrossing(notes, { kind: "link", via: "drop" }, 203_000)).toBe(false); // that drag was used up
  });

  it("records nothing with the lab off, and keeps no lifts then", () => {
    expect(recordAppLift(browser, copy, {}, 200_000)).toBe(false);
    expect(liftsNow()).toEqual(NO_LIFTS);
    expect(recordAppCrossing(notes, { kind: "text", via: "paste" }, 202_000)).toBe(false);
    expect(seamLog.value).toEqual([]);
  });

  it("records nothing for a paste from outside Mini: no copy in a pane, or the last one forgotten", () => {
    labSeams.value = true;
    expect(recordAppCrossing(notes, { kind: "text", via: "paste" }, 300_000)).toBe(false);
    recordAppLift(browser, copy, {}, 300_500);
    forgetCopy(); // Mini lost the focus, or the shell wrote the clipboard itself
    expect(recordAppCrossing(notes, { kind: "text", via: "paste" }, 301_000)).toBe(false);
    expect(seamLog.value).toEqual([]);
  });

  it("a hidden frame's copy makes the last copy unknown and is not a source", () => {
    labSeams.value = true;
    recordAppLift(browser, copy, {}, 350_000);
    expect(recordAppLift(editor, copy, { hidden: true }, 350_100)).toBe(false);
    expect(liftsNow().copy).toBeNull();
  });

  it("the desktop's report of a click in a native page forgets the last copy", () => {
    labSeams.value = true;
    const hooks = bindShellHooks({}, () => {});
    recordAppLift(browser, copy, {}, 360_000);
    hooks.nativeClick?.();
    expect(liftsNow().copy).toBeNull();
    recordAppLift(browser, copy, {}, 360_500);
    hooks.windowBlur?.();
    expect(liftsNow().copy).toBeNull();
  });

  it("a copy in the shell itself forgets the last copy", () => {
    labSeams.value = true;
    recordAppLift(browser, copy, {}, 370_000);
    window.dispatchEvent(new Event("copy"));
    expect(liftsNow().copy).toBeNull();
  });

  it("looks at one report a second per pane", () => {
    labSeams.value = true;
    recordAppLift(browser, copy, {}, 400_000);
    expect(recordAppCrossing(notes, { kind: "text", via: "paste" }, 401_000)).toBe(true);
    expect(recordAppCrossing(notes, { kind: "text", via: "paste" }, 401_500)).toBe(false);
    expect(recordAppCrossing(notes, { kind: "image", via: "paste" }, 402_000)).toBe(true);
    expect(seamLog.value.map((s) => s.content)).toEqual(["text", "image"]);
  });

  it("forgets the lifts when the lab goes off", () => {
    labSeams.value = true;
    recordAppLift(browser, copy, {}, 500_000);
    expect(liftsNow().copy).not.toBeNull();
    labSeams.value = false;
    expect(liftsNow()).toEqual(NO_LIFTS);
  });
});
