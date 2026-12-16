// Which way the last pane or room step went (stepMotion.ts): good for one render, gone when the step did not happen.
import { afterEach, describe, expect, it } from "vitest";
import { STEP_MOTION_MS, clearStep, noteStep, stepDir } from "./stepMotion";

afterEach(() => { clearStep(); });

describe("stepDir", () => {
  it("is the way of a step noted just now", () => {
    noteStep("next", 1000);
    expect(stepDir(1000)).toBe("next");
    expect(stepDir(1000 + STEP_MOTION_MS)).toBe("next");
    noteStep("prev", 2000);
    expect(stepDir(2010)).toBe("prev");
  });
  it("is nothing once the moment has passed, and stays nothing", () => {
    noteStep("next", 1000);
    expect(stepDir(1001 + STEP_MOTION_MS)).toBeNull();
    expect(stepDir(1000)).toBeNull();
  });
  it("is nothing when the step was taken back, or before any step", () => {
    expect(stepDir(0)).toBeNull();
    noteStep("next", 1000);
    clearStep();
    expect(stepDir(1000)).toBeNull();
  });
});
