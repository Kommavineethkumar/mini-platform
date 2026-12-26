// Finding a widget: what it can do in place, read from its preview, and searching with plain words (state/widgetsFind.ts).
import { describe, expect, it } from "vitest";
import type { WidgetData } from "@mini/types";
import { actsInPlace, inPlace, inPlaceLine, searchWords } from "./widgetsFind";
import { filterGallery, type GalleryWidget } from "./widgetsModel";

const list = (o: Partial<WidgetData>): WidgetData => ({ kind: "list", ...o });
const tick = { id: "x.done", label: "Mark done", icon: "check" };
const w = (key: string, title: string, appName: string, o: Partial<GalleryWidget> = {}): GalleryWidget => ({
  key, appId: key.split("/")[0] ?? "", widget: key.split("/")[1] ?? "", appName, title, description: "", sizes: ["s"], defaultSize: "s", placements: ["sidebar", "dashboard"], availability: "installed", needsInput: false, ...o,
});

describe("what a widget does in place", () => {
  it("says ticking and the box in a few words", () => {
    expect(inPlaceLine(list({ items: [{ title: "A", action: tick }, { title: "B", action: tick }], add: { id: "x.add", label: "Add a task", field: "t" } }))).toBe("Tick off, add a task");
  });
  it("names the buttons, at most three things, and never drops the box", () => {
    const actions = ["Pause", "Add 5 min", "Finish"].map((label) => ({ id: "x", label }));
    expect(inPlaceLine(list({ actions }))).toBe("Pause, add 5 min, finish");
    expect(inPlace(list({ actions, add: { id: "a", label: "Ask the agent", field: "t" } }))).toEqual(["Pause", "Add 5 min", "Ask the agent"]);
  });
  it("does not repeat a sample file's name or a question as if it were what the button does", () => {
    expect(inPlaceLine(list({ actions: [{ id: "x", label: "Keep plan.md" }] }))).toBe("Keep a file");
    expect(inPlaceLine(list({ add: { id: "x", label: "What got done today?", field: "t" } }))).toBe("Write a line");
  });
  it("is empty for a widget that only shows", () => {
    expect([inPlaceLine(list({ items: [{ title: "A" }] })), inPlaceLine(null)]).toEqual(["", ""]);
    expect(actsInPlace({ preview: null })).toBe(false);
  });
});

describe("searching the gallery", () => {
  const next = w("dev.mini.schedule/next", "Up next", "Schedule");
  const tasks = w("dev.mini.teamboard/my-open", "My open tasks", "Board", { preview: list({ items: [{ title: "A", action: tick }] }) });
  const notes = w("dev.mini.notes/recent", "Recent notes", "Notes", { description: "The notes you edited last, next to your tasks" });
  const all = [notes, next, tasks];
  const find = (q: string, ...rest: [("all" | "topbar")?, boolean?]) => filterGallery(all, q, ...rest).map((x) => x.title);
  it("finds a widget by a plain word its app does not use", () => {
    expect(find("calendar")).toEqual(["Up next"]);
    expect(find("my meetings")).toEqual(["Up next"]);
  });
  it("puts a match in the title first, and needs every word", () => {
    expect(find("tasks")).toEqual(["My open tasks", "Recent notes"]);
    expect(find("board tasks")).toEqual(["My open tasks"]);
    expect(find("xylophone")).toEqual([]);
  });
  it("finds a widget by what it does in place, and keeps only those with buttons when asked", () => {
    expect(find("tick")).toEqual(["My open tasks"]);
    expect(find("", "all", true)).toEqual(["My open tasks"]);
    expect(find("", "topbar", true)).toEqual([]);
  });
  it("drops filler words unless nothing else was typed", () => {
    expect([searchWords("  the My tasks "), searchWords("my"), searchWords(" ")]).toEqual([["tasks"], ["my"], []]);
  });
});
