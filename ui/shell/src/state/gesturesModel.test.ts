import { describe, expect, it } from "vitest";
import { EMPTY_GESTURES, SWIPE_IDLE_MS, gesturesChanged, parseGestures, pressOf, setPress, setSwipe, stepCommand, stepPane, swipeOf, swipeStart, swipeTouch, swipeWheel, type SwipeState, type WheelLike } from "./gesturesModel";

const w = (deltaX: number, deltaY = 0, o: Partial<WheelLike> = {}): WheelLike => ({ deltaX, deltaY, deltaMode: 0, ctrlKey: false, ...o });
/** Feed wheel events 10 ms apart and collect the steps. */
function run(events: WheelLike[], o: { scrolls?: boolean; gap?: number; target?: unknown } = {}) {
  let s: SwipeState = swipeStart(), now = 1000;
  const steps: number[] = [], takes: boolean[] = [];
  for (const e of events) {
    const r = swipeWheel(s, e, { now, target: o.target ?? "row", width: 300, scrolls: () => !!o.scrolls });
    s = r.state; takes.push(r.take); if (r.step) steps.push(r.step);
    now += o.gap ?? 10;
  }
  return { s, steps, takes, now };
}

describe("what each gesture is set to", () => {
  it("starts with only the sidebar swipe, on workspaces", () => {
    expect(swipeOf(EMPTY_GESTURES, "sidebar.swipe")).toBe("workspace");
    expect(swipeOf(EMPTY_GESTURES, "topbar.swipe")).toBeNull();
    for (const id of ["shell.pinch", "pane.double", "pane.middle"] as const) expect(pressOf(EMPTY_GESTURES, id)).toBeNull();
  });

  it("stores only what differs from the default, and nothing as nothing", () => {
    const off = setSwipe(EMPTY_GESTURES, "sidebar.swipe", null);
    expect(off.swipes).toEqual({ "sidebar.swipe": null });
    expect(swipeOf(off, "sidebar.swipe")).toBeNull();
    expect(setSwipe(off, "sidebar.swipe", "workspace")).toEqual(EMPTY_GESTURES);
    const p = setPress(off, "pane.double", "focusMode");
    expect(gesturesChanged(p)).toBe(2);
    expect(setPress(p, "pane.double", null).presses).toEqual({});
  });

  it("reads a saved value defensively", () => {
    expect(parseGestures(null)).toEqual(EMPTY_GESTURES);
    expect(parseGestures({ swipes: { "sidebar.swipe": "teleport", "topbar.swipe": "room", other: "room" }, presses: { "pane.double": "a b", "pane.middle": "closeView", "shell.pinch": 3 } }))
      .toEqual({ swipes: { "topbar.swipe": "room" }, presses: { "pane.middle": "closeView" } });
    const p = setPress(setSwipe(EMPTY_GESTURES, "sidebar.swipe", null), "shell.pinch", "open:dev.mini.agent");
    expect(parseGestures(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });

  it("runs commands that exist for keys already", () => {
    expect([stepCommand("workspace", 1), stepCommand("workspace", -1)]).toEqual(["workspaceNext", "workspacePrev"]);
    expect([stepCommand("room", 1), stepCommand("room", -1)]).toEqual(["rooms.next", "rooms.previous"]);
    expect([stepCommand("pane", 1), stepCommand("pane", -1)]).toEqual(["pane.focusNext", "pane.focusPrevious"]);
  });

  it("goes round the panes, and nowhere with one", () => {
    expect(stepPane(["a", "b", "c"], "c", 1)).toBe("a");
    expect(stepPane(["a", "b", "c"], "a", -1)).toBe("c");
    expect(stepPane(["a", "b"], null, 1)).toBe("a");
    expect(stepPane(["a", "b"], "dock", -1)).toBe("b");
    expect(stepPane(["a"], "a", 1)).toBeNull();
  });
});

describe("a sideways swipe on a trackpad", () => {
  it("is one step however long its inertia runs", () => {
    const r = run([w(20), w(20), w(20), ...Array.from({ length: 40 }, () => w(30))]);
    expect(r.steps).toEqual([1]);
    expect(r.takes.every(Boolean)).toBe(true);
  });
  it("steps again after a pause, and back the other way", () => {
    const first = run([w(60)]);
    const again = swipeWheel(first.s, w(-60), { now: first.now + SWIPE_IDLE_MS + 1, target: "row", width: 300, scrolls: () => false });
    expect(again.step).toBe(-1);
  });
  it("is not made of slow drifts: a pause starts over", () => {
    expect(run([w(30), w(30), w(30)], { gap: SWIPE_IDLE_MS + 50 }).steps).toEqual([]);
  });
  it("leaves an up or down scroll and a pinch alone", () => {
    expect(run([w(10, 40), w(60, 0, { ctrlKey: true })])).toMatchObject({ steps: [], takes: [false, false] });
  });
  it("leaves the swipe to something that scrolls sideways itself", () => {
    expect(run([w(60), w(60)], { scrolls: true })).toMatchObject({ steps: [], takes: [false, false] });
  });
  it("counts lines and pages in pixels", () => {
    expect(run([w(3, 0, { deltaMode: 1 })]).steps).toEqual([1]);
    expect(run([w(-1, 0, { deltaMode: 2 })]).steps).toEqual([-1]);
  });
});

describe("a sideways swipe with one finger", () => {
  it("goes on when the finger moves left and back when it moves right", () => {
    expect([swipeTouch(-60, 5), swipeTouch(60, -5)]).toEqual([1, -1]);
  });
  it("is nothing when short or steep", () => {
    expect([swipeTouch(-40, 0), swipeTouch(-60, 50)]).toEqual([0, 0]);
  });
});
