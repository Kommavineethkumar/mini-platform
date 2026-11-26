// @vitest-environment happy-dom
// Lamp (frames/lamp/LampFrame.tsx): its registration. Which titles its strip lists and marks is model.ts (focusedRows,
// rowState, model.test.ts); the drawn geometry is checked in a real browser (frames.browser.mjs, CASES.lamp).
import { describe, expect, it } from "vitest";
import { FRAME_FIELD } from "../../../state/frameOptions";
import { frameDef } from "../registry";

describe("lamp frame", () => {
  it("is registered, and reads its field where FRAME_FIELD says", () => {
    const def = frameDef("lamp");
    expect(def?.id).toBe("lamp");
    expect(def?.field).toBe(FRAME_FIELD.lamp);
    expect(def?.PaneHead).toBeTypeOf("function");
  });
});
