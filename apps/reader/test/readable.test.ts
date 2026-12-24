import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unreadable } from "../../../ui/kit/src/testing/readableText";
import { contrastRatio } from "../../../ui/kit/src/contrast";

const css = readFileSync("src/styles.css", "utf8");

describe("Reader text reads", () => {
  it("no rule draws text in a fill colour or dims it under 4.5:1", () => {
    expect(unreadable("src")).toEqual([]);
  });
  it("uses no --bg: no stylesheet defines it, so the rule it stands in is dropped", () => {
    expect(css).not.toMatch(/var\(--bg\)/);
  });
  it("the sepia paper's soft ink reads on the page, the stage and the bars", () => {
    const sepia = /\.reader\[data-reading="sepia"\] \{([^}]*)\}/.exec(css)?.[1] ?? "";
    const of = (name: string) => new RegExp(`${name}: (#\\w{6})`).exec(sepia)?.[1] ?? "";
    for (const ground of [of("--page-bg"), of("--stage"), "#eee2c8"]) expect(contrastRatio(of("--ink-soft"), ground), ground).toBeGreaterThanOrEqual(4.5);
  });
  it("the popovers' quiet text takes the paper's ink, not the theme's", () => {
    expect(css).toMatch(/\.lg \.hint, \.appearance \.pop-head, \.lg \.more-opts > summary:not\(:hover\) \{ color: var\(--ink-soft\); \}/);
  });
  it("each strength of a study dot has its own shape", () => {
    expect(css).toMatch(/\[data-strength="fading"\] \{ opacity: 1; background: linear-gradient/);
    expect(css).not.toMatch(/\.studyDot\[data-strength="\w+"\] \{ opacity: \.\d/);
  });
});
