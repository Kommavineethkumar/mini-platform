// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { Tabs, markScrollEdges, markScrollEdgesX, scrollEdges, tabScrollLeft, useScrollEdges } from "./index";

describe("scrollEdges", () => {
  it("names the edges that hide content", () => {
    expect(scrollEdges(0, 100, 100)).toBe("");
    expect(scrollEdges(0, 100, 300)).toBe("below");
    expect(scrollEdges(200, 100, 300)).toBe("above");
    expect(scrollEdges(80, 100, 300)).toBe("both");
  });
  it("ignores fractional scroll positions at either end", () => {
    expect(scrollEdges(1.5, 100, 300)).toBe("below");
    expect(scrollEdges(198.5, 100, 300)).toBe("above");
    expect(scrollEdges(0, 100, 101.5)).toBe("");
  });
});

describe(".mini-scroll-fade", () => {
  const css = readFileSync("src/tokens.css", "utf8");
  it("fades each marked edge and leaves an unmarked box unmasked", () => {
    for (const v of ["below", "above", "both"]) expect(css).toMatch(new RegExp(`\\.mini-scroll-fade\\[data-more="${v}"\\][^{]*\\{[^}]*mask-image`));
    expect(css).not.toMatch(/\.mini-scroll-fade\s*\{[^}]*mask-image/);
  });
  it("keeps the edge sharp for people who asked for more contrast", () => {
    expect(css).toMatch(/data-contrast="more"\] \.mini-scroll-fade\[data-more\][^{]*\{[^}]*mask-image: none/);
  });
});

