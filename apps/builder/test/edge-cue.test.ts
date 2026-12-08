// @vitest-environment happy-dom
// Visual pass at 390×800 and a third pane: Builder's tool row scrolled sideways and cut "Readiness" / "Bot" with no cue.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { markEdges } from "../src/ui/edgeCue";

const strip = (scrollLeft: number, clientWidth: number, scrollWidth: number) => {
  const el = document.createElement("nav");
  Object.defineProperties(el, { scrollLeft: { value: scrollLeft }, clientWidth: { value: clientWidth }, scrollWidth: { value: scrollWidth } });
  markEdges(el);
  return [el.hasAttribute("data-more-start"), el.hasAttribute("data-more-end")];
};

describe("Builder tool row edge cue", () => {
  it("marks the ends that hide more tools", () => {
    expect(strip(0, 300, 520)).toEqual([false, true]);
    expect(strip(100, 300, 520)).toEqual([true, true]);
    expect(strip(220, 300, 520)).toEqual([true, false]);
    expect(strip(0, 600, 520)).toEqual([false, false]);
  });
  it("fades a marked end in the narrow layout", () => {
    const css = readFileSync(`${__dirname}/../src/styles.css`, "utf8");
    expect(css).toMatch(/\.bd-side\[data-more-end\] \{[^}]*mask-image/);
  });
});
