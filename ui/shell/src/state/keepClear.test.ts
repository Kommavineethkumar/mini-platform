// The shell's toasts, requests for approval among them, never lie on what an app asked to keep clear (state/keepClear.ts).
import { afterEach, describe, expect, it } from "vitest";
import { CLEAR_GAP, type ClearRect, keepClearBoxes, keepClearFrames, keepClearRev, keepClearShown, parseKeepClear, setKeepClear, toastLift } from "./keepClear";
import { parseAppMessage } from "./bridgeMsg";

const stack = { x: 844, w: 420, bottom: 804, h: 118 };
/** Whether a toast of the stack, once lifted, covers any of `boxes`. */
const covers = (s: typeof stack, lift: number, boxes: readonly ClearRect[]) => boxes.some((b) =>
  b.x < s.x + s.w && b.x + b.w > s.x && b.y < s.bottom - lift && b.y + b.h > s.bottom - lift - s.h);

describe("where the toasts rest", () => {
  it("stay in their corner over anything else", () => {
    expect(toastLift(stack, [])).toBe(0);
    expect(toastLift(stack, [{ x: 280, y: 700, w: 500, h: 100 }])).toBe(0); // a box in the pane beside them
    expect(toastLift(stack, [{ x: 400, y: 300, w: 760, h: 120 }])).toBe(0); // the welcome page's box, well above
  });
  it("rest just above a message box, however tall its draft", () => {
    for (const h of [90, 160, 280, 420]) {
      const box = { x: 396, y: 802 - h, w: 760, h };
      const lift = toastLift(stack, [box]);
      expect(covers(stack, lift, [box])).toBe(false);
      expect(stack.bottom - lift).toBe(box.y - CLEAR_GAP);
    }
  });
  it("stay clear of every box in a split view, side by side or one over the other", () => {
    const beside = [{ x: 290, y: 712, w: 480, h: 90 }, { x: 790, y: 600, w: 480, h: 200 }];
    expect(covers(stack, toastLift(stack, beside), beside)).toBe(false);
    const over = [{ x: 290, y: 300, w: 970, h: 90 }, { x: 290, y: 480, w: 970, h: 320 }]; // no room for one between them
    const lift = toastLift(stack, over);
    expect(covers(stack, lift, over)).toBe(false);
    expect(stack.bottom - lift).toBe(300 - CLEAR_GAP);
  });
  it("in a window too short for one, go to the top and leave the end of the box, with Send", () => {
    const low = { ...stack, bottom: 284 };
    const lift = toastLift(low, [{ x: 396, y: 60, w: 760, h: 230 }]);
    expect(low.bottom - lift - low.h).toBe(CLEAR_GAP);
  });
});

describe("what an app may ask", () => {
  const frame = {} as HTMLElement;
  const held = (rects: ClearRect[], shown = () => true) => ({ rects, frame, shown, box: () => ({ left: 100, top: 50, width: 400, height: 300, scale: 1 }) });
  afterEach(() => { setKeepClear("a", null); setKeepClear("b", null); });

  it("a well-formed list of at most four boxes, or nothing changes", () => {
    const win = {}, box = { x: 1, y: 2, w: 3, h: 4 };
    const say = (rects: unknown) => parseAppMessage({ data: { mini: 1, type: "keepClear", rects }, source: win, origin: "null" }, win);
    expect(say([box])).toEqual({ type: "keepClear", rects: [box] });
    expect(say([])).toEqual({ type: "keepClear", rects: [] });
    for (const bad of [undefined, "no", [null], [{ ...box, w: 0 }], [{ ...box, x: Number.NaN }], [{ ...box, y: 1e9 }], [box, box, box, box, box]]) expect(say(bad)).toBeNull();
    expect(parseKeepClear([{ ...box, extra: 1 }])).toEqual([box]);
  });
  it("only inside its own frame, and only while that frame is on screen", () => {
    let on = true;
    setKeepClear("a", held([{ x: -50, y: 200, w: 9000, h: 9000 }], () => on));
    expect(keepClearBoxes().map(({ x, y, w, h }) => ({ x, y, w, h }))).toEqual([{ x: 100, y: 250, w: 400, h: 100 }]);
    const rev = keepClearRev.value;
    on = false; keepClearShown("a");
    expect(keepClearRev.value).toBeGreaterThan(rev);
    expect(keepClearBoxes()).toEqual([]);
    expect(keepClearFrames()).toEqual([]);
  });
  it("letting go, or closing, forgets it and touches no other app's", () => {
    setKeepClear("a", held([{ x: 0, y: 0, w: 10, h: 10 }])); setKeepClear("b", held([{ x: 0, y: 0, w: 20, h: 20 }]));
    setKeepClear("a", held([]));
    expect(keepClearBoxes()).toHaveLength(1);
    setKeepClear("b", null);
    expect(keepClearBoxes()).toEqual([]);
  });
});
