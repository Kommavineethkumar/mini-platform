import { describe, expect, it } from "vitest";
import { applyMap, arrayPaths, getPath, listPaths, parsePath, resolve, suggestMap } from "../src/core/mapping";

const notes = { notes: [
  { id: "n1", title: "Weekly plan", text: "ship the sdk", pinned: true, updatedAt: 1730000000000, tags: ["a", "b"] },
  { id: "n2", title: "Groceries", text: "milk, eggs", pinned: false, updatedAt: 1730000100000, tags: [] },
], total: 2, done: 1, "odd key": 7 };

describe("paths", () => {
  it("parses dots, indexes, quoted keys and wildcards", () => {
    expect(parsePath("$")).toEqual([]);
    expect(parsePath("$.a.b[0]['c d'][*].e")).toEqual(["a", "b", 0, "c d", "*", "e"]);
    expect(parsePath("$.a[-1]")).toEqual(["a", -1]);
    expect(parsePath("a.b")).toBeNull();
    expect(parsePath("$.")).toBeNull();
    expect(parsePath("$[abc]")).toBeNull();
    expect(parsePath("$[0")).toBeNull();
  });
  it("reads values", () => {
    expect(getPath(notes, "$.total")).toBe(2);
    expect(getPath(notes, "$.notes[0].title")).toBe("Weekly plan");
    expect(getPath(notes, "$.notes[-1].title")).toBe("Groceries");
    expect(getPath(notes, "$['odd key']")).toBe(7);
    expect(getPath(notes, "$.notes[*].id")).toEqual(["n1", "n2"]);
    expect(getPath(notes, "$.missing.deeper")).toBeUndefined();
    expect(getPath(notes, "$.notes[9]")).toBeUndefined();
    expect(getPath(notes, undefined)).toBeUndefined();
  });
  it("cannot reach into prototypes", () => {
    expect(getPath({}, "$.constructor")).toBeUndefined();
    expect(getPath({ a: 1 }, "$.__proto__")).toBeUndefined();
    expect(getPath([], "$.length")).toBeUndefined();
  });
  it("treats plain text as a literal and interpolates {{ }}", () => {
    expect(resolve(notes, "Pinned notes")).toBe("Pinned notes");
    expect(resolve(notes, "{{$.done}} of {{$.total}}")).toBe("1 of 2");
    expect(resolve(notes, "{{$.nope}}!")).toBe("!");
    expect(resolve(notes, "")).toBeUndefined();
  });
});

describe("applyMap", () => {
  it("metric: value, unit, caption, delta", () => {
    const d = applyMap("metric", { title: "Notes", value: "$.total", unit: "notes", caption: "{{$.done}} done", delta: "$.done" }, notes);
    expect(d).toMatchObject({ kind: "metric", title: "Notes", value: 2, unit: "notes", caption: "1 done", delta: { value: 1, good: true } });
  });
  it("metric: a list counts its items; goodWhen down flips the colour", () => {
    expect(applyMap("metric", { value: "$.notes" }, notes).value).toBe(2);
    expect(applyMap("metric", { value: "$.total", delta: "$.done", goodWhen: "down" }, notes).delta).toEqual({ value: 1, good: false });
    expect(applyMap("metric", { value: "$.nope" }, notes).value).toBe("–");
  });
  it("progress", () => {
    const d = applyMap("progress", { value: "$.done", max: "$.total", label: "{{$.done}} of {{$.total}}" }, notes);
    expect(d.progress).toEqual({ value: 1, max: 2, label: "1 of 2" });
    expect(applyMap("progress", { value: "$.done" }, notes).progress?.max).toBe(100);
  });
  it("list: items with item fields, times, open targets", () => {
    const d = applyMap("list", { title: "Notes", items: "$.notes", item: { id: "$.id", title: "$.title", subtitle: "$.text", time: "$.updatedAt", badge: "$.id", tint: "ok", openApp: "dev.mini.notes", openView: "main", openParams: "$.id" } }, notes);
    expect(d.kind).toBe("list");
    expect(d.items).toHaveLength(2);
    expect(d.items![0]).toMatchObject({ id: "n1", title: "Weekly plan", subtitle: "ship the sdk", time: 1730000000000, open: { app: "dev.mini.notes", view: "main", params: "n1" } });
    expect(d.items![0].tint).toBe("ok");   // a literal that is a known tint works too
    expect(applyMap("list", { items: "$.notes", item: { title: "$.title", tint: "purple" } }, notes).items![0].tint).toBeUndefined();
  });
  it("list: an empty or missing array becomes an empty widget", () => {
    const d = applyMap("list", { items: "$.nothing", item: { title: "$.title" }, emptyText: "No notes" }, notes);
    expect(d).toMatchObject({ kind: "empty", empty: { text: "No notes" } });
  });
  it("list: seconds are turned into ms, and ISO strings parse", () => {
    const d = applyMap("timeline", { items: "$", item: { title: "$.t", time: "$.at" } }, [{ t: "a", at: 1730000000 }, { t: "b", at: "2024-10-27T00:00:00Z" }]);
    expect(d.items![0].time).toBe(1730000000000);
    expect(d.items![1].time).toBe(Date.parse("2024-10-27T00:00:00Z"));
  });
  it("table: columns by path, or the first row's keys", () => {
    const d = applyMap("table", { rows: "$.notes", columns: [{ title: "Title", path: "$.title" }, { title: "Pinned", path: "$.pinned" }] }, notes);
    expect(d.columns).toEqual(["Title", "Pinned"]);
    expect(d.rows![0]).toEqual(["Weekly plan", "true"]);
    const auto = applyMap("table", { rows: "$.notes" }, notes);
    expect(auto.columns).toContain("title");
    expect(auto.rows).toHaveLength(2);
  });
  it("chart: points from x and y paths", () => {
    const days = { days: [{ date: "Mon", n: 3 }, { date: "Tue", n: "5" }, { date: "Wed" }] };
    const d = applyMap("chart", { chart: "bar", series: { path: "$.days", x: "$.date", y: "$.n", name: "Notes" } }, days);
    expect(d.chart).toBe("bar");
    expect(d.series).toEqual([{ name: "Notes", points: [["Mon", 3], ["Tue", 5]] }]);
    expect(applyMap("chart", { series: { path: "$.none", x: "$.a", y: "$.b" } }, days).kind).toBe("empty");
  });
  it("markdown", () => {
    expect(applyMap("markdown", { markdown: "$.notes[0].text" }, notes).markdown).toBe("ship the sdk");
    expect(applyMap("markdown", { markdown: "$.nope" }, notes).kind).toBe("empty");
  });
  it("never throws, whatever the output is", () => {
    for (const out of [null, undefined, 5, "text", [], {}, [[1]], { notes: "x" }]) {
      for (const kind of ["metric", "list", "chart", "table", "markdown", "progress", "timeline", "empty"] as const) {
        expect(() => applyMap(kind, { items: "$.notes", item: { title: "$.title" }, rows: "$", value: "$", series: { path: "$", x: "$", y: "$" } }, out)).not.toThrow();
      }
    }
  });
});

describe("helping with maps", () => {
  it("lists paths for the picker, through the first element of arrays", () => {
    const ps = listPaths(notes);
    expect(ps[0]).toMatchObject({ path: "$", type: "object" });
    expect(ps.map((p) => p.path)).toContain("$.notes[0].title");
    expect(ps.find((p) => p.path === "$.notes")).toMatchObject({ type: "array", count: 2 });
    expect(ps.find((p) => p.path === "$['odd key']")).toBeTruthy();
    expect(listPaths({ a: { b: { c: { d: { e: 1 } } } } }, { maxDepth: 2 }).map((p) => p.path)).toEqual(["$", "$.a", "$.a.b"]);
  });
  it("finds the arrays an items path can use", () => {
    expect(arrayPaths(notes).map((p) => p.path)).toEqual(["$.notes"]);
  });
  it("suggests a map for each template from notes.list.v1's output", () => {
    const list = suggestMap("list", notes);
    expect(list).toMatchObject({ items: "$.notes", item: { title: "$.title", time: "$.updatedAt", id: "$.id" } });
    expect(applyMap("list", list, notes).items).toHaveLength(2);
    const table = suggestMap("table", notes);
    expect(table.rows).toBe("$.notes");
    expect(table.columns!.length).toBeGreaterThan(2);
    const chart = suggestMap("chart", notes);
    expect(chart.series).toMatchObject({ path: "$.notes", y: "$.updatedAt" });
    expect(suggestMap("metric", notes).value).toBe("$.total");
    const prog = suggestMap("progress", notes);
    expect(prog).toMatchObject({ value: "$.done", max: "$.total" });
    expect(applyMap("progress", prog, notes).progress).toMatchObject({ value: 1, max: 2 });
    expect(suggestMap("markdown", { body: "# Hello there, this is long" })).toEqual({ markdown: "$.body" });
    expect(() => suggestMap("list", null)).not.toThrow();
  });
});

describe("keys that need quoting", () => {
  it("a table built from the first row's keys shows the values under a key with a space", () => {
    const d = applyMap("table", { rows: "$.rows" }, { rows: [{ "First name": "Ada", n: 1 }] });
    expect(d.columns).toEqual(["First name", "n"]);
    expect(d.rows).toEqual([["Ada", 1]]);
  });

  it("suggests a path that parses for a key with a space", () => {
    const m = suggestMap("metric", { "open tasks": 4 });
    expect(m.value).toBe("$['open tasks']");
    expect(applyMap("metric", m, { "open tasks": 4 }).value).toBe(4);
  });
});
