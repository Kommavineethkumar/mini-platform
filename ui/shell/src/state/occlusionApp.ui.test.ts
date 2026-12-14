// @vitest-environment happy-dom
// An app's own menu over a native page (CONTRACT § 5): the hold counts as liftable, and as a backdrop when modal, only
// while the app has boxes; the boxes go to the desktop offset by the app's frame, clipped to it; every release lets go.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backdropHeld, installOcclusion, liftable, occlude, occludeApp, occluded, receiveOcclusion, unliftableHeld, RELEASE_DELAY_MS } from "./occlusion";
import type { FrameBox } from "./appOverlay";

const sent: Record<string, unknown>[] = [];
const frameA: FrameBox = { left: 300, top: 40, width: 400, height: 300, scale: 1 };
const frameB: FrameBox = { left: 0, top: 0, width: 200, height: 200, scale: 1 };
const menu = { x: 10, y: 20, w: 100, h: 50, r: 8 };
const open = (modal = true) => ({ rects: [menu], modal });
const frameOf = (b: FrameBox | null) => () => b;
const frame = () => new Promise<void>((r) => setTimeout(r, 40));
const lastRects = () => [...sent].reverse().find((m) => m.type === "overlayRects") as { rects: unknown[]; modal: boolean; keyboard: boolean } | undefined;
const drops: (() => void)[] = [];
const keep = <T extends { release(): void }>(h: T): T => { drops.push(() => h.release()); return h; };

beforeEach(() => {
  vi.stubGlobal("__MINI__", { desktop: true, platform: "macos" });
  vi.stubGlobal("ipc", { postMessage: (m: string) => sent.push(JSON.parse(m)) });
  installOcclusion();
  sent.length = 0;
});
afterEach(() => {
  for (const d of drops.splice(0)) d();
  vi.unstubAllGlobals();
});

describe("what an app hold counts as", () => {
  it("is a plain hold for an app that reports nothing: pictures, as before", () => {
    keep(occludeApp("a", frameOf(frameA), null));
    expect(occluded.value).toBe(true);
    expect(liftable.value).toBe(false);
    expect(unliftableHeld.value).toBe(true);
    expect(backdropHeld.value).toBe(false);
  });

  it("is liftable, and a backdrop when modal, only while boxes are present", () => {
    const hold = keep(occludeApp("a", frameOf(frameA), null));
    hold.set(open(false));
    expect([liftable.value, backdropHeld.value, unliftableHeld.value]).toEqual([true, false, false]);
    hold.set(open(true));
    expect([liftable.value, backdropHeld.value]).toEqual([true, true]);
    hold.set({ rects: [], modal: false });
    expect([liftable.value, backdropHeld.value, unliftableHeld.value]).toEqual([false, false, true]);
    hold.set(open(true));
    hold.set(null);
    expect([liftable.value, backdropHeld.value]).toEqual([false, false]);
  });

  it("counts from the start when the boxes come with the hold", () => {
    keep(occludeApp("a", frameOf(frameA), open()));
    expect([liftable.value, backdropHeld.value]).toEqual([true, true]);
  });

  it("does not make another holder live: a shell dialog with no backdrop beside it still decides", () => {
    keep(occludeApp("a", frameOf(frameA), open()));
    const release = occlude("some whole-pane thing");
    expect(liftable.value).toBe(false);
    release();
    expect(liftable.value).toBe(true);
  });
});

describe("closing", () => {
  it("releases on release, and a late set after it does nothing", () => {
    const hold = occludeApp("a", frameOf(frameA), open());
    hold.release();
    expect(occluded.value).toBe(false);
    expect([liftable.value, backdropHeld.value]).toEqual([false, false]);
    hold.set(open());
    expect([occluded.value, liftable.value, backdropHeld.value]).toEqual([false, false, false]);
    hold.release();
    expect(occluded.value).toBe(false);
  });

  it("lets go of one frame's hold without touching another's", () => {
    const a = keep(occludeApp("a", frameOf(frameA), open()));
    const b = keep(occludeApp("b", frameOf(frameB), open(false)));
    a.release();
    expect(occluded.value).toBe(true);
    expect([liftable.value, backdropHeld.value]).toEqual([true, false]);
    b.release();
    expect(occluded.value).toBe(false);
  });
});

describe("a second app", () => {
  it("cannot make the first live, nor take its boxes: boxes belong to the hold that reported them", () => {
    const a = keep(occludeApp("a", frameOf(frameA), null));
    const b = keep(occludeApp("b", frameOf(frameB), open()));
    expect(liftable.value).toBe(false); // a reported nothing, so a still needs pictures
    a.set(open(false));
    expect(liftable.value).toBe(true);
    b.set(null);
    expect(liftable.value).toBe(false); // b lost its boxes; a's did not rescue b
    expect(backdropHeld.value).toBe(false);
  });
});

describe("what the desktop is told", () => {
  it("gets the boxes offset by the frame and clipped to it, every frame it moves, and none after the release", async () => {
    let box: FrameBox | null = frameA;
    const hold = keep(occludeApp("a", () => box, open()));
    receiveOcclusion({ seq: 5, lifted: true, pages: [] });
    await frame();
    expect(lastRects()).toMatchObject({ seq: 5, rects: [{ x: 310, y: 60, w: 100, h: 50, r: 8 }], modal: true, keyboard: true });

    box = { ...frameA, left: 320 };
    hold.moved();
    await frame();
    expect(lastRects()?.rects).toEqual([{ x: 330, y: 60, w: 100, h: 50, r: 8 }]);

    hold.set({ rects: [{ x: 350, y: 250, w: 500, h: 500, r: 0 }], modal: true }); // grows past the frame
    await frame();
    expect(lastRects()?.rects).toEqual([{ x: 670, y: 290, w: 50, h: 50, r: 0 }]);

    hold.release();
    await frame();
    expect(lastRects()).toMatchObject({ rects: [], modal: false, keyboard: false });
  });

  it("is not modal when the app's overlay is not", async () => {
    keep(occludeApp("a", frameOf(frameA), open(false)));
    receiveOcclusion({ seq: 6, lifted: true, pages: [] });
    await frame();
    expect(lastRects()).toMatchObject({ modal: false, keyboard: false });
  });

  it("keeps two apps' boxes apart, each clipped to its own frame", async () => {
    keep(occludeApp("a", frameOf(frameA), { rects: [{ x: 0, y: 0, w: 5000, h: 5000, r: 0 }], modal: false }));
    keep(occludeApp("b", frameOf(frameB), { rects: [{ x: 0, y: 0, w: 5000, h: 5000, r: 0 }], modal: false }));
    receiveOcclusion({ seq: 7, lifted: true, pages: [] });
    await frame();
    expect(lastRects()?.rects).toEqual([{ x: 300, y: 40, w: 400, h: 300, r: 0 }, { x: 0, y: 0, w: 200, h: 200, r: 0 }]);
  });

  it("drops a frame that is gone (no box) instead of shielding anything", async () => {
    keep(occludeApp("a", frameOf(null), open()));
    receiveOcclusion({ seq: 8, lifted: true, pages: [] });
    await frame();
    expect(lastRects()?.rects).toEqual([]);
  });

  it("asks the desktop to lift with a backdrop while the app's overlay is modal", async () => {
    await new Promise((r) => setTimeout(r, RELEASE_DELAY_MS + 30)); // earlier tests' holds are let go for good
    sent.length = 0;
    const hold = keep(occludeApp("a", frameOf(frameA), open()));
    await new Promise((r) => setTimeout(r, 5));
    expect(sent.find((m) => m.type === "occlude" && m.on === true)).toMatchObject({ lift: true, backdrop: true });
    hold.release();
    await new Promise((r) => setTimeout(r, RELEASE_DELAY_MS + 30));
    expect(sent.at(-1)).toMatchObject({ type: "occlude", on: false });
  });
});
