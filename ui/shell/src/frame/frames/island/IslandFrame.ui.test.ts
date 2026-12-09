// @vitest-environment happy-dom
// Island (frames/island/IslandFrame.tsx): its registration. The shelf's open/close rules are shelf.ts (shelf.test.ts); the drawn
// geometry is checked in a real browser (frames.browser.mjs, CASES.island).
import { describe, expect, it } from "vitest";
import { FRAME_FIELD } from "../../../state/frameOptions";
import { frameDef } from "../registry";

describe("island frame", () => {
  it("is registered, and reads its field where FRAME_FIELD says", () => {
    const def = frameDef("island");
    expect(def?.id).toBe("island");
    expect(def?.field).toBe(FRAME_FIELD.island);
    expect(def?.Chrome).toBeTypeOf("function");
    expect(def?.PaneHead).toBeTypeOf("function");
  });

});
