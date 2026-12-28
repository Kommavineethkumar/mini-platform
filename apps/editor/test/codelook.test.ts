// @vitest-environment happy-dom
// How code looks: every theme reads well on its own ground, what is kept is read back defensively, and focus reading knows the part.
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, expect, it } from "vitest";
import { colours, contrast, isOwn, LOOK, type Palette, readLook, THEMES, varsOf } from "../src/codelook/model";
import { partAt, reading, setReading } from "../src/codelook/reading";
import { type Section, sectionsOf } from "../src/wayfinding/sections";

it("every theme has a light and a dark, each word 4.5 to 1 or better on its ground, and Clear 7 to 1", () => {
  const low: string[] = [];
  for (const t of THEMES) for (const [look, p] of [["light", t.light], ["dark", t.dark]] as [string, Palette | null][]) {
    if (!p) { expect(t.id).toBe("mini"); continue; }
    for (const [part, c] of Object.entries(p)) if (part !== "ground" && contrast(c, p.ground) < (t.id === "clear" ? 7 : 4.5)) low.push(`${t.id} ${look} ${part} ${contrast(c, p.ground).toFixed(2)}`);
  }
  expect(low).toEqual([]);
  expect(contrast("#000000", "#ffffff")).toBeCloseTo(21);
});

it("wears only what is not Mini's own", () => {
  expect(varsOf(LOOK, true)).toEqual({});
  expect(isOwn(LOOK)).toBe(false);
  expect(varsOf({ theme: "sea", size: 14, lines: 1.5, font: "system" }, false)).toMatchObject({ "--code-word": "#0b5cad", "--ed-surface": "#f7fafc", "--code-size": "14px", "--code-lines": "1.5" });
  expect(colours(null)["--code-word"]).toBe("initial");
});

it("reads what was kept defensively", () => {
  expect(readLook(null)).toEqual(LOOK);
  expect(readLook({ theme: "x", size: 900, lines: "2", font: 1 })).toEqual(LOOK);
  expect(readLook({ theme: "dusk", size: 14.26, lines: 1.8000000000000003, font: "plain" })).toEqual({ theme: "dusk", size: 14.5, lines: 1.8, font: "plain" });
});

const views: EditorView[] = [];
afterEach(() => { for (const v of views.splice(0)) v.destroy(); });
const DOC = "a\n\nfunction f() {\n  g(() => 1);\n\n  h();\n}\n\nb\nc\n";
const F: Section = { name: "f", kind: "function", from: 12, start: 3, end: DOC.indexOf("\n}") + 2, depth: 0, parent: -1, line: 3 }, ARROW: Section = { ...F, name: "g", from: 21, start: 21, end: 30, depth: 1, parent: 0, line: 4 };

it("the part is the function around the caret, or the lines up to the next empty one", () => {
  const state = EditorState.create({ doc: DOC }), at = (n: number) => partAt(state, [F, ARROW], state.doc.line(n).from + 2 > state.doc.line(n).to ? state.doc.line(n).from : state.doc.line(n).from + 4 <= state.doc.line(n).to ? state.doc.line(n).from + 4 : state.doc.line(n).from);
  expect(at(4)).toEqual({ from: 3, to: 7 }); // not the arrow, which is on one line
  expect(at(5)).toEqual({ from: 3, to: 7 });
  expect(at(9)).toEqual({ from: 9, to: 10 });
  expect(at(8)).toEqual({ from: 8, to: 10 }); // from an empty line, what comes next
  const long = `function f() {\n  a();\n\n  b();\n  c();\n${"\n  d();".repeat(50)}\n}\n`, big = EditorState.create({ doc: long });
  expect(partAt(big, [{ ...F, from: 9, start: 0, end: long.length - 1, line: 1 }], big.doc.line(4).from)).toEqual({ from: 4, to: 5 }); // too long to be one part
});

it("in long code without an empty line it is the block by its indents, or the line with what is under it", () => {
  const doc = `f(() => {\n${"  a();\n".repeat(45)}  go: {\n    b();\n    c();\n  },\n  d();\n});`, state = EditorState.create({ doc }), at = (n: number) => partAt(state, [], state.doc.line(n).from);
  expect(at(48)).toEqual({ from: 47, to: 50 }); // inside of it
  expect(at(47)).toEqual({ from: 47, to: 50 }); // on its first line
  expect(at(50)).toEqual({ from: 47, to: 50 }); // on its last one
  expect(at(5)).toEqual({ from: 5, to: 5 });
});

it("under a heading it is all of its text, from the empty line before the next heading too", () => {
  const doc = `# All\n\n${"## Day\n\nWalk.\n\n".repeat(15)}`, state = EditorState.create({ doc }), list = sectionsOf(doc, "a.md", null, { indent: { tabs: false, size: 2 }, lang: "markdown" }), at = (n: number) => partAt(state, list, state.doc.line(n).from);
  for (const line of [7, 8, 9, 10]) expect(at(line)).toEqual({ from: 7, to: 10 });
});

it("keeps the final empty writing line under the last Markdown heading", () => {
  const doc = "# All\n\n## First\n\nWalk.\n\n## Last\n\nRest.\n";
  const state = EditorState.create({ doc });
  const list = sectionsOf(doc, "a.md", null, { indent: { tabs: false, size: 2 }, lang: "markdown" });
  const at = (n: number) => partAt(state, list, state.doc.line(n).from);
  expect(at(6)).toEqual({ from: 3, to: 6 });
  expect(at(7)).toEqual({ from: 7, to: 10 });
  expect(at(10)).toEqual({ from: 7, to: 10 });
  expect(list.find((section) => section.name === "Last")?.end).toBe(doc.length);
});

it("from an empty line between two long-enough parts it is all of the next one", () => {
  const doc = `class A {\n${"  a() {\n    b();\n\n    c();\n  }\n\n".repeat(12)}}`, state = EditorState.create({ doc }), line = (n: number) => state.doc.line(n), list = [{ name: "A", kind: "class", from: 0, start: 0, end: doc.length, depth: 0, parent: -1, line: 1 }, { name: "a", kind: "function", from: line(8).from, start: line(8).from, end: line(12).to, depth: 1, parent: 0, line: 8 }] as Parameters<typeof partAt>[1];
  expect(partAt(state, list, line(7).from)).toEqual({ from: 7, to: 12 });
});

it("dims what is around it while it is on, and follows the caret", () => {
  const v = new EditorView({ parent: document.body, state: EditorState.create({ doc: DOC, extensions: reading(() => [F]) }) });
  views.push(v);
  const away = () => [...v.contentDOM.querySelectorAll(".cm-line")].flatMap((l, i) => (l.classList.contains("cm-away") ? [i + 1] : []));
  expect(away()).toEqual([]);
  v.dispatch({ effects: setReading.of(true), selection: EditorSelection.cursor(v.state.doc.line(6).from) });
  expect(away()).toEqual([1, 2, 8, 9, 10, 11]);
  v.dispatch({ selection: EditorSelection.cursor(v.state.doc.line(9).from) });
  expect(away()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 11]);
  v.dispatch({ effects: setReading.of(false) });
  expect(away()).toEqual([]);
});
