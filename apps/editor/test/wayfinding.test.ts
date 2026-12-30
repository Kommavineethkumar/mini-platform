// @vitest-environment happy-dom
// Finding your way in a long file: what a line is inside of, which lines stay at the top, how the path folds, and bookmarks
// that follow their lines, come back and are walked over all the files.
import { history, redo, undo } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, it, vi } from "vitest";
import { type Bookmark, bookmarksKey, BookmarkStore, MAX_NAME, readMarked, stepFrom } from "../src/wayfinding/bookmarks";
import { foldedCrumbs } from "../src/wayfinding/PathBar";
import { besideOf, byIndent, chainAt, keptAt, sectionsOf } from "../src/wayfinding/sections";
import { lineHeightFor, type Spot, spotNear } from "../src/wayfinding/strip";
import { marksNow, sectionsNow, showBookmarks, toggleBookmark, wayfinding } from "../src/wayfinding/wayField";

const JS = "const a = 1;\nclass Cart {\n  add(x) {\n    x();\n  }\n\n  total() {\n    return 1;\n  }\n}\nfunction last() {\n  return 2;\n}\n";
const names = (list: readonly { name: string }[], at: readonly number[]) => at.map((i) => list[i]?.name);
const lineStart = (text: string, n: number) => text.split("\n").slice(0, n - 1).join("\n").length + (n > 1 ? 1 : 0);
const tree = (doc: string) => javascript().language.parser.parse(doc);
const js = { indent: { tabs: false, size: 2 }, lang: "javascript" } as const;

it("tells what a line is inside of, the outermost first", () => {
  const list = sectionsOf(JS, "cart.js", tree(JS), js), on = (n: number) => names(list, chainAt(list, lineStart(JS, n)));
  expect(on(1)).toEqual([]);
  expect(on(4)).toEqual(["Cart", "add"]);
  expect(on(6)).toEqual(["Cart"]);
  expect(on(8)).toEqual(["Cart", "total"]);
  expect(on(12)).toEqual(["last"]);
  expect(names(list, besideOf(list, chainAt(list, lineStart(JS, 4)).at(-1) ?? -1))).toEqual(["add", "total"]);
  expect(names(list, besideOf(list, -1))).toEqual(["Cart", "last"]);
});

it("a heading goes on to the next one as high, and a sign in a code block is no heading", () => {
  const md = "# One\ntext\n## Two\n```\n# no\n```\nmore\n## Three\n# Four\nend\n", list = sectionsOf(md, "a.md", null, { indent: { tabs: false, size: 2 }, lang: "markdown" });
  const on = (n: number) => names(list, chainAt(list, lineStart(md, n)));
  expect(list.map((s) => s.name)).toEqual(["One", "Two", "Three", "Four"]);
  expect([on(2), on(7), on(8), on(10)]).toEqual([["One"], ["One", "Two"], ["One", "Three"], ["Four"]]);
});

it("reads a language without a grammar here by its indents", () => {
  const java = "public class Cart {\n    public int total(int a) {\n        if (a) {\n            b();\n        }\n        return a;\n    }\n}\n", list = byIndent(java, 4);
  expect(names(list, chainAt(list, lineStart(java, 4)))).toEqual(["Cart", "total"]);
});

it("keeps the opening lines at the top, and the one that ends is pushed out by its own end", () => {
  const list = sectionsOf(JS, "cart.js", tree(JS), js), line = (pos: number) => JS.slice(0, pos).split("\n").length, H = 20;
  const where = { at: (y: number) => lineStart(JS, Math.min(14, Math.floor(y / H) + 1)), top: (p: number) => (line(p) - 1) * H, bottom: (p: number) => line(p) * H };
  const kept = (y: number) => keptAt(list, y, H, 4, where).map((k) => [list[k.at]?.name, k.push]);
  expect(kept(0)).toEqual([]);
  expect(kept(H * 1.5)).toEqual([["Cart", 0], ["add", 0]]);
  expect(kept(H * 3.5)).toEqual([["Cart", 0], ["add", -10]]);
  expect(kept(H * 13)).toEqual([]);
});

it("folds the middle of a long path first and the way inside the file last", () => {
  const dir = (label: string) => ({ key: label, label, part: "dir" as const, to: { what: "folder" as const, dir: label, next: "" } }), sec = (label: string) => ({ key: label, label, part: "section" as const, to: { what: "sections" as const, up: null } });
  const all = [dir("a"), dir("b"), dir("c"), dir("d"), { ...dir("f.ts"), part: "file" as const }, sec("Cart"), sec("add"), sec("inner")];
  const said = (n: number) => foldedCrumbs(all, n).map((c) => (c.folded ? `…${c.folded.join("")}` : c.label));
  expect(said(0)).toEqual(["a", "b", "c", "d", "f.ts", "Cart", "add", "inner"]);
  expect(said(1)).toEqual(["a", "…bc", "d", "f.ts", "Cart", "add", "inner"]);
  expect(said(2)).toEqual(["…abcd", "f.ts", "Cart", "add", "inner"]);
  expect(said(3)).toEqual(["…abcd", "f.ts", "…Cartadd", "inner"]);
  expect(said(5)).toEqual(["inner"]);
  expect(foldedCrumbs(all.slice(0, 5), 5).map((c) => c.label)).toEqual(["f.ts"]);
});

it("a press on the overview means the nearest mark, a bookmark before what it lies on", () => {
  const spots: Spot[] = [{ kind: "changed", line: 10, to: 12 }, { kind: "bookmark", line: 11, to: 11 }, { kind: "found", line: 50, to: 50 }];
  expect(lineHeightFor(1000, 500)).toBe(0.5);
  expect(spotNear(spots, 21, 2)?.kind).toBe("bookmark");
  expect(spotNear(spots, 100, 2)?.kind).toBe("found");
  expect(spotNear(spots, 60, 2)).toBeNull();
});

const views: EditorView[] = [];
afterEach(() => { for (const v of views.splice(0)) v.destroy(); vi.useRealTimers(); });
const open = (doc = "one\ntwo\nthree\nfour\nfive") => {
  const onMarks = vi.fn(), v = new EditorView({ parent: document.body, state: EditorState.create({ doc, extensions: [history(), wayfinding({ name: () => "a.txt", saved: () => undefined, onPlace: () => {}, onMarks, onToggle: () => {} }, { keep: true, overview: true })] }) });
  views.push(v);
  return { v, onMarks, on: () => marksNow(v.state).map((m) => `${m.line} ${m.text}`), edit: (from: number, to: number, insert = "") => v.dispatch({ changes: { from, to, insert } }), line: (n: number) => v.state.doc.line(n) };
};

it("a bookmark stays with its line while text comes and goes around it", () => {
  const { v, on, edit, line, onMarks } = open();
  expect(toggleBookmark(v, line(3).from + 2)).toBe(true);
  edit(0, 0, "zero\n"); expect(on()).toEqual(["4 three"]);
  edit(line(4).from, line(4).from, "\n"); expect(on()).toEqual(["5 three"]); // Enter at its start: it goes on with the words
  edit(line(5).to, line(5).to, "\nafter"); expect(on()).toEqual(["5 three"]);
  edit(line(5).from, line(5).to, "THREE"); expect(on()).toEqual(["5 THREE"]); // written over
  edit(line(4).from - 1, line(5).from); expect(on()).toEqual(["3 twoTHREE"]); // joined to the line above
  expect(onMarks).toHaveBeenCalled();
  expect(toggleBookmark(v, line(3).from)).toBe(false);
  expect(on()).toEqual([]);
});

it("goes with a deleted line, comes back with undo, and finds its line in a text written anew", () => {
  const { v, on, edit, line } = open();
  toggleBookmark(v, line(3).from);
  edit(line(3).from, line(4).from); expect(on()).toEqual([]);
  undo(v); expect(on()).toEqual(["3 three"]);
  redo(v); expect(on()).toEqual([]);
  undo(v);
  edit(0, v.state.doc.length, "new\none\ntwo\nthree\nfour"); expect(on()).toEqual(["4 three"]); // formatted, or read again from disk
});

it("stays in a table that is set in line with a row more, and in lines that are all written anew", () => {
  const { v, on, edit, line } = open("# Costs\n| What | Price |\n| --- | ---: |\n| Hotel | 310 |\n\nend");
  toggleBookmark(v, line(4).from);
  edit(line(2).from, line(4).to, "| What  | Price |\n| ----- | ----: |\n| Hotel |   310 |\n|       |       |"); expect(on()).toEqual(["4 | Hotel |   310 |"]);
  edit(line(2).from, line(5).to, "a\nb\nc\nd"); expect(on()).toEqual(["4 c"]);
  edit(line(2).from, line(5).to, "one line"); expect(on()).toEqual([]);
});

it("puts bookmarks in without saying that they changed, and reads the sections", () => {
  const { v, on, onMarks } = open("# One\na\n# Two\nb");
  showBookmarks(v, [{ id: "a", line: 2 }, { id: "b", line: 99, name: "end" }]);
  expect(on()).toEqual(["2 a", "4 b"]);
  expect(onMarks).not.toHaveBeenCalled();
  expect(Array.isArray(sectionsNow(v.state))).toBe(true);
});

const host = () => {
  const data = new Map<string, unknown>();
  return { data, get: vi.fn(async (k: string) => data.get(k)), set: vi.fn(async (k: string, v: unknown) => { data.set(k, v); }), compareExchange: vi.fn(async (k: string, was: unknown, next: unknown) => { if (JSON.stringify(data.get(k)) !== JSON.stringify(was)) return false; data.set(k, next); return true; }) };
};
const mark = (line: number, name?: string): Bookmark => ({ id: `m${line}`, line, ...(name ? { name } : {}) });
const store = async (kv: ReturnType<typeof host>, ws = "w") => { const s = new BookmarkStore(kv); await s.ready(ws); return s; };

it("keeps bookmarks per workspace, and two Editors keep each other's", async () => {
  const kv = host(), one = await store(kv), two = await store(kv);
  one.put("a.ts", [mark(9), mark(2, "start")]); two.put("b.ts", [mark(4)]);
  await Promise.all([one.flush(), two.flush()]);
  const again = await store(kv);
  expect(again.all().map((f) => [f.path, f.marks.map((m) => m.line)])).toEqual([["a.ts", [2, 9]], ["b.ts", [4]]]);
  expect((await store(kv, "other")).count()).toBe(0);
  one.put("a.ts", []); await one.flush();
  expect((await store(kv)).all().map((f) => f.path)).toEqual(["b.ts"]);
});

it("follows a renamed folder, stores nothing for a draft until it is a file, or when it may not", async () => {
  const kv = host(), s = await store(kv);
  s.put("src/a.ts", [mark(3)]); s.put("draft:1", [mark(1)]);
  s.renamed("src", "lib"); await s.flush();
  expect(readMarked(kv.data.get(bookmarksKey("w"))).map((f) => f.path)).toEqual(["lib/a.ts"]);
  s.moved((p) => (p === "draft:1" ? "note.md" : null)); await s.flush();
  expect(readMarked(kv.data.get(bookmarksKey("w"))).map((f) => f.path).sort()).toEqual(["lib/a.ts", "note.md"]);
  s.put("lib/a.ts", [mark(8)], false); await s.flush();
  expect(s.of("lib/a.ts")[0]?.line).toBe(8);
  expect(readMarked(kv.data.get(bookmarksKey("w"))).find((f) => f.path === "lib/a.ts")?.marks[0]?.line).toBe(3);
});

it("reads what was stored defensively", () => {
  expect(readMarked("x")).toEqual([]);
  expect(readMarked([null, { path: "a", marks: [{ line: 0 }, { line: "2" }, {}] }, { path: "b", marks: [{ id: "q", line: 2, name: ` ${"n".repeat(200)}`, hash: 7 }, { line: 2 }], at: "x" }])).toEqual([{ path: "b", marks: [{ id: "q", line: 2, name: "n".repeat(MAX_NAME) }], at: 0 }]);
});

it("walks the bookmarks of the file, then of the next one, and around", () => {
  const files = [{ path: "a", at: 0, marks: [mark(2), mark(9)] }, { path: "c", at: 0, marks: [mark(5)] }], to = (path: string | null, line: number, dir: 1 | -1) => { const n = stepFrom(files, { path, line }, dir); return n && `${n.path}${n.mark.line}`; };
  expect([to("a", 1, 1), to("a", 2, 1), to("a", 9, 1), to("c", 5, 1)]).toEqual(["a2", "a9", "c5", "a2"]);
  expect([to("c", 5, -1), to("a", 9, -1), to("a", 2, -1)]).toEqual(["a9", "a2", "c5"]);
  expect([to("b", 3, 1), to("b", 3, -1), to(null, 0, 1)]).toEqual(["c5", "a9", "a2"]);
  expect(stepFrom([], { path: "a", line: 1 }, 1)).toBeNull();
});

it("only publishes the newest mounted buffer placement, and retries an untold same-buffer place", () => {
  vi.useFakeTimers();
  const requests: (() => unknown)[] = [], queued: (() => void)[] = [], said: string[][] = [];
  const original = EditorView.prototype.requestMeasure;
  const measure = vi.spyOn(EditorView.prototype, "requestMeasure").mockImplementation(function (this: EditorView, request) {
    // keep/overview are off; hold the placer's read-only keyed measure while other view work runs normally.
    if (request?.key && request.read && !request.write) { requests.push(() => request.read(this)); return; }
    original.call(this, request);
  });
  const read = () => {
    const last = requests.at(-1);
    expect(last).toBeTruthy();
    requests.length = 0;
    const hold = vi.spyOn(globalThis, "queueMicrotask").mockImplementation(fn => { queued.push(fn); });
    try {
      if (!last) throw new Error("Expected a pending measure");
      last();
    } finally { hold.mockRestore(); }
  };
  const drain = () => { for (const fn of queued.splice(0)) fn(); };
  const make = (heading: string) => EditorState.create({
    doc: `# ${heading}\nText\n`,
    extensions: wayfinding({ name: () => "fixture.md", saved: () => undefined, onPlace: p => { said.push(names(p.list, p.chain) as string[]); }, onMarks: () => {}, onToggle: () => {} }, { keep: false, overview: false }),
  });
  const v = new EditorView({ parent: document.body, state: make("Alpha") });
  views.push(v);
  try {
    vi.advanceTimersByTime(0);
    read(); // Alpha measured, publication held
    expect(queued).toHaveLength(1);
    v.setState(make("Beta")); // same live view, different buffer
    vi.advanceTimersByTime(0);
    read();
    drain();
    expect(said).toEqual([["Beta"]]);

    // An ordinary current place still publishes; if its state changes before the held callback,
    // it must not be remembered as told until the remeasure accepts it.
    v.setState(make("Gamma"));
    vi.advanceTimersByTime(0);
    read();
    v.dispatch({ selection: { anchor: 2 } });
    drain();
    expect(said).toEqual([["Beta"]]);
    read();
    drain();
    expect(said).toEqual([["Beta"], ["Gamma"]]);
    v.dispatch({ selection: { anchor: 3 } });
    read();
    drain();
    expect(said).toEqual([["Beta"], ["Gamma"]]); // same place dedup

    v.setState(make("Retired"));
    vi.advanceTimersByTime(0);
    read();
    v.setState(EditorState.create({ doc: "" })); // text field gone (picture/close analogue)
    drain();
    expect(said).toEqual([["Beta"], ["Gamma"]]);
  } finally {
    measure.mockRestore();
  }
});
