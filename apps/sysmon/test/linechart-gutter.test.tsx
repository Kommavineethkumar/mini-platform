// @vitest-environment happy-dom
// C-07: the value axis grows to fit its widest label, so "95.4 MB" is not cut to "5.4 MB" by a fixed 44px gutter.
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { LineChart } from "../src/ui/LineChart";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const proto = Object.getPrototypeOf(document.createElementNS("http://www.w3.org/2000/svg", "text")) as { getComputedTextLength?: () => number };

describe("LineChart value axis", () => {
  let host: HTMLDivElement | null = null;
  afterEach(() => { if (host) { render(null, host); host.remove(); host = null; } if (proto) delete proto.getComputedTextLength; });
  // (an own property on the text element's prototype, shadowing any built-in that measures 0 here)

  it("widens the left gutter to the widest label as drawn", async () => {
    if (proto) proto.getComputedTextLength = function (this: Element) { return (this.textContent ?? "").length * 7; };
    host = document.createElement("div");
    document.body.append(host);
    await act(() => {
      render(<LineChart times={[0, 1000, 2000]} series={[{ id: "m", label: "Memory", slot: 1, values: [10, 60, 95] } as never]} format={(v) => `${v.toFixed(1)} MB`} floor={1} label="Memory" />, present(host));
    });
    const labels = [...host.querySelectorAll("text.axis.y")];
    expect(labels.length).toBeGreaterThan(0);
    const widest = Math.max(...labels.map((t) => (t.textContent ?? "").length * 7));
    // Each label ends 8px left of the plot, which starts at the widest label plus 12px: the label's start stays inside the chart.
    const x = Number(present(labels[0]).getAttribute("x"));
    expect(x).toBe(Math.max(44, widest + 12) - 8);
    expect(x - widest).toBeGreaterThanOrEqual(0);
  });
});
