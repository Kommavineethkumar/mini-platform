import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unreadable } from "../../../../ui/kit/src/testing/readableText";
import { blendOver, contrastRatio, parseColor, type Rgb } from "../../../../ui/kit/src/contrast";

const css = readFileSync("src/ui/styles.css", "utf8");
const rgb = (hex: string): Rgb => {
  const c = parseColor(hex);
  if (!c) throw new Error(`not a colour: ${hex}`);
  return c.rgb;
};
const paper = (name: string) => {
  const m = new RegExp(`^\\.reader\\.${name} \\{ background: (#\\w+); color: (#\\w+); \\}`, "m").exec(css);
  if (!m) throw new Error(`no paper: ${name}`);
  return { ground: rgb(m[1]!.length === 4 ? "#ffffff" : m[1]!), ink: rgb(m[2]!) };
};

describe("Browser text reads", () => {
  it("no rule draws text in a fill colour or dims it under 4.5:1", () => {
    expect(unreadable("src")).toEqual([]);
  });
  it("Reader's quiet ink and links read on every paper, whatever the app's theme", () => {
    const share = Number(/--reader-soft: color-mix\(in srgb, currentColor (\d+)%, transparent\)/.exec(css)?.[1]) / 100;
    const link = rgb(/--reader-link: (#\w{6})/.exec(css)?.[1] ?? "");
    for (const name of ["light", "sepia", "dark"]) {
      const { ground, ink } = paper(name);
      expect(contrastRatio(blendOver(ink, share, ground), ground), name).toBeGreaterThanOrEqual(4.5);
      if (name !== "dark") expect(contrastRatio(link, ground), `${name} link`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("text on the reading page and on a highlight card is never dimmed under what sepia paper allows", () => {
    // Sepia ink on sepia paper needs .7 for 4.5:1; a card is darker than the paper, so its text is not dimmed at all.
    for (const m of css.matchAll(/^(\.(?:reader [^{]*|hl-[^{]*|rw-[^{]*))\{[^}]*?\bopacity: (0?\.\d+)/gm)) {
      expect(Number(m[2]), m[1]).toBeGreaterThanOrEqual(0.7);
      expect(m[1], "text on a card").not.toMatch(/^\.hl-(?:note|meta|lost|card)/);
    }
  });
  it("forced colours keep highlights, picked colours and pressed chips visible", () => {
    expect(css).toMatch(/\.reader mark\.hl \{ background: Mark; color: MarkText; \}/);
    expect(css).toMatch(/\.hl-dot, \.swatch \{ forced-color-adjust: none;/);
    expect(css).toMatch(/\.dl-chip\[aria-pressed="true"\][^{]*\{ outline: 2px solid Highlight/);
  });
});
