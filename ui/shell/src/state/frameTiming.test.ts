import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASK_STALE_MS, FRAME_MEASURE, FRAME_OPENS_KEPT, frameOpenReport, frameOpens, noteFrameAsk, perfOverlayOn, startFrameTimer } from "./frameTiming";

describe("frame open timing", () => {
  beforeEach(() => {
    frameOpens.value = [];
    performance.clearMeasures(FRAME_MEASURE);
  });

  it("records shown, loaded and ready marks once each, and leaves a measure", () => {
    const t = startFrameTimer("notes", "i1", false);
    t.shown();
    t.shown();
    t.loaded();
    t.finish(true);
    t.finish(false);
    expect(frameOpens.value).toHaveLength(1);
    const o = frameOpens.value[0];
    if (!o) throw new Error("no frame open was recorded");
    expect(o.app).toBe("notes");
    expect(o.ok).toBe(true);
    expect(o.shownToReadyMs).not.toBeNull();
    expect(performance.getEntriesByName(FRAME_MEASURE)).toHaveLength(1);
  });

  it("a frame that never showed has no shown-to-ready time", () => {
    const t = startFrameTimer("notes", "i2", true);
    t.finish(false);
    expect(frameOpens.value[0]?.ok).toBe(false);
    expect(frameOpens.value[0]?.shownToReadyMs).toBeNull();
  });

  it("a warm frame that is shown after it was ready records 0, not nothing", () => {
    const t = startFrameTimer("notes", "i3", true);
    t.finish(true);
    expect(frameOpens.value[0]?.shownToReadyMs).toBeNull();
    t.shown();
    t.shown();
    expect(frameOpens.value).toHaveLength(1);
    expect(frameOpens.value[0]?.shownToReadyMs).toBe(0);
  });

  it("keeps only the latest opens and reports JSON", () => {
    for (let i = 0; i < FRAME_OPENS_KEPT + 5; i++) startFrameTimer("a", `i${i}`, false).finish(true);
    expect(frameOpens.value).toHaveLength(FRAME_OPENS_KEPT);
    expect(JSON.parse(frameOpenReport()).opens).toHaveLength(FRAME_OPENS_KEPT);
  });

  it("turns on only for perf=1", () => {
    expect(perfOverlayOn("?perf=1")).toBe(true);
    expect(perfOverlayOn("?perf=0")).toBe(false);
  });

  describe("the ask that started the open", () => {
    let t = 1000;
    beforeEach(() => { t = 1000; vi.spyOn(performance, "now").mockImplementation(() => t); });
    afterEach(() => vi.restoreAllMocks());

    it("counts from the click, not from when the frame element was created", () => {
      noteFrameAsk("notes");
      t += 40; // the shell took 40 ms to get the frame into the page
      const timer = startFrameTimer("notes", "a1", false);
      t += 60;
      timer.finish(true);
      expect(frameOpens.value[0]).toMatchObject({ askToShownMs: 40, askToReadyMs: 100, readyMs: 60 });
    });

    it("a warm frame that was ready before the click is timed from the click to being shown", () => {
      const timer = startFrameTimer("notes", "a2", true);
      timer.finish(true);
      t += 500;
      noteFrameAsk("notes");
      t += 25;
      timer.shown();
      expect(frameOpens.value[0]).toMatchObject({ shownToReadyMs: 0, askToShownMs: 25, askToReadyMs: 25 });
    });

    it("an ask is used once, only for its own app, and goes stale", () => {
      noteFrameAsk("notes");
      startFrameTimer("mail", "b1", false).finish(true);
      expect(frameOpens.value[0]?.askToShownMs).toBeNull();
      t += ASK_STALE_MS + 1;
      startFrameTimer("notes", "b2", false).finish(true);
      expect(frameOpens.value[1]?.askToReadyMs).toBeNull();
      noteFrameAsk("notes");
      startFrameTimer("notes", "b3", false).finish(true);
      startFrameTimer("notes", "b4", false).finish(true);
      expect(frameOpens.value[2]?.askToReadyMs).not.toBeNull();
      expect(frameOpens.value[3]?.askToReadyMs).toBeNull();
    });
  });
});
