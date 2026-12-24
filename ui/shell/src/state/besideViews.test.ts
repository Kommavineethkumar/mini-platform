// @vitest-environment happy-dom
// What sits beside the Agent's view: a pure listing over the layout, the visible frames, the Browser's toolbar states and the
// open notes the Notes views reported. The shell answers only the Agent, only about views on screen, with no text.
import { describe, expect, it } from "vitest";
import { BESIDE_MAX, answerBeside, besideItems, besideNoteOf, besideNotes, besideWorldNow, forgetGone, itemBeside, noteBeside, viewsBeside, type BesideWorld } from "./besideViews";
import type { BesideItem } from "@mini/sdk/besideItem";
import { layout } from "./store";
import type { ViewItem } from "./layout";

const BROWSER = "dev.mini.browser", NOTES = "dev.mini.notes", AGENT = "dev.mini.agent";
const item = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const tb = (over: Record<string, unknown> = {}) => ({ tabId: "t1", url: "https://example.com/pricing", title: "Pricing plan", web: true, private: false, text: "example.com", ...over });
const world = (over: Partial<BesideWorld> = {}): BesideWorld => ({
  items: [item("a", AGENT), item("b", BROWSER), item("n", NOTES)],
  visible: new Set(["a", "b", "n"]),
  toolbars: { b: tb() },
  notes: new Map([["n", { id: "note1", title: "Quarterly plan" }]]),
  opened: new Map(),
  ...over,
});

describe("viewsBeside", () => {
  it("lists the page and the note in on-screen order, never the asker", () => {
    expect(viewsBeside("a", world())).toEqual([
      { kind: "page", itemId: "b", tabId: "t1", title: "Pricing plan", host: "example.com" },
      { kind: "note", itemId: "n", noteId: "note1", title: "Quarterly plan" },
    ]);
  });
  it("lists the dock after the columns", () => {
    const w = world({ items: [item("a", AGENT), item("b", BROWSER), item("d", NOTES, "dock")], visible: new Set(["a", "b", "d"]), notes: new Map([["d", { id: "n9", title: "Dock note" }]]) });
    expect(viewsBeside("a", w).map((v) => v.itemId)).toEqual(["b", "d"]);
  });
  it("skips a view that is not on screen", () => {
    expect(viewsBeside("a", world({ visible: new Set(["a", "n"]) })).map((v) => v.itemId)).toEqual(["n"]);
  });
  it("skips private pages, built-in pages and pages without a tab", () => {
    expect(viewsBeside("a", world({ toolbars: { b: tb({ private: true }) } })).map((v) => v.kind)).toEqual(["note"]);
    expect(viewsBeside("a", world({ toolbars: { b: tb({ web: false }) } })).map((v) => v.kind)).toEqual(["note"]);
    expect(viewsBeside("a", world({ toolbars: { b: tb({ tabId: null }) } })).map((v) => v.kind)).toEqual(["note"]);
    expect(viewsBeside("a", world({ toolbars: { b: tb({ tabId: undefined }) } })).map((v) => v.kind)).toEqual(["note"]);
  });
  it("names a page by its host when it has no title, and skips one with no readable address", () => {
    expect(viewsBeside("a", world({ toolbars: { b: tb({ title: undefined }) } }))[0]).toMatchObject({ title: "example.com" });
    expect(viewsBeside("a", world({ toolbars: { b: tb({ url: "not a url" }) } })).map((v) => v.kind)).toEqual(["note"]);
  });
  it("skips a Notes view with no open note, and any other app", () => {
    expect(viewsBeside("a", world({ notes: new Map() })).map((v) => v.kind)).toEqual(["page"]);
    expect(viewsBeside("a", world({ items: [item("a", AGENT), item("x", "dev.mini.editor")], visible: new Set(["a", "x"]) }))).toEqual([]);
  });
  it("dedupes the same note open in two panes, and caps the list", () => {
    const items = [item("a", AGENT), item("n1", NOTES), item("n2", NOTES)];
    const dup = world({ items, visible: new Set(["a", "n1", "n2"]), notes: new Map([["n1", { id: "same", title: "T" }], ["n2", { id: "same", title: "T" }]]) });
    expect(viewsBeside("a", dup)).toHaveLength(1);
    const many = Array.from({ length: BESIDE_MAX + 3 }, (_, i) => item(`n${i}`, NOTES));
    const w = world({ items: [item("a", AGENT), ...many], visible: new Set(["a", ...many.map((m) => m.id)]), notes: new Map(many.map((m, i) => [m.id, { id: `id${i}`, title: `T${i}` }])) });
    expect(viewsBeside("a", w)).toHaveLength(BESIDE_MAX);
  });
});

describe("besideNoteOf", () => {
  it("keeps a clean id and a one-line, bounded title", () => {
    expect(besideNoteOf({ id: "n1", title: "  Line one\nline two  " })).toEqual({ id: "n1", title: "Line one line two" });
    expect(besideNoteOf({ id: "n1", title: "x".repeat(500) })?.title).toHaveLength(120);
  });
  it("names an untitled note plainly", () => {
    expect(besideNoteOf({ id: "n1", title: "   " })).toEqual({ id: "n1", title: "Untitled note" });
  });
  it("is none for no note", () => { expect(besideNoteOf(null)).toBeNull(); });
});

describe("answerBeside", () => {
  it("answers only the Agent, and only from a view on screen", () => {
    expect(answerBeside({ appId: AGENT, itemId: "a" }, world())).toHaveLength(2);
    expect(answerBeside({ appId: NOTES, itemId: "n" }, world())).toEqual([]);
    expect(answerBeside({ appId: BROWSER, itemId: "b" }, world())).toEqual([]);
    expect(answerBeside({ appId: AGENT, itemId: "a" }, world({ visible: new Set(["b", "n"]) }))).toEqual([]);
    // a view the layout no longer holds (a parked one) is not beside anything
    expect(answerBeside({ appId: AGENT, itemId: "a" }, world({ items: [item("b", BROWSER)], visible: new Set(["a", "b"]) }))).toEqual([]);
  });
  it("carries ids, titles and a host, nothing else", () => {
    for (const v of answerBeside({ appId: AGENT, itemId: "a" }, world())) expect(Object.keys(v).sort()).toEqual(v.kind === "page" ? ["host", "itemId", "kind", "tabId", "title"] : ["itemId", "kind", "noteId", "title"]);
  });
});

describe("what the shell keeps", () => {
  it("keeps a Notes view's open note, replaces it, and drops it when the view reports none", () => {
    noteBeside({ appId: NOTES, itemId: "n" }, { note: { id: "n1", title: "One" } });
    noteBeside({ appId: NOTES, itemId: "n" }, { note: { id: "n2", title: "Two" } });
    expect(besideNotes.value.get("n")).toEqual({ id: "n2", title: "Two" });
    noteBeside({ appId: NOTES, itemId: "n" }, { note: null });
    expect(besideNotes.value.has("n")).toBe(false);
  });
  it("hears only Notes", () => {
    noteBeside({ appId: BROWSER, itemId: "x" }, { note: { id: "n1", title: "One" } });
    expect(besideNotes.value.has("x")).toBe(false);
  });
  it("reads the layout in on-screen order: columns, then the dock, then the side panel", () => {
    layout.value = { mode: 2, items: [item("s", AGENT, "sidebar-panel"), item("d", NOTES, "dock"), item("a", AGENT), item("b", BROWSER)] };
    expect(besideWorldNow().items.map((i) => i.id)).toEqual(["a", "b", "d", "s"]);
  });
});

describe("a thing another app has open", () => {
  const BOARD = "dev.mini.teamboard", EDITOR = "dev.mini.editor", READER = "dev.mini.reader";
  const task = { kind: "task", id: "t_1", title: "Call the plumber" } as const, file = { kind: "file", path: "notes/plan.md" } as const;
  const opened = (over: Partial<BesideWorld> = {}) => world({
    items: [item("a", AGENT), item("t", BOARD), item("e", EDITOR), item("n", NOTES)], visible: new Set(["a", "t", "e", "n"]), opened: new Map<string, BesideItem>([["t", task], ["e", file]]), ...over,
  });

  it("is listed where its view stands, by its title or its file's name", () => {
    expect(viewsBeside("a", opened())).toEqual([
      { kind: "item", itemId: "t", title: "Call the plumber", item: task },
      { kind: "item", itemId: "e", title: "plan.md", item: file },
      { kind: "note", itemId: "n", noteId: "note1", title: "Quarterly plan" },
    ]);
  });
  it("is told to the Agent alone, and only while its view is on screen", () => {
    expect(answerBeside({ appId: BOARD, itemId: "t" }, opened())).toEqual([]);
    expect(answerBeside({ appId: AGENT, itemId: "a" }, opened({ visible: new Set(["a", "e"]) })).map((v) => v.itemId)).toEqual(["e"]);
  });
  it("is listed once when two views have it open, and only for a view of the app it opens in", () => {
    const two = opened({ items: [item("a", AGENT), item("t", BOARD), item("t2", BOARD), item("x", READER)], visible: new Set(["a", "t", "t2", "x"]), opened: new Map<string, BesideItem>([["t", task], ["t2", task], ["x", task]]) });
    expect(viewsBeside("a", two).map((v) => v.itemId)).toEqual(["t"]);
  });
  it("is kept until the view says another, says none, or speaks of a thing that is not its own", () => {
    itemBeside({ appId: BOARD, itemId: "t" }, { item: task });
    expect(besideItems.value.get("t")).toEqual(task);
    itemBeside({ appId: BOARD, itemId: "t" }, { item: file });
    expect(besideItems.value.has("t")).toBe(false);
    itemBeside({ appId: BOARD, itemId: "t" }, { item: task });
    itemBeside({ appId: BOARD, itemId: "t" }, { item: null });
    expect(besideItems.value.has("t")).toBe(false);
  });
  it("is forgotten when its view is gone", () => {
    itemBeside({ appId: BOARD, itemId: "t" }, { item: task });
    itemBeside({ appId: EDITOR, itemId: "e" }, { item: file });
    forgetGone(new Set(["e"]));
    expect([...besideItems.value.keys()]).toEqual(["e"]);
    layout.value = { mode: 1, items: [item("a", AGENT)] };
    expect(besideItems.value.size).toBe(0);
  });
});
