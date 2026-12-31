// @vitest-environment happy-dom
// Bar charts: how long a bar is, for numbers of every size and on both sides of zero.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bars, type ViewSpec } from "../src/core/views";
import { ChartView } from "../src/ui/ChartViews";

describe("the bars", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
  afterEach(() => { act(() => render(null, root)); root.remove(); });
  /** Where each bar begins and ends. */
  const drawn = (numbers: number[]) => {
    act(() => render(<ChartView spec={bars(numbers, (n) => n) as Extract<ViewSpec, { kind: "bars" }>} onInspect={() => {}} />, root));
    return [...root.querySelectorAll("rect.mo-bar")].map((r) => { const x = Number(r.getAttribute("x")); return [x, x + Number(r.getAttribute("width"))].map(Math.round); });
  };

  it("fill the room when every number is below 1, such as shares", () => {
    expect(drawn([0.25, 0.5])).toEqual([[120, 225], [120, 330]]);
    expect(drawn([25, 50])).toEqual([[120, 225], [120, 330]]);
  });
  it("grow to the left of zero for a loss, so it does not look like nothing", () => {
    expect(drawn([30, -10, 0])).toEqual([[173, 330], [120, 173], [173, 173]]);
    expect(drawn([-10, -20])).toEqual([[225, 330], [120, 330]]);
  });
  it("hold up with nothing but zeros, and with what no bar can hold", () => {
    expect(drawn([0, 0])).toEqual([[120, 120], [120, 120]]);
    for (const [from, to] of drawn([Infinity, 5, -1.7e308, 1.7e308, Number.NaN]) as [number, number][]) expect(from >= 120 && to >= from && to <= 330).toBe(true);
  });
});
