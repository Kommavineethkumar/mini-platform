// @vitest-environment happy-dom
// Dial (frames/dial/DialFrame.tsx): its registration. The ring's ticks, the arcs' angles, the open/close rules and arc keys are
// dial.ts (dial.test.ts); the drawn geometry is checked in a real browser (frames.browser.mjs, CASES.dial).
import { describe, expect, it } from "vitest";
import { FRAME_FIELD } from "../../../state/frameOptions";
import { frameDef } from "../registry";

describe("dial frame", () => {
  it("is registered, and reads its field where FRAME_FIELD says", () => {
    const def = frameDef("dial");
    expect(def?.id).toBe("dial");
    expect(def?.field).toBe(FRAME_FIELD.dial);
    expect(def?.field).toBe("pane");
    expect(def?.Chrome).toBeTypeOf("function");
    expect(def?.PaneHead).toBeTypeOf("function");
  });
});
