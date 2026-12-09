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

describe("a tab strip with more tabs than fit", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });
  const css = readFileSync("src/tokens.css", "utf8");

  it("marks the side that hides tabs, from either reading direction", () => {
    const el = document.createElement("div");
    const size = (left: number) => { for (const [k, v] of [["scrollLeft", left], ["clientWidth", 300], ["scrollWidth", 900]] as const) Object.defineProperty(el, k, { configurable: true, value: v }); };
    size(0); expect(markScrollEdgesX(el)).toBe("end"); expect(el.dataset.moreX).toBe("end");
    size(200); expect(markScrollEdgesX(el)).toBe("both");
    size(600); expect(markScrollEdgesX(el)).toBe("start");
    size(-600); expect(markScrollEdgesX(el)).toBe("start");
    Object.defineProperty(el, "scrollWidth", { configurable: true, value: 300 });
    Object.defineProperty(el, "scrollLeft", { configurable: true, value: 0 });
    expect(markScrollEdgesX(el)).toBe(""); expect(el.dataset.moreX).toBeUndefined();
  });
  it("scrolls only as far as it takes to show the selected tab and a little of its neighbour", () => {
    expect(tabScrollLeft(0, 300, 40, 80)).toBe(0);
    expect(tabScrollLeft(0, 300, 280, 80)).toBe(92);
    expect(tabScrollLeft(400, 300, 100, 80)).toBe(68);
    expect(tabScrollLeft(400, 300, 10, 80)).toBe(0);
  });
  it("keeps every tab on one line, ellipsizes a long label and gives it a tooltip", () => {
    const strip = css.match(/\n\.mini-tabs \{([^}]*)\}/)![1];
    expect(strip).toMatch(/overflow-x:\s*auto/);
    expect(strip).toMatch(/max-width:\s*100%/);
    const tab = css.match(/\n\.mini-tabs > button \{([^}]*)\}/)![1];
    expect(tab).toMatch(/flex:\s*none/);
    expect(tab).toMatch(/white-space:\s*nowrap/);
    expect(tab).toMatch(/text-overflow:\s*ellipsis/);
    const long = "Customer Research Interviews Synthesis v2";
    act(() => { render(<Tabs label="Files" value="a" onChange={() => {}} items={[{ value: "a", label: long }, { value: "b", label: "Notes" }]} />, root); });
    expect([...root.querySelectorAll("[role=tab]")].map((b) => b.getAttribute("title"))).toEqual([long, null]);
  });
});
