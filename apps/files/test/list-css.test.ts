import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Rows are a fixed 32px, so the browser can skip the ones outside the scrolled list without the scrollbar moving.
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("files list rows", () => {
  it("skip off-screen layout at their fixed height", () => {
    expect(css).toMatch(/\.file-row \{ content-visibility: auto; contain-intrinsic-size: auto 32px; \}/);
    expect(css).toMatch(/\.file-row \{[^}]*\n\s*height: 32px;/);
  });

  it("keep the selected outline inside the row in forced colours, where paint containment would clip it", () => {
    expect(css).toMatch(/\.file-row\.selected \{ outline: 2px solid Highlight; outline-offset: -2px; \}/);
  });

  it("use the 44px touch height as the unseen-row size on coarse pointers", () => {
    expect(css).toMatch(/\(pointer: coarse\) \{ \.file-row \{ min-height: 44px; contain-intrinsic-size: auto 44px; \} \}/);
  });
});
