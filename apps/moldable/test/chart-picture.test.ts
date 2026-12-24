/** @vitest-environment happy-dom */
import { describe, expect, it } from "vitest";
import { paperOf, pictureName, pictureSvg } from "../src/ui/chartPicture";

const chart = () => {
  document.body.innerHTML = `<div style="background-color: rgb(20, 20, 24)"><section><svg class="mo-chart" viewBox="0 0 560 220"><path class="mo-line" style="stroke: rgb(1, 2, 3)" d="M0 0L9 9"/><line class="mo-cross"/><g class="mo-tip"><text>310</text></g><text style="fill: rgb(9, 9, 9)">sales</text></svg></section></div>`;
  return document.querySelector<SVGSVGElement>("svg")!;
};

describe("a chart as a picture", () => {
  it("carries its colours, has the pane's paper behind it, and leaves out what follows the pointer", () => {
    const el = chart(), { svg, width, height } = pictureSvg(el, paperOf(el));
    const doc = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
    expect([width, height]).toEqual([(560 + 32) * 2, (220 + 32) * 2]);
    expect(doc.getAttribute("viewBox")).toBe("-16 -16 592 252");
    expect(doc.querySelector("rect")?.getAttribute("fill")).toMatch(/rgb\(20, ?20, ?24\)/);
    expect(doc.querySelector("path")?.getAttribute("style")).toMatch(/stroke:\s*rgb\(1, ?2, ?3\)/);
    expect(doc.querySelector(".mo-cross, .mo-tip")).toBeNull();
    expect(svg).toContain("sales");
    // The one on screen keeps its crosshair.
    expect(el.querySelector(".mo-tip")).not.toBeNull();
  });

  it("is named after the pane, with nothing a computer refuses", () => {
    expect(pictureName('Sales: "Q1" / 2026')).toBe("Sales Q1 2026.png");
    for (const none of [" ?? ", "Array(7)", "Map(2)"]) expect(pictureName(none)).toBe("Chart.png");
  });
});
