import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/studio.css", import.meta.url), "utf8");
const narrow = css.slice(css.indexOf("@media (max-width: 1000px)"), css.indexOf("@media (max-width: 620px)"));

describe("Inspector under the canvas (1000px and narrower)", () => {
  it("is a grid, not a wrapping row, so a heading never sits in a field column", () => {
    const rule = narrow.slice(narrow.indexOf(".studio-inspector {"));
    expect(rule).toMatch(/display:\s*grid/);
    expect(rule).not.toMatch(/flex-wrap/);
  });
  it("gives headings, notes and the remove button a whole row", () => {
    expect(narrow).toMatch(/\.studio-inspector > h4,[\s\S]*?grid-column:\s*1\/-1/);
    expect(narrow).toMatch(/\.studio-inspector > button/);
  });
  it("leaves no stale classes for the swapped colour and range inputs", () => {
    expect(css).not.toMatch(/\.rng|\.color-well/);
    const src = readFileSync(new URL("../src/ui/Inspector.tsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/color-well|class="rng"|type="range"|type="color"/);
  });
});

describe("Canvas viewport that is wider than its pane", () => {
  const src = readFileSync(new URL("../src/ui/VisualStudio.tsx", import.meta.url), "utf8");
  it("is a named, keyboard-reachable scroll region that shows which end hides more", () => {
    const tag = src.slice(src.indexOf('class={`canvas-viewport'), src.indexOf("onPointerDown"));
    expect(tag).toMatch(/tabIndex=\{0\}/);
    expect(tag).toMatch(/role="region"/);
    expect(tag).toMatch(/aria-label=/);
    expect(src).toMatch(/useEdgeCue\(viewport\)/);
    expect(css).toMatch(/\.canvas-viewport\[data-more-end\][^{]*\{[^}]*mask-image/);
    expect(css).toMatch(/\.canvas-viewport\[data-more-start\]\[data-more-end\]/);
  });
});
