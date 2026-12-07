// @vitest-environment happy-dom
// Leaf (frames/leaf/LeafFrame.tsx): its registration. The drawer's open/close rules are drawer.ts (drawer.test.ts); the drawn
// geometry is checked in a real browser (frames.browser.mjs, CASES.leaf).
import { describe, expect, it } from "vitest";
import { FRAME_FIELD } from "../../../state/frameOptions";
import { frameDef } from "../registry";

describe("leaf frame", () => {
  it("is registered, and reads its field where FRAME_FIELD says", () => {
    const def = frameDef("leaf");
    expect(def?.id).toBe("leaf");
    expect(def?.field).toBe(FRAME_FIELD.leaf);
    expect(def?.Chrome).toBeTypeOf("function");
    expect(def?.PaneHead).toBeTypeOf("function");
  });
});
