// Study from Reader (studyArrival.ts): a map from Reader is read gently, lands as a mind map, and each node keeps its way back
// to the page and excerpt on this device only.
import { describe, expect, it } from "vitest";
import { treeToBoard } from "../src/graphBoard";
import { mindForest } from "../src/mindTree";
import { buildTree, transact, type Doc, type ShapeId } from "../src/model";
import {
  keepStudyLinks, linksFor, readStudyArrival, readStudyLinks, readerParams, studyPath, studyRefusal, studySentence, studyWayNames, studyWays, wayWords,
} from "../src/studyArrival";

const must = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };

const NOW = 1_800_000_000_000;
const map = {
  t: "Cell biology",
  c: [
    { t: "1 The cell", p: 3, c: [{ t: "“Cells are the unit of life”", x: "xaaaaaaaaaa", p: 4, c: [{ t: "My note\n“Membranes”", x: "xbbbbbbbbbb", p: 5 }] }] },
    { t: "2 Energy", p: 20, c: [{ t: "“ATP”", x: "xcccccccccc", p: 21 }] },
  ],
};
const sent = (h: Record<string, unknown> = {}) => ({ handoff: { v: 1, id: "abcdefgh12", at: NOW, from: "reader", title: "Cell biology", map, back: { path: "/Books/cells.pdf" }, ...h } });

describe("reading a map from Reader", () => {
  it("is null for anything that is not from Reader", () => {
    expect(readStudyArrival(undefined, NOW)).toBeNull();
    expect(readStudyArrival({ go: "a:1" }, NOW)).toBeNull();
    expect(readStudyArrival({ handoff: { from: "creative" } }, NOW)).toBeNull();
  });

  it("reads the tree, the PDF and where each node goes back to", () => {
    const r = readStudyArrival(sent(), NOW);
    if (!r?.ok) throw new Error("expected a map");
    const v = r.value;
    expect(v.title).toBe("Cell biology");
    expect(v.path).toBe("/Books/cells.pdf");
    expect(v.tree.children.map((c) => c.label)).toEqual(["1 The cell", "2 Energy"]);
    expect(v.tree.children[0]?.children[0]?.children[0]?.label).toBe("My note\n“Membranes”");
    // Each branch has its own colour, its nodes share it.
    expect(v.tree.children[0]?.color).toBe(v.tree.children[0]?.children[0]?.color);
    expect(v.tree.children[0]?.color).not.toBe(v.tree.children[1]?.color);
    const back = [...v.sources.values()];
    expect(back).toContainEqual({ page: 4, excerpt: "xaaaaaaaaaa" });
    expect(back).toContainEqual({ page: 3 });
    expect(v.left).toBe(0);
  });

  it("refuses in plain words what it cannot use", () => {
    const why = (p: unknown) => { const r = readStudyArrival(p, NOW); return r && !r.ok ? r.reason : null; };
    expect(why(sent({ v: 2 }))).toMatch(/could not read/);
    expect(why(sent({ id: "no" }))).toMatch(/could not read/);
    expect(why(sent({ at: NOW - 60 * 60_000 }))).toMatch(/a while ago/);
    expect(why(sent({ back: { path: "/x/notes.txt" } }))).toMatch(/which PDF/);
    expect(why(sent({ back: { path: "/x/a\nb.pdf" } }))).toMatch(/which PDF/);
    expect(why(sent({ map: { t: "Empty", c: [] } }))).toMatch(/no excerpts/);
  });

  it("leaves out what is past the limits and counts it, and drops a bad excerpt id or page", () => {
    const many = { t: "Big", c: Array.from({ length: 200 }, (_, i) => ({ t: `card ${i}`, x: "x!bad", p: -1 })) };
    const r = readStudyArrival(sent({ map: many }), NOW);
    if (!r?.ok) throw new Error("expected a map");
    expect(r.value.tree.children).toHaveLength(149);
    expect(r.value.left).toBe(51);
    expect(r.value.sources.size).toBe(0);
  });

  it("is only a PDF path on one line", () => {
    expect(studyPath(" /a/b.PDF ")).toBe("/a/b.PDF");
    expect(studyPath("/a/b.txt")).toBeNull();
    expect(studyPath(42)).toBeNull();
  });
});

describe("putting it on the board", () => {
  it("lands as one mind map whose excerpt nodes keep their way back", () => {
    const r = readStudyArrival(sent(), NOW);
    if (!r?.ok) throw new Error("expected a map");
    let n = 0;
    const doc: Doc = new Map();
    const placed = treeToBoard(r.value.tree, { doc, tree: buildTree(doc), parent: "root", anchor: { x: 0, y: 0 }, nextId: () => `a:${++n}` as ShapeId }, { direction: "both" });
    if (!placed.ok) throw new Error(placed.message);
    const after = transact(doc, placed.ops).doc;
    const f = mindForest(after);
    expect(f.roots).toHaveLength(1);
    expect(f.nodes.size).toBe(6);
    const links = linksFor(r.value.sources, placed.nodes);
    expect(links).toHaveLength(5);
    const book = readStudyLinks(keepStudyLinks([], { board: "ws|", at: NOW, path: r.value.path, links }));
    const excerptShape = must(placed.nodes.get(must([...r.value.sources].find(([, s]) => s.excerpt === "xcccccccccc"))[0]));
    const ways = studyWays(book, "ws|", after, [excerptShape]);
    expect(ways).toEqual([{ shape: excerptShape, path: "/Books/cells.pdf", page: 21, excerpt: "xcccccccccc", nodeLabel: "“ATP”" }]);
    expect(readerParams(must(ways[0]))).toEqual({ path: "/Books/cells.pdf", page: 21, excerpt: "xcccccccccc" });
    expect(wayWords(must(ways[0]))).toBe("Open in Reader · p. 21");
    expect(studyWayNames(ways)).toEqual(["Open in Reader · p. 21, “ATP”"]);
    // Another board, or a shape since deleted, has no way back.
    expect(studyWays(book, "other|", after, [excerptShape])).toEqual([]);
    expect(studyWays(book, "ws|", new Map(), [excerptShape])).toEqual([]);
  });

  it("distinguishes separate same-page ways with identical node words without renaming other ways", () => {
    const a = { shape: "a:1" as ShapeId, path: "/Books/cells.pdf", page: 9, excerpt: "xaaaaaaaaaa", nodeLabel: "Cells" };
    const b = { ...a, shape: "a:2" as ShapeId, excerpt: "xbbbbbbbbbb" };
    const c = { ...b, shape: "a:3" as ShapeId, nodeLabel: "Energy" };
    expect(studyWayNames([a, c, b])).toEqual([
      "Open in Reader · p. 9, Cells (1 of 2)",
      "Open in Reader · p. 9, Energy",
      "Open in Reader · p. 9, Cells (2 of 2)",
    ]);
    expect(studyWayNames([{ ...a, nodeLabel: undefined }])).toEqual(["Open in Reader · p. 9, the passage this came from"]);
    expect(readerParams(b)).toEqual({ path: "/Books/cells.pdf", page: 9, excerpt: "xbbbbbbbbbb" });
  });

  it("keeps at most 40 maps and reads nothing it does not know", () => {
    let book = readStudyLinks(null);
    for (let i = 0; i < 45; i++) book = readStudyLinks(keepStudyLinks(book, { board: "b", at: i, path: "/a.pdf", links: [] }));
    expect(book).toHaveLength(40);
    expect(book[0]?.at).toBe(5);
    expect(readStudyLinks({ v: 1, arrivals: [{ board: "b", at: 1, path: "/a.pdf", links: [["a:1", 0], ["a:2", 3, "nope"]] }] })[0]?.links).toEqual([["a:2", 3]]);
  });

  it("says why the board cannot take it, and what arrived", () => {
    const ok = { status: "open", readOnly: false, past: false, presenting: false, fits: true };
    expect(studyRefusal(ok)).toBeNull();
    expect(studyRefusal({ ...ok, readOnly: true })).toMatch(/view only/);
    expect(studyRefusal({ ...ok, fits: false })).toMatch(/does not have room/);
    expect(studySentence(1, 0)).toBe("1 excerpt, each going back to its page.");
    expect(studySentence(3, 2)).toMatch(/2 more were left out/);
  });
});
