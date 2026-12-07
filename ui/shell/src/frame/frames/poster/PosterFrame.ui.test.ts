// @vitest-environment happy-dom
// Poster (frames/poster/PosterFrame.tsx): its registration. Numbering and colour pairs are pairs.ts (pairs.test.ts); the drawn
// geometry is checked in a real browser (frames.browser.mjs, CASES.poster).
import { describe, expect, it } from "vitest";
import { FRAME_FIELD } from "../../../state/frameOptions";
import { frameDef } from "../registry";

describe("poster frame", () => {
  it("is registered, and reads its field where FRAME_FIELD says", () => {
    const def = frameDef("poster");
    expect(def?.id).toBe("poster");
    expect(def?.field).toBe(FRAME_FIELD.poster);
    expect(def?.Chrome).toBeTypeOf("function");
    expect(def?.PaneHead).toBeTypeOf("function");
  });
});
