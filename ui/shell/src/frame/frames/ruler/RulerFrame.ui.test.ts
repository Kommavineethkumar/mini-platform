// @vitest-environment happy-dom
// Ruler (frames/ruler/RulerFrame.tsx): its registration. Which list the lens opens on is lens.ts (lens.test.ts); the drawn
// geometry is checked in a real browser (frames.browser.mjs, CASES.ruler).
import { describe, expect, it } from "vitest";
import { FRAME_FIELD } from "../../../state/frameOptions";
import { frameDef } from "../registry";

describe("ruler frame", () => {
  it("is registered, and reads its field where FRAME_FIELD says", () => {
    const def = frameDef("ruler");
    expect(def?.id).toBe("ruler");
    expect(def?.field).toBe(FRAME_FIELD.ruler);
    expect(def?.PaneHead).toBeTypeOf("function");
  });
});
