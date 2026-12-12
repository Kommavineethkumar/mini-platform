// @vitest-environment happy-dom
// Living seams, the drag glow (round twenty-eight; far seams, round sixty-six): which seams a drag from a pane could cross
// (`seamReach`), every divider a drop could be drawn on and which of them only a drop further away crosses, and the pane
// whose frame has a drag under way (`seamDragFrom`), set only with the lab on and put out by the drag's end, a drop, the lab
// going off or a drag that never says it ended.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seamReach, type ShownPane } from "./seamDivider";
import { DRAG_GLOW_MS, recordAppCrossing, recordAppLift, seamDragFrom } from "./seamsCrossed";
import { clearSeams } from "./seamsSession";
import { labSeams, resetLabsForTest } from "./labs";

const p = (id: string, appId = "dev.mini.notes"): ShownPane => ({ id, appId });
const a = p("a", "dev.mini.browser"), n = p("n"), e = p("e", "dev.mini.editor"), t = p("t", "dev.mini.terminal");

describe("seamReach", () => {
  it("lights the dividers beside the dragging pane", () => {
    expect(seamReach("a", [a, n], null, [])).toEqual({ dividers: [0], dock: false });
    expect(seamReach("n", [a, n, e], null, [])).toEqual({ dividers: [0, 1], dock: false });
    expect(seamReach("n", [a, n], null, [])).toEqual({ dividers: [0], dock: false });
  });
  it("lights the far divider a drop into the pane further away goes over, named as far (round sixty-six)", () => {
    expect(seamReach("a", [a, n, e], null, [])).toEqual({ dividers: [0, 1], dock: false, far: [1] });
    expect(seamReach("e", [a, n, e], null, [])).toEqual({ dividers: [0, 1], dock: false, far: [0] });
    expect(seamReach("n", [a, n, e], null, [])?.far).toBeUndefined(); // the middle pane is beside both
  });
  it("still leaves out a divider beside an empty slot when a drop would go further", () => {
    expect(seamReach("a", [a, n, null], null, [])).toEqual({ dividers: [0], dock: false });
    expect(seamReach("e", [null, n, e], null, [])).toEqual({ dividers: [1], dock: false });
  });
  it("counts a dock under the first column as that column, as the drawn seam does", () => {
    // From the dock: its top edge, and the dividers out of the first column, the second one far.
    expect(seamReach("t", [a, n, e], t, [a], t)).toEqual({ dividers: [0, 1], dock: true, far: [1] });
    // From the third column, a drop into the dock goes over both dividers, as a drop into the first column does.
    expect(seamReach("e", [a, n, e], t, [a], t)).toEqual({ dividers: [0, 1], dock: false, far: [0] });
    // With the first column empty, the dock under it still stands for that column (round sixty-eight): the divider's low end
    // lies between it and the second column, and a drop either way is drawn there.
    expect(seamReach("n", [null, n], t, [null], t)).toEqual({ dividers: [0], dock: false });
    expect(seamReach("t", [null, n], t, [null], t)).toEqual({ dividers: [0], dock: false });
    // A dock under every column borders them through its top edge only.
    expect(seamReach("t", [a, n, e], t, [a, n, e])).toEqual({ dividers: [], dock: true });
  });
  it("lights both dividers beside an empty slot when a pane lies beyond it (round sixty-eight)", () => {
    expect(seamReach("a", [a, null, e], null, [])).toEqual({ dividers: [0, 1], dock: false, far: [1] });
    expect(seamReach("e", [a, null, e], null, [])).toEqual({ dividers: [0, 1], dock: false, far: [0] });
    // The dock under the first column reaches over the empty middle too.
    expect(seamReach("t", [a, null, e], t, [a], t)).toEqual({ dividers: [0, 1], dock: true, far: [1] });
  });
  it("leaves out a divider with only an empty slot past it, and a pane alone has none", () => {
    expect(seamReach("a", [a, null], null, [])).toEqual({ dividers: [], dock: false });
    expect(seamReach("e", [null, null, e], null, [])).toEqual({ dividers: [], dock: false });
    expect(seamReach("a", [a], null, [])).toEqual({ dividers: [], dock: false });
  });
  it("lights the dock's top edge for the dock and for a pane right above it", () => {
    expect(seamReach("t", [a, n], t, [a, n])).toEqual({ dividers: [], dock: true });
    expect(seamReach("a", [a, n], t, [a])).toEqual({ dividers: [0], dock: true });
    expect(seamReach("n", [a, n], t, [a])).toEqual({ dividers: [0], dock: false }); // the dock is under the first column only
    expect(seamReach("t", [null, n], t, [null])).toEqual({ dividers: [], dock: false }); // nothing above the dock
  });
  it("is null with no drag or for a pane not on screen", () => {
    expect(seamReach(null, [a, n], null, [])).toBeNull();
    expect(seamReach("gone", [a, n], t, [a, n])).toBeNull();
  });
});

const B = "dev.mini.browser", N = "dev.mini.notes";
const browser = { app: B, item: "b1" }, notes = { app: N, item: "n1" };

describe("seamDragFrom", () => {
  beforeEach(() => { vi.useFakeTimers(); resetLabsForTest(); });
  afterEach(() => { labSeams.value = false; clearSeams(); resetLabsForTest(); vi.useRealTimers(); });

  it("names nothing with the lab off", () => {
    recordAppLift(browser, { via: "drag", ended: false });
    expect(seamDragFrom.value).toBeNull();
  });
  it("names the pane while its drag is under way and goes out when that drag ends", () => {
    labSeams.value = true;
    recordAppLift(browser, { via: "drag", ended: false });
    expect(seamDragFrom.value).toBe("b1");
    recordAppLift(notes, { via: "drag", ended: true }); // another pane's end is not this drag's
    expect(seamDragFrom.value).toBe("b1");
    recordAppLift(browser, { via: "drag", ended: true });
    expect(seamDragFrom.value).toBeNull();
  });
  it("a copy does not glow, and a hidden frame's drag does not either", () => {
    labSeams.value = true;
    recordAppLift(browser, { via: "copy", ended: false });
    expect(seamDragFrom.value).toBeNull();
    recordAppLift(browser, { via: "drag", ended: false }, { hidden: true });
    expect(seamDragFrom.value).toBeNull();
  });
  it("a drop puts it out, whether or not it crossed, and the crossing is still recorded", () => {
    labSeams.value = true;
    const now = Date.now();
    recordAppLift(browser, { via: "drag", ended: false }, {}, now);
    expect(recordAppCrossing(notes, { kind: "link", via: "drop" }, now + 100)).toBe(true);
    expect(seamDragFrom.value).toBeNull();
    recordAppLift(browser, { via: "drag", ended: false }, {}, now + 5000);
    expect(recordAppCrossing(browser, { kind: "link", via: "drop" }, now + 5100)).toBe(false); // back into its own pane
    expect(seamDragFrom.value).toBeNull();
  });
  it("turning the lab off puts it out", () => {
    labSeams.value = true;
    recordAppLift(browser, { via: "drag", ended: false });
    labSeams.value = false;
    expect(seamDragFrom.value).toBeNull();
  });
  it("a drag that never says it ended goes out after DRAG_GLOW_MS", () => {
    labSeams.value = true;
    recordAppLift(browser, { via: "drag", ended: false });
    vi.advanceTimersByTime(DRAG_GLOW_MS - 1);
    expect(seamDragFrom.value).toBe("b1");
    vi.advanceTimersByTime(1);
    expect(seamDragFrom.value).toBeNull();
  });
});
