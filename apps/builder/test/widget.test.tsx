// @vitest-environment happy-dom
// The widget data check (the host's rules, in words) and the tile simulator.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_ITEMS, checkWidgetData, checkWidgetDef, plainLines, sparkPath, tileModel, widgetDataOk, type WidgetData } from "../src/core/widget";
import { WidgetSimulator, WidgetTile } from "../src/ui/WidgetTile";
import type { RunResult } from "../src/ui/usePreview";

const paths = (v: unknown) => checkWidgetData(v).filter((d) => d.severity === "error").map((d) => d.path);
const text = (v: unknown) => checkWidgetData(v).map((d) => d.message).join(" | ");

describe("checkWidgetData", () => {
  it("accepts what the host's own tests accept", () => {
    for (const ok of [
      { kind: "metric", value: 3, unit: "tasks" },
      { kind: "list", items: [{ title: "A", tint: "warn", open: { app: "dev.mini.notes", params: { id: "n1" } } }] },
      { kind: "chart", chart: "bar", series: [{ name: "runs", points: [["Mon", 2], [2, 3]] }] },
      { kind: "table", columns: ["a"], rows: [["x"], [1]] },
      { kind: "progress", progress: { value: 1, max: 3 } },
      { kind: "empty", empty: { text: "Nothing yet", action: { id: "a.b.v1", label: "Add" } } },
      { kind: "markdown", markdown: "**hi**", footer: { text: "All", open: { app: "x" } } },
    ]) expect(checkWidgetData(ok), JSON.stringify(ok)).toEqual([]);
  });

  it("rejects what the host rejects, naming the field", () => {
    expect(paths({ kind: "metric" })).toEqual(["value"]);
    expect(paths({ kind: "list", items: [{ subtitle: "no title" }] })).toEqual(["items[0].title"]);
    expect(paths({ kind: "list", items: [{ title: "A", tint: "pink" }] })).toEqual(["items[0].tint"]);
    expect(paths({ kind: "list", items: [{ title: "A", action: { id: "x.y.v1" } }] })).toEqual(["items[0].action"]);
    expect(paths({ kind: "chart", series: [{ name: "runs", points: [[1]] }] })).toEqual(["series[0]"]);
    expect(paths({ kind: "empty" })).toEqual(["empty"]);
    expect(paths({ kind: "pie" })).toEqual(["kind"]);
    expect(paths({ kind: "list" })).toEqual(["items"]);
    expect(paths({ kind: "list", items: "nope" })).toEqual(["items"]);
    expect(paths({ kind: "metric", value: 1, footer: {} })).toEqual(["footer"]);
    expect(paths({ kind: "metric", value: 1, footer: { text: "x", open: {} } })).toEqual(["footer.open"]);
    expect(paths({ kind: "metric", value: 1, title: 7 })).toEqual(["title"]);
    expect(paths({ kind: "progress", progress: { value: "1", max: 3 } })).toEqual(["progress"]);
    expect(paths({ kind: "table", columns: ["a"] })).toEqual(["rows"]);
    expect(paths(null)).toEqual([""]);
    expect(paths([])).toEqual([""]);
  });

  it("reports every problem at once, not only the first", () => {
    const d = checkWidgetData({ kind: "list", title: 1, items: [{}, { title: "ok", tint: "pink" }], footer: { text: 2 } });
    expect(d.map((x) => x.path)).toEqual(["title", "items[0].title", "items[1].tint", "footer"]);
  });

  it("explains the kind: required, unknown, and the names people guess", () => {
    expect(text({})).toContain("kind is required");
    expect(text({ kind: "stat", value: 1 })).toContain('Mini has no kind "stat". Use "metric".');
    expect(text({ kind: "pie" })).toContain("metric, list, chart");
  });

  it("limits rows and size like the host", () => {
    const many = Array.from({ length: MAX_ITEMS + 1 }, (_, i) => ({ title: `Row ${i}` }));
    expect(text({ kind: "list", items: many })).toContain("The most is 100");
    expect(paths({ kind: "list", items: many.slice(0, MAX_ITEMS) })).toEqual([]);
    expect(text({ kind: "markdown", markdown: "x".repeat(60 * 1024) })).toContain("over 50 KB");
  });

  it("warns, without failing, about a list with no rows", () => {
    const d = checkWidgetData({ kind: "list", items: [] });
    expect(d).toMatchObject([{ severity: "warn", path: "items" }]);
    expect(widgetDataOk(d)).toBe(true);
  });
});


describe("checkWidgetData: a row's avatar", () => {
  const row = (avatar: unknown) => ({ kind: "list", items: [{ title: "A" }, { title: "B" }, { title: "C", avatar }] });
  const errs = (avatar: unknown) => checkWidgetData(row(avatar)).filter((d) => d.severity === "error").map((d) => d.path);
  it("reports nothing for a full avatar, a seed-only avatar, null and no avatar", () => {
    expect(checkWidgetData(row({ seed: "bot-1", hue: 120, glyph: "R" }))).toEqual([]);
    expect(checkWidgetData(row({ seed: "bot-1" }))).toEqual([]);
    expect(checkWidgetData(row(null))).toEqual([]);
    expect(checkWidgetData(row(undefined))).toEqual([]);
    expect(checkWidgetData(row({ seed: "s", other: 1 }))).toEqual([]);
  });
  it("refuses an avatar that is not an object", () => {
    for (const bad of ["x", 3, true, ["a"]]) expect(errs(bad), JSON.stringify(bad)).toEqual(["items[2].avatar"]);
  });
  it("refuses a seed that is missing, not text, empty or too long, counting characters", () => {
    for (const bad of [{}, { seed: 4 }, { seed: "" }, { seed: null }, { seed: "a".repeat(65) }]) expect(errs(bad), JSON.stringify(bad)).toEqual(["items[2].avatar.seed"]);
    expect(errs({ seed: "a".repeat(64) })).toEqual([]);
    expect(errs({ seed: "😀".repeat(64) })).toEqual([]);
    expect(errs({ seed: "😀".repeat(65) })).toEqual(["items[2].avatar.seed"]);
  });
  it("accepts a hue from 0 to 359 and refuses the rest", () => {
    for (const ok of [0, 359, null]) expect(errs({ seed: "s", hue: ok }), String(ok)).toEqual([]);
    for (const bad of [360, -1, 1.5, "10", NaN]) expect(errs({ seed: "s", hue: bad }), String(bad)).toEqual(["items[2].avatar.hue"]);
  });
  it("refuses a glyph that is not text or is over 16 characters", () => {
    expect(errs({ seed: "s", glyph: 5 })).toEqual(["items[2].avatar.glyph"]);
    expect(errs({ seed: "s", glyph: "a".repeat(17) })).toEqual(["items[2].avatar.glyph"]);
    expect(errs({ seed: "s", glyph: "a".repeat(16) })).toEqual([]);
    expect(errs({ seed: "s", glyph: null })).toEqual([]);
  });
  it("warns, without refusing, when the glyph is more than one character", () => {
    const d = checkWidgetData(row({ seed: "s", glyph: "ab" }));
    expect(d.map((x) => [x.severity, x.path])).toEqual([["warn", "items[2].avatar.glyph"]]);
    expect(d[0]?.message).toContain("first character");
    expect(widgetDataOk(d)).toBe(true);
    expect(checkWidgetData(row({ seed: "s", glyph: "👩‍💻" }))).toEqual([]);
  });
});

describe("checkWidgetDef", () => {
  const w = { id: "a", title: "A", action: "a.b.v1", sizes: ["s", "m"], defaultSize: "s", preview: { kind: "metric", value: 1 } };
  it("passes a complete declaration and flags sizes and previews", () => {
    expect(checkWidgetDef(w)).toEqual([]);
    expect(checkWidgetDef({ ...w, sizes: ["s", "huge"] })[0]).toMatchObject({ severity: "error", path: "sizes" });
    expect(checkWidgetDef({ ...w, defaultSize: "l" })[0]).toMatchObject({ severity: "error", path: "defaultSize" });
    expect(checkWidgetDef({ ...w, preview: undefined })[0]).toMatchObject({ severity: "warn", path: "preview" });
    expect(checkWidgetDef({ ...w, preview: { kind: "metric" } })[0]).toMatchObject({ severity: "error", path: "preview.value" });
    expect(checkWidgetDef({ ...w, preview: { kind: "markdown", markdown: "x".repeat(9000) } }).map((d) => d.message).join()).toContain("larger than 8 KB");
  });
});

describe("tileModel", () => {
  const items = Array.from({ length: 6 }, (_, i) => ({ title: `Item ${i + 1}`, subtitle: "sub" }));
  it("cuts a list to the rows that fit: 3 in sm, 4 in md, and counts the rest", () => {
    expect(tileModel({ kind: "list", items }, "s")).toMatchObject({ kind: "list", hidden: 3, detail: false });
    expect(tileModel({ kind: "list", items }, "s").items).toHaveLength(3);
    expect(tileModel({ kind: "list", items }, "m")).toMatchObject({ hidden: 2, detail: true });
    expect(tileModel({ kind: "list", items, footer: { text: "6 open" } }, "m").footer).toBe("6 open");
  });
  it("draws nothing for data the host would refuse", () => {
    expect(tileModel({ kind: "stat", value: 1 }, "s").kind).toBe("invalid");
    expect(tileModel(undefined, "m").kind).toBe("invalid");
  });
  it("handles empty, progress and markdown", () => {
    expect(tileModel({ kind: "empty", empty: { text: "All clear" } }, "s").emptyText).toBe("All clear");
    expect(tileModel({ kind: "list", items: [] }, "s").emptyText).toBe("Nothing here.");
    expect(tileModel({ kind: "progress", progress: { value: 5, max: 4 } }, "s").percent).toBe(100);
    expect(tileModel({ kind: "progress", progress: { value: 1, max: 0 } }, "s").percent).toBe(0);
    expect(tileModel({ kind: "markdown", markdown: "# Title\n\n- **one**\n- two\n3. three\nfour" }, "s").lines).toEqual(["Title", "one", "two"]);
    expect(plainLines("`code` > quote", 3)).toEqual(["code  quote"]);
    expect(sparkPath([[0, 1], [1, 3]])).toBe("M0.0 26.0 L100.0 2.0");
    expect(sparkPath([[0, 1]])).toBe("");
  });
});

describe("the tile and the simulator", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { render(null, root); root.remove(); });
  const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const seg = (label: string, word: string) => [...root.querySelectorAll(`[aria-label="${label}"] button`)].find((b) => b.textContent === word) as HTMLElement;
  const press = async (label: string, word: string) => { await act(async () => { seg(label, word).click(); }); await settle(); };

  const widgets = [
    { id: "open", title: "Open items", action: "p.open.v1", sizes: ["s", "m"], defaultSize: "m", refreshSec: 90, preview: { kind: "list", items: [{ title: "Sample row" }], footer: { text: "1 open" } } },
    { id: "done", title: "Done", action: "p.done.v1", sizes: ["s"], preview: { kind: "metric", value: 4, unit: "of 9" } },
  ];
  const answers: Record<string, RunResult> = {
    "p.open.v1": { ok: true, output: { kind: "list", title: "Open now", items: [1, 2, 3, 4, 5].map((n) => ({ title: `Live ${n}`, subtitle: `detail ${n}`, badge: "!" , tint: "warn" })), footer: { text: "5 open of 8" } } },
    "p.done.v1": { ok: true, output: { kind: "stat", value: 4 } },
  };
  const mount = async (over: Record<string, RunResult> = {}) => {
    const ran: string[] = [];
    const run = async (a: string) => { ran.push(a); return { ...answers, ...over }[a]!; };
    await act(async () => { render(h(WidgetSimulator, { widgets, run }), root); });
    await settle();
    return ran;
  };

  it("draws the live data as a small tile, named for a screen reader, with a footer", async () => {
    const ran = await mount();
    expect(ran).toEqual(["p.open.v1"]);
    const tile = root.querySelector(".tile")!;
    expect(tile.getAttribute("data-size")).toBe("s");
    expect(tile.getAttribute("aria-label")).toBe("Open now widget, small tile");
    expect([...tile.querySelectorAll(".wl li")].map((l) => l.querySelector(".ell")!.textContent)).toEqual(["Live 1", "Live 2", "Live 3"]);
    expect(tile.textContent).not.toContain("detail 1"); // subtitles need the wider tile
    expect(tile.querySelector(".tile-f")!.textContent).toBe("5 open of 8");
    expect(root.querySelector('[data-tone="ok"]')!.textContent).toContain("Valid widget data");
    expect(root.textContent).toContain("every 90 seconds");
  });

  it("the Small and Medium toggle changes the tile, and says when the widget does not offer a size", async () => {
    await mount();
    expect(seg("Tile size", "Small").getAttribute("aria-checked") ?? seg("Tile size", "Small").getAttribute("aria-pressed") ?? seg("Tile size", "Small").getAttribute("aria-selected")).toBe("true");
    await press("Tile size", "Medium");
    const tile = root.querySelector(".tile")!;
    expect(tile.getAttribute("data-size")).toBe("m");
    expect(tile.querySelectorAll(".wl li")).toHaveLength(4);
    expect(tile.textContent).toContain("detail 1");
    expect(root.querySelector('[data-tone="warn"]')).toBeNull();
    await press("Widget", "Done");
    expect(root.querySelector('[data-tone="warn"]')!.textContent).toContain("does not offer the medium size");
  });

  it("shows clear diagnostics instead of a tile body when the handler returns a bad kind", async () => {
    await mount();
    await press("Widget", "Done");
    expect(root.querySelector(".tile")!.getAttribute("data-kind")).toBe("invalid");
    const issue = root.querySelector('[aria-label="Widget data problems"] .issue.error')!;
    expect(issue.textContent).toContain("kind");
    expect(issue.textContent).toContain('Use "metric"');
    expect(root.querySelector('[data-tone="ok"]')).toBeNull();
  });

  it("Sample feeds the tile from the manifest preview without running the action again", async () => {
    const ran = await mount();
    await press("Widget data", "Sample");
    expect(root.querySelector(".tile")!.textContent).toContain("Sample row");
    expect(root.querySelector(".tile")!.getAttribute("aria-label")).toBe("Open items widget, small tile");
    expect(root.querySelector('[aria-label="Refresh widget"]')).toBeNull();
    expect(ran).toEqual(["p.open.v1"]);
    await press("Widget data", "Live");
    await act(async () => { (root.querySelector('[aria-label="Refresh widget"]') as HTMLElement).click(); });
    await settle();
    expect(ran).toEqual(["p.open.v1", "p.open.v1"]);
  });

  it("announces a handler that throws, and draws the other kinds", async () => {
    await mount({ "p.open.v1": { ok: false, error: { code: "worker_error", message: "boom" } } });
    expect(root.querySelector('[role="alert"]')!.textContent).toBe("p.open.v1 failed: boom");
    expect(root.querySelector(".tile")).toBeNull();

    await act(async () => { render(h(WidgetTile, { title: "T", size: "s", data: { kind: "metric", value: 12, unit: "min", caption: "today" } }), root); });
    expect(root.querySelector(".mv")!.textContent).toBe("12");
    await act(async () => { render(h(WidgetTile, { title: "T", size: "s", data: { kind: "empty", empty: { text: "All clear" } } }), root); });
    expect(root.querySelector(".tile-b")!.textContent).toBe("All clear");
    await act(async () => { render(h(WidgetTile, { title: "T", size: "m", data: { kind: "progress", progress: { value: 1, max: 4, label: "Quarter" } } }), root); });
    expect(root.querySelector("progress")!.getAttribute("aria-label")).toBe("Quarter");
    await act(async () => { render(h(WidgetTile, { title: "T", size: "m", data: { kind: "table", columns: ["a", "b"], rows: [[1, "x"]] } }), root); });
    expect(root.querySelectorAll("th[scope='col']")).toHaveLength(2);
  });

  it("draws a bot avatar for a row that has one, and none for a row that has not", async () => {
    const data = { kind: "list", items: [{ title: "Plain", icon: "bell" }, { title: "Mine", icon: "bell", avatar: { seed: "bot-1", hue: 40, glyph: "ab" } } ] } as WidgetData;
    await act(async () => { render(h(WidgetTile, { title: "T", size: "m", data }), root); });
    const rows = root.querySelectorAll(".wl li");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.querySelector(".mini-bot")).toBeNull();
    expect(rows[1]?.querySelector(".mini-bot")).not.toBeNull();
    expect(rows[1]?.querySelector(".mini-bot")?.textContent).toBe("a");
  });
});
