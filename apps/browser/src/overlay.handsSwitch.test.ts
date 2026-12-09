// Visible hands (Labs): turning the switch off while the Browser is open takes down what it showed or armed, and nothing
// stale comes back when it is turned on again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab } from "./core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const overlay = vi.fn(async (_id: string, _a: unknown) => ({}));
vi.mock("./state", () => ({ settings }));
vi.mock("./webview", () => ({ wv: { overlay } }));

const O = await import("./overlay");
const H = await import("./hands");

const set = (on: boolean) => { settings.value = { ...DEFAULT_SETTINGS, labsHands: on }; };
beforeEach(() => {
  H.handsTracks.value = {}; H.grabbedAt.value = {};
  O.setEngineHandsCheck(() => true);
  set(false);
  overlay.mockClear();
});
afterEach(() => { O.forgetOverlay("wv1"); O.setEngineHandsCheck(() => false); vi.useRealTimers(); });

describe("the switch flips while the Browser is open", () => {
  it("off: forgets cursors and the grab record, and takes the trail, press target and hint off the engine's page", async () => {
    set(true);
    await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
    await O.pointAt("wv1", { cursor: { x: 50, y: 60 } });
    await O.actionDone("wv1");
    H.markGrabbed("tab1");
    overlay.mockClear();
    set(false);
    expect(H.handsTracks.value).toEqual({});
    expect(H.grabbedAt.value).toEqual({});
    expect(overlay).toHaveBeenCalledWith("wv1", { trail: [], grab: false, hint: null });
  });

  it("off: does not touch the engine when nothing of the feature was showing", () => {
    set(true);
    set(false);
    expect(overlay).not.toHaveBeenCalled();
  });

  it("off: leaves pages the Browser paints itself alone, but forgets their cursor", async () => {
    set(true);
    O.setEngineHandsCheck(() => false);
    await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
    overlay.mockClear();
    set(false);
    expect(H.handsTracks.value).toEqual({});
    expect(overlay).not.toHaveBeenCalled();
  });

  it("on again: starts clean and records again", async () => {
    set(true);
    await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
    set(false);
    await O.pointAt("wv1", { cursor: { x: 20, y: 20 } });
    expect(H.handsTracks.value).toEqual({});
    set(true);
    expect(H.handsTracks.value).toEqual({});
    await O.pointAt("wv1", { cursor: { x: 30, y: 30 } });
    expect(H.handsTracks.value.wv1).toEqual({ cursor: { x: 30, y: 30 }, trail: [] });
  });

  it("off: a hint timer left over does not send the hint away later", async () => {
    vi.useFakeTimers();
    set(true);
    await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
    await O.actionDone("wv1");
    H.setGrabHandler(async () => true);
    await O.onEngineGrab("wv1", { id: "t" } as Tab);
    set(false);
    overlay.mockClear();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(overlay).not.toHaveBeenCalledWith("wv1", { hint: null });
  });
});
