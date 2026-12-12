import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

describe("top band height", () => {
  it("is declared once, as --band-h, and never repeated as a literal in a calc", () => {
    expect(css).toMatch(/--band-h:\s*48px/);
    expect(css).not.toMatch(/calc\(\(?48px\b/);
  });

  it("positions the island card and the safe-area main pane from the token", () => {
    expect(css).toMatch(/\.island-card\s*\{[^}]*top:\s*calc\(\(var\(--band-h\)/);
    expect(css).toMatch(/\.main\s*\{\s*top:\s*calc\(var\(--band-h\) \+ var\(--safe-top\)/);
  });
});
