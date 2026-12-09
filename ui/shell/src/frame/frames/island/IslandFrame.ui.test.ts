// @vitest-environment happy-dom
// Island (frames/island/IslandFrame.tsx): its registration. The shelf's open/close rules are shelf.ts (shelf.test.ts); the drawn
// geometry is checked in a real browser (frames.browser.mjs, CASES.island).
import { readFileSync } from "node:fs";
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

  it("bounds the open shelf so a long list scrolls inside it and never rides up over the page header", () => {
    const css = readFileSync(new URL("./island.css", import.meta.url), "utf8");
    expect(css).toMatch(/\.is-shelf \{ max-height: min\(/);
    expect(css).toMatch(/\.is-isle\[data-open\] \.is-rows \{ overflow-y: auto/);
  });
});
