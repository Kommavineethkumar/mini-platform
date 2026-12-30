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
  it("never cuts a long text through an emoji", () => {
    const long = (n: number) => `${"a".repeat(n - 1)}👍👍`;
    const d = normalizeWidgetData({ kind: "list", title: long(200), subtitle: long(300), value: long(80), items: [{ title: long(300), badge: long(40), subtitle: long(400) }] });
    expect(JSON.stringify(d)).not.toContain("\\ud");
    expect(d.items?.[0]).toMatchObject({ title: "a".repeat(299), badge: "a".repeat(39) });
  });
  it("bounds list items and fixes their fields", () => {
    const items = Array.from({ length: 300 }, (_, i) => ({ title: `T${i}`, tint: i ? "purple" : "warn", time: "x", open: { app: "a" }, action: { id: "a.b.v1" } }));
    const d = normalizeWidgetData({ kind: "list", items: [{ title: "" }, null, ...items] });
    expect(d.items).toHaveLength(LIMITS.items);
    expect(d.items![0]).toEqual({ title: "T0", tint: "warn", open: { app: "a" } });
    expect(d.items![1].tint).toBeUndefined();
  });
  it("keeps the widget's own buttons and its box, also when there is nothing to list", () => {
    const go = { id: "a.b.v1", label: "Go", icon: "check", done: "Done", undo: { id: "a.c.v1", input: { id: 1 } } };
    const add = { id: "a.b.v1", label: "Add", field: "title", input: { due: "today" }, evil: 1 };
    const d = normalizeWidgetData({ kind: "list", items: [], actions: [go, { id: "x" }, go, go], add });
    expect(d.actions).toEqual([go, go]);
    const row = (more: unknown) => normalizeWidgetData({ kind: "list", items: [{ title: "A", more }] }).items?.[0]?.more;
    expect(row([go, { id: "x" }, go, go, go, go])).toEqual([go, go, go]);
    expect([row([]), row("x"), row(null)]).toEqual([undefined, undefined, undefined]);
    expect(d.add).toEqual({ id: "a.b.v1", label: "Add", field: "title", input: { due: "today" } });
    expect(normalizeWidgetData({ kind: "metric", value: 1, add: { id: "x", label: "y" } }).add).toBeUndefined();
  });
  it("keeps what a row counts to and the field a typed time or length goes to, one of them", () => {
    const box = (add: Record<string, string | number>) => normalizeWidgetData({ kind: "list", items: [{ title: "A" }], add: { id: "x", label: "Add", field: "text", ...add } }).add;
    expect([box({ when: "when" })?.when, box({ minutes: "minutes" })?.minutes, box({ when: "text" })?.when]).toEqual(["when", "minutes", undefined]);
    expect(box({ day: "day", when: "when" })).toMatchObject({ day: "day" });
    expect(box({ day: "day", when: "when" })).not.toHaveProperty("when");
    expect(normalizeWidgetData({ kind: "list", items: [{ title: "Tea", endsAt: 9 }, { title: "Watch", since: 5 }, { title: "Bad", endsAt: "soon", since: -1 }] }).items).toEqual([{ title: "Tea", endsAt: 9 }, { title: "Watch", since: 5 }, { title: "Bad" }]);
  });
  it("keeps the field a typed day goes to, and the zone of a row that is a clock", () => {
    const box = (day: unknown) => normalizeWidgetData({ kind: "metric", value: 1, add: { id: "a.b.v1", label: "Add", field: "title", day } }).add?.day;
    expect([box("due"), box("title"), box(""), box(7)]).toEqual(["due", undefined, undefined, undefined]);
    expect(normalizeWidgetData({ kind: "list", items: [{ title: "Tokyo", clock: "Asia/Tokyo" }, { title: "Rome", clock: 3 }] }).items).toEqual([{ title: "Tokyo", clock: "Asia/Tokyo" }, { title: "Rome" }]);
  });
  it("keeps what an app says over its rows and its chart, the rows a ring counts, and the day in a row's menu", () => {
    const items = [{ title: "A" }];
    expect(normalizeWidgetData({ kind: "list", items, value: 65, subtitle: "notes" })).toMatchObject({ value: 65 });
    expect(normalizeWidgetData({ kind: "list", items, value: "" })).toMatchObject({ value: "" });
    expect(normalizeWidgetData({ kind: "list", items, value: Number.NaN, unit: 3 })).not.toHaveProperty("value");
    expect(normalizeWidgetData({ kind: "chart", series: [{ name: "a", points: [["Mon", 1], ["Tue", 2]] }], value: 15, unit: "h", caption: "Best on Tuesday" })).toMatchObject({ value: 15, unit: "h", caption: "Best on Tuesday" });
    expect(normalizeWidgetData({ kind: "progress", progress: { value: 1, max: 2 }, items: [...items, "bad"] }).items).toEqual(items);
    const more = (hint: unknown) => normalizeWidgetData({ kind: "list", items: [{ title: "A", more: [{ id: "a.b.v1", label: "Go", hint }] }] }).items?.[0]?.more?.[0]?.hint;
    expect([more("Mon 28 Dec"), more("x".repeat(30)), more(null)]).toEqual(["Mon 28 Dec", "x".repeat(24), undefined]);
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
  it("keeps a strip of days whole, or not at all", () => {
    const days = { text: "2 of the last 3 days", from: "2026-12-22", marks: ["done", "missed", "done"] };
    expect(normalizeWidgetData({ kind: "list", days: { ...days, today: 2 }, items: [{ title: "Read", days }] })).toMatchObject({ days: { ...days, today: 2 }, items: [{ days }] });
    for (const bad of [{ ...days, marks: ["done", "sort of"] }, { ...days, marks: undefined }, { ...days, text: undefined }, { ...days, marks: undefined, bars: [1, "2"] }, "days"]) expect(normalizeWidgetData({ kind: "metric", value: 1, days: bad })).not.toHaveProperty("days");
  });

  describe("a row's avatar", () => {
    const row = (avatar: unknown) => normalizeWidgetData({ kind: "list", items: [{ title: "Ada", avatar }] }).items?.[0];
    it("keeps a good avatar", () => {
      expect(row({ seed: "ada", hue: 120, glyph: "A" })?.avatar).toEqual({ seed: "ada", hue: 120, glyph: "A" });
      expect(row({ seed: "ada" })?.avatar).toEqual({ seed: "ada" });
    });
    it("drops an avatar with no usable seed and keeps the row", () => {
      for (const bad of [null, 5, "ada", [], {}, { seed: "" }, { seed: 7 }, { seed: "x".repeat(65) }]) {
        const r = row(bad);
        expect(r?.title).toBe("Ada");
        expect(r?.avatar).toBeUndefined();
      }
      expect(row({ seed: "x".repeat(64) })?.avatar?.seed).toHaveLength(64);
    });
    it("counts a seed's length the way the host does, in characters", () => {
      // 64 emoji are 128 UTF-16 units; the host lets them through, so the row keeps its face here too.
      expect(row({ seed: "😀".repeat(64) })?.avatar?.seed).toBe("😀".repeat(64));
      expect(row({ seed: "😀".repeat(65) })?.avatar).toBeUndefined();
    });
    it("wraps a hue into 0 to 359 and leaves out one that is not a number", () => {
      expect(row({ seed: "a", hue: 400 })?.avatar?.hue).toBe(40);
      expect(row({ seed: "a", hue: -30 })?.avatar?.hue).toBe(330);
      expect(row({ seed: "a", hue: "red" })?.avatar).toEqual({ seed: "a" });
      expect(row({ seed: "a", hue: Number.NaN })?.avatar).toEqual({ seed: "a" });
    });
    it("cuts a glyph to its first character", () => {
      expect(row({ seed: "a", glyph: "AB" })?.avatar?.glyph).toBe("A");
      expect(row({ seed: "a", glyph: "👩‍🚀x" })?.avatar?.glyph).toBe("👩‍🚀");
    });
    it("never keeps a picture", () => {
      expect(row({ seed: "a", picture: true, src: "data:image/png;base64,AA" })?.avatar).toEqual({ seed: "a" });
    });
  });
});
