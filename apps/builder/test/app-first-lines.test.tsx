// @vitest-environment happy-dom
// App first: what lines up with the app and what stays in sight.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(import.meta.dirname, "../src/ui/AppFirst.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("app first, lined up", () => {
  it("gives a notice the app's sides and room under it, and the app the same room on both sides", () => {
    expect(css).toMatch(/\.bd-working\[data-room\] > \.mini-banner \{ margin: 0 var\(--sp-3\) var\(--sp-2\); \}/);
    expect(css).toMatch(/\.bd-work:not\(:has\(> \.bd-rail\)\) \{ padding-left: 0; \}/);
    it("keeps the words of the change being made in sight", () => {
    expect(css).toMatch(/\.bd-turn\[aria-busy="true"\]\) \.bd-turn-ask \{ display: block;/);
  });
});
  it("keeps the words of the change being made in sight", () => {
    expect(css).toMatch(/\.bd-turn\[aria-busy="true"\]\) \.bd-turn-ask \{ display: block;/);
  });
});
