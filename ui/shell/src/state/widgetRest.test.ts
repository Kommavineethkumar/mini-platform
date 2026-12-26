import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { WidgetData } from "@mini/types";
import { restLine } from "./widgetRest";

const row = (title: string) => ({ title });

describe("the one line of a folded widget", () => {
  it("is the glance where the app gives one, as on the top bar", () => {
    expect(restLine({ kind: "progress", progress: { value: 1, max: 4, label: "3 left today" }, glance: { text: "1 of 4" } })).toBe("1 of 4");
    expect(restLine({ kind: "list", items: [row("a")], value: 3, subtitle: "open", glance: { text: "3 open, 1 overdue" } })).toBe("3 open, 1 overdue");
  });
  it("is made from the card for every kind without one", () => {
    const say = (d: WidgetData) => restLine(d);
    expect(say({ kind: "progress", progress: { value: 2, max: 6, label: "packed" } })).toBe("2 of 6 · packed");
    expect(say({ kind: "list", items: [row("a")], value: 20, subtitle: "tabs" })).toBe("20 tabs");
    expect(say({ kind: "list", items: [row("a")], value: 372, unit: "MB in use" })).toBe("372 MB in use");
    expect(say({ kind: "list", items: [row("a"), row("b")] })).toBe("2 items");
    expect(say({ kind: "list", items: [row("Notes created a note")], value: "" })).toBe("Notes created a note");
    expect(say({ kind: "list", items: [row("Notes created a note")], value: "", subtitle: "1 failed today" })).toBe("1 failed today");
    expect(say({ kind: "metric", value: "$262.10", caption: "of $600", glance: { text: "6 entries today" } })).toBe("$262.10 · of $600");
    expect(say({ kind: "chart", series: [{ name: "Hours", points: [["Mon", 1], ["Tue", 3]] }], unit: "h" })).toBe("3 h · Hours");
    expect(say({ kind: "table", rows: [["a", 1]] })).toBe("1 row");
    expect(say({ kind: "markdown", markdown: "# Hello\nmore" })).toBe("Hello");
    expect(say({ kind: "empty", empty: { text: "No habits yet." } })).toBe("No habits yet.");
  });
  it("has something to say for every widget the apps ship", () => {
    const apps = join(__dirname, "../../../../apps"), without: string[] = [];
    for (const dir of readdirSync(apps)) {
      let widgets: { id: string; preview?: WidgetData }[] = [];
      try { widgets = JSON.parse(readFileSync(join(apps, dir, "manifest.json"), "utf8")).widgets ?? []; } catch { continue; }
      for (const w of widgets) if (w.preview && !restLine(w.preview)) without.push(`${dir}/${w.id}`);
    }
    expect(without).toEqual([]);
  });
});
