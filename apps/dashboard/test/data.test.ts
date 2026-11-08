import { describe, expect, it } from "vitest";
import { normalizeWidgetData, LIMITS } from "../src/core/data";

describe("normalizeWidgetData", () => {
  it("turns junk into an empty widget", () => {
    for (const v of [null, 5, "x", [], {}, { kind: "nope" }]) expect(normalizeWidgetData(v).kind).toBe("empty");
  });
  it("keeps a good metric and drops what it cannot trust", () => {
    const d = normalizeWidgetData({ kind: "metric", value: 12, unit: "open", delta: { value: -2, good: true }, caption: "tasks", evil: "<script>", title: 5 });
    expect(d).toEqual({ kind: "metric", title: "5", value: 12, unit: "open", caption: "tasks", delta: { value: -2, good: true } });
  });
  it("bounds list items and fixes their fields", () => {
    const items = Array.from({ length: 300 }, (_, i) => ({ title: `T${i}`, tint: i ? "purple" : "warn", time: "x", open: { app: "a" }, action: { id: "a.b.v1" } }));
    const d = normalizeWidgetData({ kind: "list", items: [{ title: "" }, null, ...items] });
    expect(d.items).toHaveLength(LIMITS.items);
    expect(d.items![0]).toEqual({ title: "T0", tint: "warn", open: { app: "a" } });
    expect(d.items![1].tint).toBeUndefined();
  });
  it("a list with no usable items shows its empty text and action", () => {
    const d = normalizeWidgetData({ kind: "list", title: "Due soon", items: [], empty: { text: "Nothing due", action: { id: "x.add.v1", label: "Add" } } });
    expect(d).toMatchObject({ kind: "empty", title: "Due soon", empty: { text: "Nothing due", action: { id: "x.add.v1", label: "Add" } } });
  });
  it("charts: finite numbers only, defaults to a line", () => {
    const d = normalizeWidgetData({ kind: "chart", series: [{ name: "a", points: [["Mon", 1], ["Tue", NaN], [3, 4], "bad", ["Wed"]] }, { name: "b", points: [] }] });
    expect(d.chart).toBe("line");
    expect(d.series).toEqual([{ name: "a", points: [["Mon", 1], [3, 4]] }]);
    expect(normalizeWidgetData({ kind: "chart", series: [] }).kind).toBe("empty");
  });
  it("tables: cells are cut to the column count", () => {
    const d = normalizeWidgetData({ kind: "table", columns: ["a", "b"], rows: [[1, 2, 3], ["x"], "bad"] });
    expect(d.rows).toEqual([[1, 2], ["x"]]);
    expect(normalizeWidgetData({ kind: "table", columns: ["a"], rows: [] }).kind).toBe("empty");
  });
  it("progress never divides by zero", () => {
    expect(normalizeWidgetData({ kind: "progress", progress: { value: 3, max: 0 } }).progress).toEqual({ value: 3, max: 100 });
  });
  it("markdown and empty", () => {
    expect(normalizeWidgetData({ kind: "markdown", markdown: "  " }).kind).toBe("empty");
    expect(normalizeWidgetData({ kind: "markdown", markdown: "# hi" }).markdown).toBe("# hi");
    expect(normalizeWidgetData({ kind: "empty", empty: { text: "All clear" } }).empty).toEqual({ text: "All clear" });
  });
});

describe("privacy marks and glance (AK9)", () => {
  it("keeps boolean private marks and a safe glance, drops junk", () => {
    const d = normalizeWidgetData({ kind: "list", private: true, glance: { text: "3 due", tint: "warn", icon: "bell", x: 1 }, items: [{ title: "A", private: true }, { title: "B", private: "yes" }, { title: "C", private: false }] });
    expect(d.private).toBe(true);
    expect(d.glance).toEqual({ text: "3 due", icon: "bell", tint: "warn" });
    expect(d.items!.map((i) => i.private)).toEqual([true, undefined, false]);
    expect(normalizeWidgetData({ kind: "metric", value: 1, glance: { tint: "nope" } }).glance).toBeUndefined();
  });
});
