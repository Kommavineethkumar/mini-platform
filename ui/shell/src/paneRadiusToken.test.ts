import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

// A theme pack's one `radius` number scales the kit's --r-* tokens, so the pane and stage corners must be those tokens, not literals.
describe("pane and stage corners follow the pack's radius", () => {
  it("declares --pane-r and --stage-r from the kit radii, once, with no px literal", () => {
    expect(css.match(/--pane-r:\s*var\(--r-2xl\)/g)).toHaveLength(1);
    expect(css.match(/--stage-r:\s*var\(--r-3xl\)/g)).toHaveLength(1);
    expect(css).not.toMatch(/--pane-r:\s*\d/);
    expect(css).not.toMatch(/--stage-r:\s*\d/);
  });
  // macOS 26 rounds the window by 16 px, the card's own radius, a gap further out: two equal curves one inside the other are not parallel.
  it("in a window as round as the card, takes the gap off, so the two curves run side by side", () => {
    expect(css).toMatch(/:where\(html\.mini-round\) \.shell \{ --stage-r: calc\(var\(--r-3xl\) - var\(--card-gap\)\); \}/);
  });
});
