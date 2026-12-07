// @vitest-environment happy-dom
// Wall (frames/wall/WallFrame.tsx): its registration. Which shape each app wears is shapes.tsx (shapes.test.ts); the drawn
// geometry is checked in a real browser (frames.browser.mjs, CASES.wall).
import { describe, expect, it } from "vitest";
import { FRAME_FIELD } from "../../../state/frameOptions";
import { frameDef } from "../registry";

describe("wall frame", () => {
  it("is registered, and reads its field where FRAME_FIELD says", () => {
    const def = frameDef("wall");
    expect(def?.id).toBe("wall");
    expect(def?.field).toBe(FRAME_FIELD.wall);
    expect(def?.Chrome).toBeTypeOf("function");
    expect(def?.PaneHead).toBeTypeOf("function");
  });
});
