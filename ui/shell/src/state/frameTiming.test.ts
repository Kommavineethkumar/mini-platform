import { beforeEach, describe, expect, it } from "vitest";
import { FRAME_MEASURE, FRAME_OPENS_KEPT, frameOpenReport, frameOpens, perfOverlayOn, startFrameTimer } from "./frameTiming";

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
});
