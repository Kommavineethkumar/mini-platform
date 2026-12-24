import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hiddenViewFor, isNoHandler, orderFrames, saysNoHandler, type FrameCandidate } from "./uiFrames";

const f = (viewId: string, slot: string, ready = true, id = `${viewId}@${slot}`): FrameCandidate & { id: string } => ({ id, viewId, slot, ready });
const ids = (l: { id: string }[]) => l.map((x) => x.id);

describe("ordering frames for a UI-handled action", () => {
  it("prefers a pane over the sidebar panel even when the sidebar frame was opened first", () => {
    const frames = [f("side", "sidebar-panel"), f("main", "pane")];
    expect(ids(orderFrames(frames, { mainView: "main" }))).toEqual(["main@pane", "side@sidebar-panel"]);
  });
  it("prefers the view that declares the handler", () => {
    const frames = [f("main", "pane"), f("panel", "pane"), f("panel", "sidebar-panel")];
    expect(ids(orderFrames(frames, { handlerView: "panel", mainView: "main" }))).toEqual(["panel@pane", "panel@sidebar-panel", "main@pane"]);
  });
  it("puts the main view before other views and keeps open order among equals", () => {
    const frames = [f("other", "pane", true, "a"), f("main", "pane", true, "b"), f("main", "dock", true, "c")];
    expect(ids(orderFrames(frames, { mainView: "main" }))).toEqual(["b", "c", "a"]);
    expect(ids(orderFrames([f("x", "pane", true, "1"), f("x", "pane", true, "2")]))).toEqual(["1", "2"]);
  });
  it("does not let readiness outrank placement, but breaks ties", () => {
    const frames = [f("main", "pane", false, "slow"), f("main", "pane", true, "fast"), f("side", "sidebar-panel", true, "side")];
    expect(ids(orderFrames(frames, { mainView: "main" }))).toEqual(["fast", "slow", "side"]);
  });
  it("puts a view that is out of sight after every one on screen, and the one used last before the others", () => {
    const frames = [{ ...f("main", "pane", true, "behind"), seen: false, used: 0 }, { ...f("other", "pane", true, "other"), seen: true, used: 3 }, { ...f("main", "pane", true, "old"), seen: true, used: 2 }, { ...f("main", "pane", true, "last"), seen: true, used: 1 }];
    expect(ids(orderFrames(frames, { mainView: "main" }))).toEqual(["last", "old", "other", "behind"]);
  });
  it("does not mutate its input", () => {
    const frames = [f("side", "sidebar-panel"), f("main", "pane")];
    orderFrames(frames, { mainView: "main" });
    expect(ids(frames)).toEqual(["side@sidebar-panel", "main@pane"]);
  });
});

describe("no-handler answers", () => {
  it("treats only not_found as 'try the next frame'", () => {
    expect(isNoHandler({ code: "not_found" })).toBe(true);
    expect(isNoHandler({ code: "worker_error" })).toBe(false);
    expect(isNoHandler({ code: "timeout" })).toBe(false);
    expect(isNoHandler(undefined)).toBe(false);
  });
  it("mounts the declared handler view hidden, else the first view", () => {
    expect(hiddenViewFor(["main", "panel"])).toBe("main");
    expect(hiddenViewFor(["main", "panel"], "panel")).toBe("panel");
    expect(hiddenViewFor(["main"], "gone")).toBe("main");
    expect(hiddenViewFor([])).toBeUndefined();
  });
  it("tells the SDK's own no handler from an app's not_found, in the words the SDK uses", () => {
    expect(readFileSync(new URL("../../../../sdk/js/src/mini.ts", import.meta.url), "utf8")).toContain('code: "not_found", message: `This view does not handle ');
    expect(saysNoHandler({ code: "not_found", message: 'This view does not handle "sidebar.close".' })).toBe(true);
    expect(saysNoHandler({ code: "not_found", message: "That tab is no longer open." })).toBe(false);
    expect(saysNoHandler({ code: "internal", message: 'This view does not handle "x".' })).toBe(false);
  });
});
