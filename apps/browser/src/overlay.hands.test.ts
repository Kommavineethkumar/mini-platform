// overlay.ts with the Visible hands switch: the engine is sent exactly what it was sent before, on or off; with the switch on
// the Browser also remembers where the cursor pointed, and forgets it whenever the engine's layer goes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab } from "./core/types";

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

// Native pages: the engine draws Visible hands in place (CONTRACT § 3.1.1 `trail`, `grab`, `hint`, `overlayGrab`).
describe("on a page the engine draws in place (a native page)", () => {
  const agentTab = (extra: Record<string, unknown> = {}) => ({ id: "ag", url: "https://a.example/", title: "A", group: null, pinned: false, private: false, agent: true, control: "agent", lastActive: 1, ...extra }) as unknown as Tab;
  const grab = vi.fn(async (_tab: unknown) => true);
  beforeEach(() => {
    O.setEngineHandsCheck((id) => id === "wv1");
    grab.mockClear(); grab.mockResolvedValue(true);
    H.setGrabHandler(grab as unknown as Parameters<typeof H.setGrabHandler>[0]);
    document.documentElement.removeAttribute("data-motion");
  });
  afterEach(() => { O.setEngineHandsCheck(() => false); document.documentElement.removeAttribute("data-motion"); });
  const lastArgs = () => overlay.mock.calls.at(-1)?.[1];

  it("sends nothing new with the switch off", async () => {
    await O.pointAt("wv1", { ref: "e2", label: "Click: Checkout", cursor: { x: 140, y: 220 }, box });
    expect(lastArgs()).toEqual({ frame: "agent", cursor: { x: 140, y: 220 }, highlight: "e2", label: "Click: Checkout" });
    await O.actionDone("wv1");
    expect(overlay).toHaveBeenCalledTimes(1);
    expect(await O.onEngineGrab("wv1", agentTab())).toBe(false);
    expect(grab).not.toHaveBeenCalled();
  });

  describe("with the switch on", () => {
    beforeEach(() => { settings.value = { ...DEFAULT_SETTINGS, labsHands: true }; });

    it("sends the trail with each step and keeps the press target down while the agent acts", async () => {
      await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
      expect(lastArgs()).toEqual({ frame: "agent", cursor: { x: 10, y: 10 }, trail: [], grab: false });
      await O.pointAt("wv1", { cursor: { x: 140, y: 220 }, box });
      expect(lastArgs()).toMatchObject({ cursor: { x: 140, y: 220 }, trail: [{ x: 10, y: 10 }], grab: false });
    });

    it("puts the press target up after an action, and down before the next one", async () => {
      await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
      await O.actionDone("wv1");
      expect(lastArgs()).toEqual({ grab: true });
      overlay.mockClear();
      await O.actionDone("wv1");
      expect(overlay).not.toHaveBeenCalled();
      await O.holdGrab("wv1");
      expect(lastArgs()).toEqual({ grab: false });
      overlay.mockClear();
      await O.holdGrab("wv1");
      expect(overlay).not.toHaveBeenCalled();
    });

    it("offers no press target with no cursor on the page, or while the person holds it", async () => {
      await O.actionDone("wv1");
      expect(overlay).not.toHaveBeenCalled();
      await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
      await O.setFrame("wv1", "person");
      expect(lastArgs()).toEqual({ frame: "person", trail: [], grab: false });
      overlay.mockClear();
      await O.actionDone("wv1");
      expect(overlay).not.toHaveBeenCalled();
    });

    it("draws no trail when motion is reduced", async () => {
      document.documentElement.setAttribute("data-motion", "reduced");
      await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
      await O.pointAt("wv1", { cursor: { x: 140, y: 220 } });
      expect(lastArgs()).toMatchObject({ trail: [] });
    });

    it("a press on the cursor grabs, and the hint sits by the cursor for a moment", async () => {
      vi.useFakeTimers();
      await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
      await O.actionDone("wv1");
      expect(await O.onEngineGrab("wv1", agentTab())).toBe(true);
      expect(grab).toHaveBeenCalledTimes(1);
      expect(lastArgs()).toEqual({ hint: "Paused. Resume or take over" });
      await vi.advanceTimersByTimeAsync(4_001);
      expect(lastArgs()).toEqual({ hint: null });
    });

    it("drops the hint when the agent has the page again", async () => {
      await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
      await O.onEngineGrab("wv1", agentTab());
      await O.setFrame("wv1", "agent");
      expect(lastArgs()).toEqual({ frame: "agent", hint: null });
    });

    it("a press the grab refuses draws no hint", async () => {
      grab.mockResolvedValue(false);
      await O.pointAt("wv1", { cursor: { x: 10, y: 10 } });
      overlay.mockClear();
      expect(await O.onEngineGrab("wv1", agentTab({ control: "person", paused: true }))).toBe(false);
      expect(overlay).not.toHaveBeenCalled();
    });

    it("leaves pages the Browser paints itself to its own layer", async () => {
      await O.pointAt("wv2", { ref: "e2", label: "Click: Checkout", cursor: { x: 140, y: 220 }, box });
      expect(lastArgs()).toEqual({ frame: "agent", cursor: { x: 140, y: 220 }, highlight: "e2", label: "Click: Checkout" });
      await O.actionDone("wv2");
      expect(overlay).toHaveBeenCalledTimes(1);
      expect(await O.onEngineGrab("wv2", agentTab())).toBe(false);
      O.forgetOverlay("wv2");
    });
  });
});
