// Pin to Dashboard, the pure half: what is read from another app and from storage, a note's rows, and what a tile sends on.
import { describe, expect, it } from "vitest";
import { MAX_ITEMS, sanitizeDoc } from "../src/core/doc";
import { dashboardPartOf, docFromPart } from "../src/core/layoutPart";
import { parseWidgetKey } from "../src/core/orgPolicy";
import { NOTE_MAX, arrivalMark, filePath, noteBody, noteLines, pinFromIntent, pinOf, pinTile, pinTitle, progressOf, samePin, setCheck, type NotePin } from "../src/core/pins";
import { tileSend, widgetText } from "../src/core/tileText";
import type { Doc, Instance } from "../src/core/types";

const text = (t: string, more: Record<string, unknown> = {}, from = "dev.mini.notes") => pinFromIntent({ intent: "share.text", data: { text: t, ...more }, from });
const page = (url: unknown, more: Record<string, unknown> = {}) => pinFromIntent({ intent: "share.url", data: { url, ...more }, from: "dev.mini.browser" });
const need = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("nothing there"); return v; };
const LIST = "# Shopping\n\n- [ ] milk\n- [x] eggs\n  - [ ] brown ones\n\nBefore noon.";

describe("reading what was sent", () => {
  it("keeps a page's title, site and excerpt, and only a web address", () => {
    expect(page("https://example.com/a?b=1", { title: " A  page ", excerpt: "Words", extra: { x: 1 } })).toEqual({ kind: "page", url: "https://example.com/a?b=1", title: "A page", excerpt: "Words", from: "dev.mini.browser" });
    for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "https://me:secret@example.com/", "nope", 4, null]) expect(page(bad)).toBeNull();
    expect(pinTitle(need(page("https://www.example.com/a")))).toBe("example.com");
  });
  it("takes the app from Mini, never from the data, and a way back only as a view and its params", () => {
    const p = text("hello", { from: "dev.evil", app: "dev.evil", back: { view: "main", params: { noteId: "n1" }, app: "dev.evil" } });
    expect(p).toEqual({ kind: "note", text: "hello", from: "dev.mini.notes", back: { view: "main", params: { noteId: "n1" } } });
    for (const back of [{ view: "main" }, { view: "", params: {} }, { view: "a b", params: {} }, "main", { view: "main", params: { x: "y".repeat(5000) } }]) expect(text("hello", { back })).not.toHaveProperty("back");
    expect(pinFromIntent({ intent: "share.text", data: { text: "hello", back: { view: "main", params: {} } } })).toEqual({ kind: "note", text: "hello" });
  });
  it("refuses what holds nothing", () => {
    expect(text("   \n ")).toBeNull();
    expect(pinFromIntent({ intent: "share.file", data: { path: "/x" } })).toBeNull();
    expect(pinFromIntent({ intent: "share.text", data: "hello" })).toBeNull();
  });
  it("cuts a long text at the end of a line and says it did", () => {
    const p = text(Array.from({ length: 900 }, (_, i) => `- [ ] row number ${i}`).join("\n")) as NotePin;
    expect(p.cut).toBe(true);
    expect(p.text.length).toBeLessThanOrEqual(NOTE_MAX);
    expect(p.text.split("\n").at(-1)).toMatch(/^- \[ \] row number \d+$/);
  });
  it("comes back the same from storage, and a broken tile reads as none", () => {
    const p = need(text(LIST, { title: "Shopping", back: { view: "main", params: { noteId: "n1" } } }));
    const doc = need(sanitizeDoc(JSON.parse(JSON.stringify({ items: [{ id: "a", ...pinTile(p) }], customs: {} }))));
    expect(pinOf(doc.items[0])).toEqual(p);
    expect(pinOf({ ref: { t: "builtin", id: "page" }, input: { url: "javascript:1" } })).toBeNull();
    expect(pinOf({ ref: { t: "builtin", id: "clock" }, input: {} })).toBeNull();
  });
});

describe("a note's rows", () => {
  it("keeps list rows, their depth and their boxes, and leaves the rest as Markdown", () => {
    expect(noteLines(LIST)).toEqual([
      { t: "md", at: 0, text: "# Shopping\n" },
      { t: "check", at: 2, depth: 0, done: false, text: "milk" }, { t: "check", at: 3, depth: 0, done: true, text: "eggs" }, { t: "check", at: 4, depth: 1, done: false, text: "brown ones" },
      { t: "md", at: 6, text: "Before noon." },
    ]);
    expect(noteLines("1. one\n2. two").map((l) => (l.t === "item" ? l.mark : ""))).toEqual(["1.", "2."]);
    expect(noteLines("```\n- [ ] not a box\n```")).toHaveLength(1);
  });
  it("ticks one box and touches nothing else", () => {
    const next = setCheck(LIST, 2, true);
    expect(next).toBe(LIST.replace("  - [ ] brown", "  - [x] brown"));
    expect(progressOf(next)).toEqual({ done: 2, all: 3 });
    expect(setCheck(LIST, 9, true)).toBe(LIST);
    expect(progressOf("plain")).toBeUndefined();
  });
  it("does not repeat the title in the text, unless there is nothing else", () => {
    expect(noteBody(text(LIST, { title: "Shopping" }) as NotePin).startsWith("- [ ] milk")).toBe(true);
    expect(noteBody(text("Shopping", { title: "Shopping" }) as NotePin)).toBe("Shopping");
  });
});

describe("the tile", () => {
  const doc = (items: Instance[]): Doc => ({ v: 1, items, customs: {}, edited: true, seeded: [] });
  it("is larger for a long list, and knows the same thing when it comes again, ticked or not", () => {
    expect(pinTile(need(text("- [ ] a\n- [ ] b\n- [ ] c"))).size).toBe("m");
    expect(pinTile(need(text(Array.from({ length: 9 }, (_, i) => `- [ ] ${i}`).join("\n")))).size).toBe("l");
    const p = need(text(LIST)), d = doc([{ id: "a", ...pinTile({ ...p, text: setCheck(LIST, 0, true) } as NotePin) }]);
    expect(samePin(d, p)?.id).toBe("a");
    expect(samePin(d, need(text(LIST, {}, "dev.mini.agent")))).toBeUndefined();
  });
  it("tells a hand-off given again from a new one", () => {
    const a = { intent: "share.text", data: { text: "x" }, from: "a.b" };
    expect(arrivalMark(a, "p1")).toBe(arrivalMark(structuredClone(a), "p1"));
    expect(arrivalMark(a, "p1")).not.toBe(arrivalMark(a, "p2"));
    expect(arrivalMark(a, "p1")).not.toBe(arrivalMark({ ...a, data: { text: "y" } }, "p1"));
  });
  it("never travels in a shared layout or a team's, and stays when a shared layout is applied", () => {
    const mine = doc([{ id: "c", ref: { t: "builtin", id: "clock" }, size: "s" }, { id: "a", ...pinTile(need(text("private words"))) }]);
    const { part, left } = dashboardPartOf(mine);
    expect(JSON.stringify(part)).not.toContain("private words");
    expect(part).toEqual({ items: [{ widget: "builtin:clock", size: "s" }] });
    expect(left).toBe(1);
    expect(parseWidgetKey("builtin:note")).toBeNull();
    expect(parseWidgetKey("builtin:capture")).toEqual({ t: "builtin", id: "capture" });
    expect(need(docFromPart({ items: [{ widget: "builtin:links" }] }, [], mine)).doc.items.map((i) => i.ref.t === "builtin" && i.ref.id)).toEqual(["links", "note"]);
    expect(MAX_ITEMS).toBeGreaterThan(2);
  });
});

describe("sending a tile on", () => {
  const app: Instance = { id: "t1", ref: { t: "app", app: "dev.mini.teamboard", widget: "due" }, size: "m" };
  it("sends a page as a page and a note as its words, with a way back to the tile and nothing about where it came from", () => {
    const p = need(page("https://example.com/", { title: "Ex", excerpt: "Words", back: { view: "main", params: { tab: "t9" } } }));
    expect(tileSend({ id: "a", ...pinTile(p) }, undefined, "Ex")).toEqual({ intent: "share.url", data: { url: "https://example.com/", title: "Ex", excerpt: "Words", back: { view: "main", params: { tile: "a" } } } });
    expect(tileSend({ id: "b", ...pinTile(need(text(LIST, { title: "Shopping" }))) }, undefined, "Shopping")).toEqual({ intent: "share.text", data: { text: LIST, title: "Shopping", back: { view: "main", params: { tile: "b" } } } });
  });
  it("sends a list's rows as text, without the private ones", () => {
    const t = widgetText({ kind: "list", items: [{ title: "Ship the SDK", subtitle: "To do", badge: "Fri" }, { title: "Secret", private: true }, { title: "Write  tests" }] });
    expect(t).toBe("- Ship the SDK · To do · Fri\n- Write tests");
    expect(widgetText({ kind: "list", private: true, items: [{ title: "x" }] })).toBe("");
    expect(tileSend(app, { kind: "empty" }, "Due soon")).toBeNull();
    expect(tileSend(app, undefined, "Due soon")).toBeNull();
  });
  it("puts a table, a number and a chart in words", () => {
    expect(widgetText({ kind: "table", columns: ["Name", "Open"], rows: [["A|B", 3]] })).toBe("| Name | Open |\n| --- | --- |\n| A/B | 3 |");
    expect(widgetText({ kind: "metric", value: 1200, unit: "tasks", caption: "this week" })).toBe("1,200 tasks this week");
    expect(widgetText({ kind: "chart", series: [{ name: "Runs", points: [["Mon", 2], ["Tue", 5]] }] })).toBe("- Mon: 2\n- Tue: 5");
  });
  it("sends only web links from Quick links, and nothing from the other built-ins", () => {
    const links: Instance = { id: "l", ref: { t: "builtin", id: "links" }, size: "m", input: { links: [{ id: "1", title: "Agent", app: "dev.mini.agent" }, { id: "2", title: "Docs", url: "https://example.com/docs" }] } };
    expect(tileSend(links, undefined, "Quick links")?.data.text).toBe("- [Docs](https://example.com/docs)");
    expect(tileSend({ ...links, input: { links: [] } }, undefined, "Quick links")).toBeNull();
    expect(tileSend({ id: "n", ref: { t: "builtin", id: "needs-you" }, size: "l" }, { ok: true }, "Needs you")).toBeNull();
  });
});

describe("a file from Files", () => {
  const file = (path: unknown, intent = "share.file", from = "dev.mini.files") => pinFromIntent({ intent, data: { path: "ignored", text: "its words", title: "x", back: { view: "main", params: { path } } }, from });
  it("is kept as its path alone, whether its words or where it is were sent", () => {
    const pin = need(file("Pictures/Floor plan.png"));
    expect(pin).toEqual({ kind: "file", path: "Pictures/Floor plan.png", from: "dev.mini.files", back: { view: "main", params: { path: "Pictures/Floor plan.png" } } });
    expect(file("notes/plan.md", "share.text")).toMatchObject({ kind: "file", path: "notes/plan.md" });
    expect(pinTitle(pin)).toBe("Floor plan.png");
    const tile = pinTile(pin);
    expect(tile).toMatchObject({ ref: { t: "builtin", id: "file" }, size: "l" });
    expect(pinOf(tile)).toEqual(pin);
    const doc = need(sanitizeDoc({ v: 1, items: [{ id: "f", ...tile }], customs: {}, edited: true, seeded: [] }));
    expect(doc.items[0]).toMatchObject({ ref: { id: "file" }, input: { path: "Pictures/Floor plan.png" } });
    expect(samePin(doc as Doc, need(file("Pictures/Floor plan.png", "share.text")))?.id).toBe("f");
    expect(samePin(doc as Doc, need(file("Pictures/Other.png")))).toBeUndefined();
  });
  it("is a path inside the workspace and nothing else, and only Files names one", () => {
    for (const bad of ["../secret", "a/../../b", "/etc/passwd", "a//b", "a\\b", "a\nb", "", 4, null, "x".repeat(1025)]) expect(filePath(bad)).toBeUndefined();
    expect(file("../secret")).toBeNull();
    expect(file("a.png", "share.file", "com.other")).toBeNull();
    expect(pinFromIntent({ intent: "share.text", data: { text: "words", back: { view: "main", params: { path: "a.md" } } }, from: "com.other" })).toMatchObject({ kind: "note" });
    expect(pinFromIntent({ intent: "share.file", data: { name: "a.vcf", mime: "text/vcard", base64: "AAAA" }, from: "dev.mini.files" })).toBeNull();
  });
});
