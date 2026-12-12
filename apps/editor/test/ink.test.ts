// Circle it in the Editor (src/ink.ts): paragraphs are found by position (CodeMirror's own hit-test stands in here), picked,
// cut through one change like typing and put back; a block that changed since it was read, another file in front, or no
// file showing is refused and nothing changes.
import { describe, expect, it } from "vitest";
import { edBlockAt, edBlockId, edBlockLabel, edCutOf, edNoun, editorBlocks, findEdBlock, makeEditorInk, type EdInkDeps } from "../src/ink";

/** Item `i`, or the test fails here. */
const at = <T,>(a: readonly T[], i: number): T => { const v = a[i]; if (v === undefined) throw new Error(`nothing at ${i}`); return v; };
/** A value that must be there, or the test fails here. */
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("missing"); return v; };

const DOC = "function a() {\n  return 1;\n}\n\n// one line\n\n\nconst b = 2;\nconst c = 3;";

describe("blocks", () => {
  it("are runs of lines up to an empty line, with where they start and end", () => {
    const bs = editorBlocks(DOC);
    expect(bs.map((b) => b.text)).toEqual(["function a() {\n  return 1;\n}", "// one line", "const b = 2;\nconst c = 3;"]);
    expect(bs.map((b) => [b.line, b.lines])).toEqual([[0, 3], [4, 1], [7, 2]]);
    expect(bs.map((b) => DOC.slice(b.from, b.to))).toEqual(bs.map((b) => b.text));
    expect(editorBlocks("")).toEqual([]);
    expect(editorBlocks("  \n\t\n")).toEqual([]);
  });

  it("are found at an offset, never on an empty line", () => {
    const bs = editorBlocks(DOC);
    expect(edBlockAt(bs, 3)?.line).toBe(0);
    expect(edBlockAt(bs, DOC.indexOf("one"))?.text).toBe("// one line");
    expect(edBlockAt(bs, DOC.indexOf("\n\n") + 1)).toBeNull();
  });

  it("have an id that follows text moving before them and goes stale when they change", () => {
    const b = at(editorBlocks(DOC), 2);
    const id = edBlockId(b);
    expect(findEdBlock(`// new\n\n${DOC}`, id)?.text).toBe(b.text);
    expect(findEdBlock(DOC.replace("const c = 3;", "const c = 4;"), id)).toBeNull();
    expect(findEdBlock(DOC, "nonsense")).toBeNull();
  });

  it("are named by a few visible words: a line or a paragraph", () => {
    const bs = editorBlocks(DOC), p = at(bs, 0), l = at(bs, 1);
    expect(edBlockLabel(p)).toBe("function a() { return 1; }");
    expect(edBlockLabel({ text: "x‮y".repeat(40) }, 10)).toMatch(/^x y/);
    expect(edBlockLabel({ text: "a".repeat(80) }).length).toBe(48);
    expect([edNoun(p), edNoun(l)]).toEqual(["paragraph", "line"]);
  });

  it("are cut with one line break, and a paragraph between empty lines takes one of them", () => {
    const bs = editorBlocks(DOC);
    const mid = edCutOf(DOC, at(bs, 1));
    expect(DOC.slice(0, mid.from) + DOC.slice(mid.to)).toBe("function a() {\n  return 1;\n}\n\n\nconst b = 2;\nconst c = 3;");
    const last = edCutOf(DOC, at(bs, 2));
    expect(DOC.slice(0, last.from) + DOC.slice(last.to)).toBe("function a() {\n  return 1;\n}\n\n// one line\n\n");
    const first = edCutOf(DOC, at(bs, 0));
    expect((DOC.slice(0, first.from) + DOC.slice(first.to)).startsWith("// one line")).toBe(true);
    expect(DOC.slice(first.from, first.to)).toBe(first.removed);
  });
});

/** A file in front, edited as CodeMirror would apply one change. */
function fake(doc = DOC, path = "src/a.ts") {
  const st = { doc, path, showing: true, selected: null as [number, number] | null, changes: [] as { from: number; to: number; insert: string; how: string }[], said: [] as string[] };
  const d: EdInkDeps = {
    front: () => (st.showing ? { path: st.path, doc: st.doc } : null),
    // Each line is 20px tall from the top of the viewport; x is ignored.
    posAt: (_x, y) => {
      const line = Math.floor(y / 20);
      const lines = st.doc.split("\n");
      if (line < 0 || line >= lines.length) return null;
      return lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
    },
    caret: () => st.doc.indexOf("const c"),
    select: (from, to) => { st.selected = [from, to]; },
    change: (c, how) => { st.changes.push({ ...c, how }); st.doc = st.doc.slice(0, c.from) + c.insert + st.doc.slice(c.to); },
    announce: (t) => { st.said.push(t); },
  };
  return { st, ink: makeEditorInk(d) };
}

describe("the four commands", () => {
  it("ink.at names the block under a point or at the cursor, and reads only", () => {
    const { st, ink } = fake();
    expect(ink.at({ x: 10, y: 25 })).toEqual({ block: { id: edBlockId(at(editorBlocks(DOC), 0)), label: "function a() { return 1; }", noun: "paragraph" } });
    expect(ink.at({ x: 10, y: 85 }).block?.noun).toBe("line");
    expect(ink.at({ x: 10, y: 65 })).toEqual({ block: null });
    expect(ink.at({ caret: true }).block?.label).toBe("const b = 2; const c = 3;");
    expect(ink.at({ x: "1", y: 2 })).toEqual({ block: null });
    expect(ink.at({ x: 1, y: 9999 })).toEqual({ block: null });
    expect(st.changes).toEqual([]);
    st.showing = false;
    expect(ink.at({ x: 10, y: 25 })).toEqual({ block: null });
  });

  it("ink.pick answers the text and selects it unless asked not to", () => {
    const { st, ink } = fake();
    const id = must(ink.at({ x: 0, y: 85 }).block).id;
    expect(ink.pick({ id, select: false })).toEqual({ ok: true, text: "// one line" });
    expect(st.selected).toBeNull();
    expect(ink.pick({ id })).toEqual({ ok: true, text: "// one line" });
    expect(st.selected).toEqual([DOC.indexOf("//"), DOC.indexOf("//") + 11]);
    expect(st.said[0]).toMatch(/Picked the line/);
  });

  it("ink.cut takes the block out as one change, and ink.uncut puts it back where it was", () => {
    const { st, ink } = fake();
    const id = must(ink.at({ x: 0, y: 85 }).block).id;
    const cut = ink.cut({ id });
    expect(cut).toEqual({ ok: true, token: "cut1" });
    expect(st.changes[0]).toMatchObject({ insert: "", how: "delete" });
    expect(st.doc).not.toContain("one line");
    expect(ink.uncut({ token: "cut1" })).toEqual({ ok: true });
    expect(st.doc).toBe(DOC);
    expect(st.changes[1]).toMatchObject({ how: "input" });
    expect(ink.uncut({ token: "cut1" })).toMatchObject({ ok: false });
  });

  it("refuses a changed block, another file and no file showing, and changes nothing", () => {
    const { st, ink } = fake();
    const id = must(ink.at({ x: 0, y: 165 }).block).id;
    st.doc = st.doc.replace("const c = 3;", "const c = 9;");
    expect(ink.cut({ id })).toMatchObject({ ok: false, reason: expect.stringMatching(/changed or is gone/) });
    expect(ink.pick({ id })).toMatchObject({ ok: false });
    const fresh = must(ink.at({ x: 0, y: 165 }).block).id;
    expect(ink.cut({ id: fresh })).toMatchObject({ ok: true });
    st.path = "src/b.ts";
    expect(ink.uncut({ token: "cut1" })).toMatchObject({ ok: false, reason: expect.stringMatching(/Open the file/) });
    st.path = "src/a.ts"; st.showing = false;
    expect(ink.uncut({ token: "cut1" })).toMatchObject({ ok: false, reason: expect.stringMatching(/Show the file/) });
    expect(ink.cut({ id: fresh })).toMatchObject({ ok: false });
    expect(st.changes).toHaveLength(1);
  });

  it("forgets its cuts for a new workspace", () => {
    const { ink } = fake();
    const id = must(ink.at({ x: 0, y: 85 }).block).id;
    ink.cut({ id });
    ink.clear();
    expect(ink.uncut({ token: "cut1" })).toMatchObject({ ok: false });
  });
});
