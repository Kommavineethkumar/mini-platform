import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Rows are a fixed 32px, so the browser can skip the ones outside the scrolled list without the scrollbar moving.
const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

describe("files list rows", () => {
  it("skip off-screen layout at their fixed height", () => {
    expect(css).toMatch(/\.file-row \{ content-visibility: auto; contain-intrinsic-size: auto 32px; \}/);
    expect(css).toMatch(/\.file-row \{[^}]*\n\s*height: 32px;/);
  });
});
