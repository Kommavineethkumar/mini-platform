// overlay.ts with the Visible hands switch: the engine is sent exactly what it was sent before, on or off; with the switch on
// the Browser also remembers where the cursor pointed, and forgets it whenever the engine's layer goes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "./core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const overlay = vi.fn(async (_id: string, _a: unknown) => ({}));
vi.mock("./state", () => ({ settings }));
vi.mock("./webview", () => ({ wv: { overlay } }));

const O = await import("./overlay");
const H = await import("./hands");

const box = { x: 100, y: 200, w: 80, h: 40 };
beforeEach(() => { overlay.mockClear(); H.handsTracks.value = {}; settings.value = { ...DEFAULT_SETTINGS }; });
afterEach(() => { O.forgetOverlay("wv1"); vi.useRealTimers(); });

describe("with the switch off (the default)", () => {
  it("sends the engine the same overlay and records nothing", async () => {
    await O.pointAt("wv1", { ref: "e2", label: "Click: Checkout", cursor: { x: 140, y: 220 }, box });
    expect(overlay).toHaveBeenCalledWith("wv1", { frame: "agent", cursor: { x: 140, y: 220 }, highlight: "e2", label: "Click: Checkout" });
    expect(H.handsTracks.value).toEqual({});
  });
});

describe("with the switch on", () => {
  beforeEach(() => { settings.value = { ...DEFAULT_SETTINGS, labsHands: true }; });

  it("still sends the engine exactly the same overlay", async () => {
    await O.pointAt("wv1", { ref: "e2", label: "Click: Checkout", cursor: { x: 140, y: 220 }, box });
    expect(overlay).toHaveBeenCalledWith("wv1", { frame: "agent", cursor: { x: 140, y: 220 }, highlight: "e2", label: "Click: Checkout" });
  });

  it("keeps the cursor and the targets it left, with their boxes", async () => {
    await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
    await O.pointAt("wv1", { cursor: { x: 140, y: 220 }, box });
    expect(H.handsTracks.value.wv1).toEqual({ cursor: { x: 140, y: 220, box }, trail: [{ x: 10, y: 10 }] });
  });

  it("records nothing for a step with no point on the page", async () => {
    await O.pointAt("wv1", { label: "Reading" });
    expect(H.handsTracks.value).toEqual({});
  });

  it("forgets the cursor when the frame goes, the page navigates, the agent goes quiet or the page closes", async () => {
    await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
    await O.setFrame("wv1", null);
    expect(H.handsTracks.value.wv1).toBeUndefined();

    await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
    O.refreshFrame("wv1");
    expect(H.handsTracks.value.wv1).toBeUndefined();

    await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
    O.forgetOverlay("wv1");
    expect(H.handsTracks.value.wv1).toBeUndefined();

    vi.useFakeTimers();
    await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
    await vi.advanceTimersByTimeAsync(O.overlayTuning.idleClearMs + 1);
    expect(H.handsTracks.value.wv1).toBeUndefined();
  });

  it("keeps the cursor while the person holds the page, so the hint can sit by it", async () => {
    await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
    await O.setFrame("wv1", "person");
    expect(H.handsTracks.value.wv1?.cursor).toEqual({ x: 10, y: 10 });
  });
});
