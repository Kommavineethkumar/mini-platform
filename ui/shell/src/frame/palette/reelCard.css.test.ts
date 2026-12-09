// Reel's cards (labs.reel): the selected card must stay readable. The palette draws a selected row's words in the ink that
// goes on the selection fill (frame/native.css); a card that kept its own pale ground under that ink showed a title nobody
// could read. This pins the two rules together.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const reel = readFileSync(join(here, "reel.css"), "utf8");
const native = readFileSync(join(here, "..", "native.css"), "utf8");
const body = (css: string, selector: string): string => {
  const at = css.indexOf(`${selector} {`);
  return at < 0 ? "" : css.slice(at + selector.length + 2, css.indexOf("}", at));
};

describe("a selected Reel card", () => {
  it("is drawn on the selection fill, since the palette gives a selected row the ink for that fill", () => {
    expect(body(native, '.pal-item[aria-selected="true"]')).toContain("color: var(--on-accent)");
    const card = body(reel, '.pal-item.pal-reel-card[aria-selected="true"]');
    expect(card).toContain("background: var(--accent-fill)");
  });

  it("comes after the card's own ground, so it wins at the same weight", () => {
    expect(reel.indexOf('.pal-item.pal-reel-card[aria-selected="true"] {')).toBeGreaterThan(reel.indexOf(".pal-item.pal-reel-card {"));
  });

  it("draws the app's name on it in the same ink", () => {
    expect(body(reel, '.pal-item.pal-reel-card[aria-selected="true"] .pal-reel-owner')).toContain("color: var(--on-accent)");
  });
});
