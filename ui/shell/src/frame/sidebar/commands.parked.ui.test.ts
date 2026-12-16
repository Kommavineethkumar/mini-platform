// @vitest-environment happy-dom
// FR3: a frame that left the layout but stays alive (parked) is asked by the view it shows, not as a frame of no view,
// so a parked copy of the app's main view comes before a hidden one-off frame of another view.
import { afterEach, describe, expect, it, vi } from "vitest";
import { sidebarQuery } from "./commands";

const fx = vi.hoisted(() => {
  const appId = "dev.test.sidebar-parked";
  const ctx = (itemId: string) => ({ itemId, appId, ready: true });
  return {
    appId,
    frames: [ctx("h1"), ctx("p1")],
    hiddenFrames: { value: [{ id: "h1", appId, viewId: "panel" }] },
    parked: new Map([["p1", "main"]]),
    asked: [] as string[],
  };
});

vi.mock("../bridge", () => ({
  framesOf: (appId: string) => fx.frames.filter((f) => f.appId === appId),
  frameById: (id: string) => fx.frames.find((f) => f.itemId === id),
  waitReady: async () => true,
  callFrame: async (ctx: { itemId: string }) => { fx.asked.push(ctx.itemId); return { output: { from: ctx.itemId } }; },
}));
vi.mock("../../state/store", () => ({
  appById: { value: new Map([[fx.appId, { enabled: true, manifest: { name: "Fixture", views: [{ id: "main" }, { id: "panel" }] } }]]) },
  focused: { value: null },
  hiddenFrames: fx.hiddenFrames,
  layout: { value: { mode: 1, items: [] } },
  focusView: vi.fn(),
  openView: vi.fn(),
  toast: vi.fn(),
}));
vi.mock("../../state/frames", () => ({
  mountedFrames: { get value() {
    const out = new Map<string, { item: { id: string; appId: string; viewId: string; slot: string }; kind: string }>();
    for (const [id, viewId] of fx.parked) out.set(id, { item: { id, appId: fx.appId, viewId, slot: "pane" }, kind: "parked" });
    for (const h of fx.hiddenFrames.value) out.set(h.id, { item: { ...h, slot: "pane" }, kind: "transient" });
    return out;
  } },
}));
vi.mock("../../state/sidebar", () => ({ hideOptimistically: vi.fn(), isSynthetic: () => false, snoozeOptimistically: vi.fn() }));
vi.mock("../../state/places", () => ({ opensPlace: () => false, placeOf: () => undefined }));
vi.mock("../../state/labSignals", () => ({ labGravity: { value: false } }));
vi.mock("../../state/gravityPlacePane", () => ({ paneForPlace: () => undefined }));
vi.mock("../../state/sidebarPeek", () => ({ putPeekAway: vi.fn() }));

afterEach(() => { fx.asked.length = 0; });

describe("sidebar commands with a parked frame (FR3)", () => {
  it("asks a parked frame of the main view before a hidden frame of another view that opened first", async () => {
    expect(await sidebarQuery(fx.appId, "action", { id: "row" })).toEqual({ from: "p1" });
    expect(fx.asked).toEqual(["p1"]);
  });
});
