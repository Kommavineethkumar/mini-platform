// @vitest-environment happy-dom
// Line charts: which values get one, the scale, and the drawing with its table.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { numberInFull, numberSaid, numbersSaid, scaleOf } from "../src/core/lineScale";
import { buildPeek, peekView } from "../src/core/peek";
import { specToText } from "../src/core/render";
import { Views, isSpec, line, overTime, preview, type ViewSpec } from "../src/core/views";
import { ChartView, toTable } from "../src/ui/ChartViews";

type Line = Extract<ViewSpec, { kind: "line" }>;
const sales = [
  { date: "2026-03-02", total: 30, visits: 90, id: 1 },
  { date: "2026-03-01", total: 20, visits: 60, id: 2 },
  { date: "2026-03-03", total: 25, visits: null, id: 3 },
];

describe("which values run over time", () => {
  it("records with one date each, put in order, and the numbers that share a scale", () => {
    const s = overTime(sales)!;
    expect(s.points.map((p) => p.label)).toEqual(["2026-03-01", "2026-03-02", "2026-03-03"]);
    expect(s.series).toEqual([{ name: "total", values: [20, 30, 25] }, { name: "visits", values: [60, 90, null] }]);
    expect(s.points[0].value).toBe(sales[1]);
  });
  it("leaves out a number that would be pressed flat", () => {
    expect(overTime(sales.map((r) => ({ ...r, visits: 90_000 })))!.series.map((x) => x.name)).toEqual(["total"]);
  });
  it("not a few rows, not several rows on one day, not without dates or numbers", () => {
    expect(overTime(sales.slice(0, 2))).toBeUndefined();
    expect(overTime([...sales, sales[0]])).toBeUndefined();
    expect(overTime([{ n: 1 }, { n: 2 }, { n: 3 }])).toBeUndefined();
    expect(overTime([{ date: "2026-01-01" }, { date: "2026-01-02" }, { date: "2026-01-03" }])).toBeUndefined();
    expect(overTime([1, 2, 3])).toBeUndefined();
  });
  it("offers Line beside the table, and first at a glance for plain numbers", async () => {
    const v = new Views();
    expect(v.viewsFor(sales).map((d) => d.title).slice(0, 3)).toEqual(["Table", "Line", "Items"]);
    expect(peekView(v.viewsFor(sales))!.title).toBe("Table");
    const numbers = [3, 5, 4];
    expect(peekView(v.viewsFor(numbers))!.title).toBe("Line");
    expect(await buildPeek(peekView(v.viewsFor(numbers))!, numbers)).toMatchObject({ kind: "line", series: [{ values: numbers }] });
    expect(v.viewsFor([1, "a", 2]).some((d) => d.title === "Line")).toBe(false);
  });
});

describe("the scale", () => {
  it("takes round steps from zero, unless zero would press the line flat", () => {
    expect(scaleOf([3, 18]).ticks).toEqual([0, 5, 10, 15, 20]);
    expect(scaleOf([1000, 1010]).min).toBe(1000);
    expect(scaleOf([0.1, 0.3]).ticks).toEqual([0, 0.1, 0.2, 0.3]);
    expect(scaleOf([-4, 6]).ticks).toContain(0);
  });
  it("holds up with one number, none, or all the same", () => {
    for (const v of [[5, 5], [0, 0], [-2], [], [null]]) { const s = scaleOf(v); expect(s.max).toBeGreaterThan(s.min); expect(s.ticks.length).toBeLessThan(8); }
  });
  it("says numbers short", () => { expect([1200, 1_234_567, 0.1 + 0.2, 2e9, -5].map(numberSaid)).toEqual(["1,200", "1.235M", "0.3", "2B", "-5"]); });
  it("says a figure with every digit it has, and without a computer's own", () => {
    expect([1_767_225_600_123, 9_007_199_254_740_991, 245.60000000000002, 0.1 + 0.2, -1234567.5].map(numberInFull)).toEqual(["1,767,225,600,123", "9,007,199,254,740,991", "245.6", "0.3", "-1,234,567.5"]);
  });
  it("says marks that lie close together in full, so that no two are the same", () => {
    expect(numbersSaid(scaleOf([1_234_500, 1_234_900]).ticks)).toEqual(["1,234,500", "1,234,600", "1,234,700", "1,234,800", "1,234,900"]);
    expect(numbersSaid([0, 500_000, 1_000_000])).toEqual(["0", "500,000", "1M"]);
    for (const close of [[1.7e12, 1.7e12 + 5e5], [0, 1e-9], [100_000.1, 100_000.4], [1e15, 1e15 + 40]]) { const { ticks } = scaleOf(close); expect(new Set(numbersSaid(ticks)).size).toBe(ticks.length); }
  });
});

describe("the drawing", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
  afterEach(() => { act(() => render(null, root)); root.remove(); });
  const draw = (s: Line, pick = vi.fn()) => { act(() => render(<ChartView spec={s} onInspect={pick} />, root)); return pick; };

  it("breaks a line where a number is missing, and marks one that stands alone", () => {
    draw(line([1, 2, null, 4, null], (x) => x as number) as Line);
    expect(root.querySelector(".mo-line-0")!.getAttribute("d")!.match(/M/g)).toHaveLength(2);
    expect(root.querySelectorAll(".mo-dot")).toHaveLength(1);
  });
  it("names two lines at their ends, says itself in words, and one line needs no name", () => {
    draw(overTime(sales)!);
    const texts = () => [...root.querySelectorAll("text")].map((t) => t.textContent);
    expect(texts()).toEqual(expect.arrayContaining(["total", "visits"]));
    expect(root.querySelector("svg")!.getAttribute("aria-label")).toBe("Line chart, 3 points, 2026-03-01 to 2026-03-03. total from 20 to 25, visits from 60 to none.");
    draw(line([1, 2, 3]) as Line);
    expect(texts()).not.toContain("Value");
  });
  it("follows the pointer with the numbers there, and a press inspects that row", () => {
    const pick = draw(overTime(sales)!), svg = root.querySelector("svg")!;
    svg.getBoundingClientRect = () => ({ left: 0, width: 560, top: 0, height: 220 }) as DOMRect;
    act(() => { svg.dispatchEvent(new PointerEvent("pointermove", { clientX: 5, bubbles: true })); });
    expect([...root.querySelectorAll(".mo-tip text")].map((t) => t.textContent)).toEqual(["2026-03-01", "total  20", "visits  60"]);
    act(() => { svg.dispatchEvent(new MouseEvent("click", { clientX: 550, bubbles: true })); });
    expect(pick).toHaveBeenCalledExactlyOnceWith(sales[2], "2026-03-03");
    act(() => { svg.dispatchEvent(new PointerEvent("pointerleave")); });
    expect(root.querySelector(".mo-tip")).toBeNull();
  });
  it("says the very number under the pointer, and marks that tell the scale", () => {
    draw(line([1_234_510, 1_234_890, 1_234_700]) as Line);
    const svg = root.querySelector("svg");
    expect(svg?.getAttribute("aria-label")).toContain("from 1,234,510 to 1,234,700");
    act(() => { svg?.dispatchEvent(new PointerEvent("pointermove", { clientX: 0, bubbles: true })); });
    expect([...root.querySelectorAll(".mo-tip text")].map((t) => t.textContent)).toEqual(["1", "1,234,510"]);
  });
  it("draws a list of hundreds of thousands of numbers, alone or by date", async () => {
    const many = Array.from({ length: 200_000 }, (_, i) => i % 700);
    draw(line(many) as Line);
    expect(root.querySelector("svg")?.getAttribute("aria-label")).toMatch(/^Line chart, 200000 points/);
    const byDate = many.map((n, i) => ({ at: new Date(i * 60_000).toISOString(), n })), views = new Views().viewsFor(byDate);
    expect(views.map((d) => d.title)).toContain("Line");
    const spread = new Views().viewsFor(many).find((d) => d.title === "Spread");
    expect(await spread?.build(many)).toMatchObject({ kind: "bars" });
  });
  it("is the same as a table and as text", () => {
    const s = overTime(sales)!;
    expect(toTable(s)).toMatchObject({ columns: ["Point", "total", "visits"], rows: [{ cells: ["2026-03-01", "20", "60"] }, { cells: ["2026-03-02", "30", "90"] }, { cells: ["2026-03-03", "25", ""] }] });
    expect(specToText(s, 2)).toBe(" | total | visits\n2026-03-01 | 20 | 60\n2026-03-02 | 30 | 90\n… 1 more");
    expect([isSpec(s), preview(s)]).toEqual([true, "Line chart (3)"]);
  });
});
