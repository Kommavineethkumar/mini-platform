// @vitest-environment happy-dom
// Wall (frames/wall/WallFrame.tsx): its registration. Which shape each app wears is shapes.tsx (shapes.test.ts); the drawn
// geometry is checked in a real browser (frames.browser.mjs, CASES.wall).
import { readFileSync } from "node:fs";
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

  // A scroll box clips outlines: the app list and the session lists must leave 4px (a focus ring) of padding inside their clip.
  it("keeps room for the focus ring inside its two scroll boxes", () => {
    const css = readFileSync("src/frame/frames/wall/wall.css", "utf8");
    expect(css).toMatch(/\.wall-apps \{[^}]*padding-block: var\(--wall-apps-pad\)/);
    expect(css).toMatch(/--wall-apps-pad: (\d+)px/);
    expect(Number(/--wall-apps-pad: (\d+)px/.exec(css)?.[1])).toBeGreaterThanOrEqual(4);
    expect(css).toMatch(/\.wall-run \{[^}]*padding: 4px /);
  });
});
