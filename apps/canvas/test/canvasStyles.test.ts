// The Canvas stylesheet keeps to the theme's tokens: no raw hex colours and no type smaller than 12 px, and the newer
// pieces (colour bar, Layers rows, loading blocks, first-run card, slide counter, zoom line, resolved markers) keep an edge or a state under forced colours.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(__dirname, "..", "src", "styles.css"), "utf8");
const forced = css.slice(css.lastIndexOf("@media (forced-colors: active)"));

describe("the Canvas stylesheet", () => {
  it("uses colour tokens, never a raw hex colour", () => {
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(bare.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
  });

  it("never sets type smaller than 12 px", () => {
    const sizes = [...css.matchAll(/font-size:\s*([0-9.]+)px/g)].map((m) => Number(m[1]));
    expect(sizes.filter((n) => n < 12)).toEqual([]);
  });

  it("keeps the newer pieces visible under forced colours, with system colours", () => {
    expect(forced).toMatch(/\.colour-bar \{ outline: 1px solid CanvasText; \}/);
    expect(forced).toMatch(/\.colour-chip\[aria-pressed="true"\] \{[^}]*background: Highlight;[^}]*color: HighlightText;/);
    expect(forced).toMatch(/\.layers button\[aria-pressed="true"\] \{[^}]*background: Highlight;/);
    expect(forced).toMatch(/\.board-skeleton span \{ border: 1px solid GrayText; \}/);
    expect(forced).toMatch(/\.hint\.first-run \{ border: 1px solid CanvasText; \}/);
    expect(forced).toMatch(/\.canvas-present-counter \{ border: 1px solid CanvasText; \}/);
    expect(forced).toMatch(/\.zoom-readout::after \{ forced-color-adjust: none; background: ButtonText; \}/);
    // A resolved comment marker is told apart by its edge, not by a fade that drops below contrast.
    expect(forced).toMatch(/\.fb-pin\[data-resolved\] \{ opacity: 1; border-style: dashed; \}/);
    // System colours only: no theme token stands in for a colour the system now owns.
    expect(forced.slice(0, forced.indexOf("\n}") + 2)).not.toMatch(/var\(--/);
  });

  it("gives the colour chips and Layers rows a focus ring that is not drawn inside a clipping box", () => {
    expect(css).toMatch(/\.colour-chip:focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: 1px; \}/);
    expect(css).toMatch(/\.layers button:focus-visible \{ outline: 2px solid var\(--focus-ring\); outline-offset: -2px; \}/);
    const bar = /\.canvas-app \.colour-bar \{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(bar).not.toMatch(/overflow:\s*hidden/);
  });
});
