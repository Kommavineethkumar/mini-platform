import { describe, expect, it } from "vitest";
import { createSurfaceStore } from "./store";
import { surfaceBlocks } from "./slides";
import type { ComponentDef, JsonObject } from "./types";

const blocks = (components: ComponentDef[], dataModel: JsonObject = {}) => {
  const store = createSurfaceStore(), r = store.apply({ version: "1.0", createSurface: { surfaceId: "s", components, dataModel } });
  if (!r.ok) throw new Error(r.errors.join("\n"));
  const now = store.get("s");
  if (!now) throw new Error("no surface");
  return surfaceBlocks(now);
};

describe("surfaceBlocks", () => {
  it("says what the surface shows, in reading order, and leaves the buttons out", () => {
    expect(blocks([
      { id: "root", component: "Column", children: ["h", "t", "p", "d", "b"] },
      { id: "h", component: "Heading", text: "Your week", level: 1 },
      { id: "t", component: "Text", text: "Two\nlines", variant: "muted" },
      { id: "p", component: "Progress", value: 3, max: 4, label: "Done" },
      { id: "d", component: "Divider" },
      { id: "b", component: "Button", label: "Go", action: { event: { name: "go" } } },
    ])).toEqual([
      { kind: "heading", text: "Your week", level: 1 },
      { kind: "text", quiet: true, paragraphs: [{ runs: [{ text: "Two" }] }, { runs: [{ text: "lines" }] }] },
      { kind: "bar", share: 0.75, label: "Done" },
      { kind: "rule" },
    ]);
  });

  it("keeps figures that stand side by side together, each in its card", () => {
    expect(blocks([
      { id: "root", component: "Row", children: ["a", "b"] },
      { id: "a", component: "Card", child: "m1" }, { id: "b", component: "Card", child: "m2" },
      { id: "m1", component: "Metric", value: "14", label: "meetings" }, { id: "m2", component: "Metric", value: "6.5", unit: "h" },
    ])).toEqual([{ kind: "numbers", items: [{ value: "14", label: "meetings" }, { value: "6.5 h" }] }]);
  });

  it("reads tables and lists from the data, as text", () => {
    expect(blocks([
      { id: "root", component: "Column", children: ["t", "l"] },
      { id: "t", component: "Table", columns: [{ key: "n", title: "Name" }, { key: "c", title: "Cost", align: "right" }], rows: { "@path": "/rows" } },
      { id: "l", component: "List", items: ["One", { title: "Two", sub: "more", meta: "Friday" }] },
    ], { rows: [{ n: "Desk", c: "$200" }] })).toEqual([
      { kind: "table", head: ["Name", "Cost"], align: [undefined, "right"], rows: [["Desk", "$200"]] },
      { kind: "text", paragraphs: [{ bullet: true, runs: [{ text: "One" }] }, { bullet: true, runs: [{ text: "Two", bold: true }, { text: "  more" }, { text: "  Friday" }] }] },
    ]);
  });

  it("carries what the person filled in, and nothing for a field left empty", () => {
    expect(blocks([
      { id: "root", component: "Column", children: ["n", "e", "s", "c"] },
      { id: "n", component: "TextField", label: "Name", value: { "@path": "/name" } },
      { id: "e", component: "TextField", label: "Note", value: { "@path": "/note" } },
      { id: "s", component: "Select", label: "Day", value: { "@path": "/day" }, options: [{ value: "f", label: "Friday" }] },
      { id: "c", component: "Checkbox", label: "Remind me", value: { "@path": "/on" } },
    ], { name: "Ana", note: "", day: "f", on: true })).toEqual([
      { kind: "text", paragraphs: [{ runs: [{ text: "Name: ", bold: true }, { text: "Ana" }] }] },
      { kind: "text", paragraphs: [{ runs: [{ text: "Day: ", bold: true }, { text: "Friday" }] }] },
      { kind: "text", paragraphs: [{ runs: [{ text: "☑ Remind me" }] }] },
    ]);
  });
});
