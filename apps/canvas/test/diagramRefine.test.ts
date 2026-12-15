// Refining a diagram on the board (diagramRefine.ts): the answer is diffed in by node id, so shapes that stay keep
// their id and place, and nothing is written when a teammate changed the diagram while the request was out.
import { describe, expect, it } from "vitest";
import { changeWords, changedSince, childrenGraph, refineBase, refineOps, type RefineBase, type Refined, type RefineResult } from "../src/diagramRefine";
import { parseFlowchart, parseMindmap } from "../src/graph/mermaid";
import type { Graph } from "../src/graph/types";
import { placeMermaid, readMermaid } from "../src/mermaidBoard";
import { attached, buildTree, isBox, isConnector, transact, validShape, type BoxShape, type Connector, type Doc, type DocOp, type ShapeId } from "../src/model";

const FLOW = "flowchart TD\n  a[Start] --> b{Ready?}\n  b -->|yes| c[Ship]\n  b -->|no| d[Fix]";

function need<T>(v: T | null | undefined): T { if (v == null) throw new Error("Expected a value."); return v; }
const ids = (prefix: string) => { let n = 0; return () => `${prefix}:${++n}` as ShapeId; };
const applied = (doc: Doc, ops: DocOp[]): Doc => { const t = transact(doc, ops); expect(t.applied).toHaveLength(ops.length); return t.doc; };

/** A board with `src` on it, and the refine's reading of all of it. */
function board(src = FLOW) {
  const read = readMermaid(src);
  if (!read.ok) throw new Error(read.error);
  const empty: Doc = new Map();
  const placed = placeMermaid(read, { doc: empty, tree: buildTree(empty), parent: "root", anchor: { x: 400, y: 300 }, nextId: ids("a") });
  if (!placed.ok) throw new Error(placed.message);
  const doc = applied(empty, placed.ops);
  const base = need(refineBase(doc, buildTree(doc), [...doc.keys()]));
  return { doc, base };
}
const graphOf = (src: string): Graph => { const r = parseFlowchart(src); if (!r.ok) throw new Error(r.error); return r.value; };
const refine = (base: RefineBase, doc: Doc, next: Graph): RefineResult => refineOps(base, next, { doc, tree: buildTree(doc), nextId: ids("b") });
function ok(r: RefineResult): Refined { if (!r.ok) throw new Error(`Refused: ${r.message}`); return r; }
/** The shape behind the node labelled `label`. */
const shapeOf = (doc: Doc, label: string): [ShapeId, BoxShape] => need([...doc].find((e): e is [ShapeId, BoxShape] => isBox(e[1]) && e[1].text === label));
const lines = (doc: Doc): Connector[] => [...doc.values()].filter(isConnector);
/** What the model is shown, with one edit made to it. */
const edited = (base: RefineBase, edit: (text: string) => string): Graph => graphOf(edit(base.text));

describe("reading a diagram for a refine", () => {
  it("names each node, pairs each edge with its connector, and sends Mermaid that reads back", () => {
    const { doc, base } = board();
    expect(base.graph.nodes.map((n) => n.label)).toEqual(["Start", "Ready?", "Ship", "Fix"]);
    expect(base.shapes.size).toBe(4);
    expect(base.lines).toHaveLength(3);
    for (const id of base.lines) expect(isConnector(doc.get(id))).toBe(true);
    expect(graphOf(base.text).nodes.map((n) => n.id)).toEqual(base.graph.nodes.map((n) => n.id));
    expect(changedSince(base, doc)).toBe(0);
  });

  it("is null for a selection with no shape a graph can carry", () => {
    const { doc } = board();
    expect(refineBase(doc, buildTree(doc), [])).toBeNull();
    const line = need([...doc].find(([, s]) => isConnector(s)))[0];
    expect(refineBase(doc, buildTree(doc), [line])).toBeNull();
  });
});

describe("the refine diff", () => {
  it("writes nothing when the answer is the diagram that was sent", () => {
    const { doc, base } = board();
    const out = ok(refine(base, doc, graphOf(base.text)));
    expect(out.ops).toEqual([]);
    expect(out.changes).toMatchObject({ kept: 4, added: 0, removed: 0, relabelled: 0, linesAdded: 0, linesRemoved: 0 });
    expect(changeWords(out.changes)).toBe("");
    expect(out.select).toHaveLength(4);
  });

  it("renames a label on the shape that has it, leaving every other shape and every position alone", () => {
    const { doc, base } = board();
    const [id, was] = shapeOf(doc, "Ship");
    const out = ok(refine(base, doc, edited(base, (t) => t.replace("Ship", "Release"))));
    expect(out.ops).toHaveLength(1);
    expect(out.ops[0]).toMatchObject({ op: "update", id, patch: { text: "Release" } });
    const next = applied(doc, out.ops), now = need(next.get(id)) as BoxShape;
    expect([now.x, now.y, now.parent]).toEqual([was.x, was.y, was.parent]);
    for (const [other, s] of doc) if (other !== id) expect(next.get(other)).toEqual(s);
    expect(changeWords(out.changes)).toBe("1 shape relabelled");
  });

  it("keeps a shape the person moved where they put it", () => {
    const { doc, base } = board();
    const [id] = shapeOf(doc, "Fix");
    const moved = applied(doc, [{ op: "update", id, patch: { x: 2000, y: -500 } }]);
    const out = ok(refine(base, moved, edited(base, (t) => t.replace("Fix", "Repair"))));
    const now = need(applied(moved, out.ops).get(id)) as BoxShape;
    expect([now.x, now.y, now.text]).toEqual([2000, -500, "Repair"]);
  });

  it("adds a node and its edge as new shapes beside the kept ones, valid for the room", () => {
    const { doc, base } = board();
    const ship = need(base.graph.nodes[2]).id;
    const out = ok(refine(base, doc, edited(base, (t) => `${t}\n  ${ship} --> zz[Celebrate]`)));
    const creates = out.ops.filter((o) => o.op === "create");
    expect(creates).toHaveLength(2);
    for (const op of creates) if (op.op === "create") expect(validShape(op.id, op.shape)).toBeNull();
    expect(out.ops.filter((o) => o.op !== "create")).toEqual([]);
    const next = applied(doc, out.ops);
    for (const [id, s] of doc) expect(next.get(id)).toEqual(s);
    const [newId, made] = shapeOf(next, "Celebrate");
    const line = need(lines(next).find((l) => attached(l.to) && l.to.shape === newId));
    expect(attached(line.from) && line.from.shape).toBe(shapeOf(doc, "Ship")[0]);
    // It does not land on top of a shape that was there.
    for (const s of doc.values()) if (isBox(s)) expect(made.x < s.x + s.w && s.x < made.x + made.w && made.y < s.y + s.h && s.y < made.y + made.h).toBe(false);
    expect(out.select).toContain(newId);
    expect(changeWords(out.changes)).toBe("1 shape added and 1 connector added");
  });

  it("removes a node with the connectors on it, and nothing else", () => {
    const { doc, base } = board();
    const [fix] = shapeOf(doc, "Fix");
    const out = ok(refine(base, doc, edited(base, (t) => t.split("\n").filter((l) => !l.includes("Fix") && !/\bn4\b/.test(l)).join("\n"))));
    expect(out.ops.every((o) => o.op === "delete")).toBe(true);
    const next = applied(doc, out.ops);
    expect(next.has(fix)).toBe(false);
    expect(next.size).toBe(doc.size - 2);
    expect(lines(next).some((l) => (attached(l.from) && l.from.shape === fix) || (attached(l.to) && l.to.shape === fix))).toBe(false);
    expect(out.changes).toMatchObject({ kept: 3, removed: 1 });
  });


  it.each([true, false])("keeps a teammate connector added after the diagram was read (on removed node: %s)", attachedToRemoved => {
    const { doc, base } = board();
    const [fix] = shapeOf(doc, "Fix"), [ship] = shapeOf(doc, "Ship"), [start] = shapeOf(doc, "Start");
    const linked = "teammate:1" as ShapeId;
    const theirs = applied(doc, [{ op: "create", id: linked, shape: {
      ...need(lines(doc)[0]), text: "New peer connector",
      from: { shape: start, side: "auto" }, to: { shape: attachedToRemoved ? fix : ship, side: "auto" },
    } }]);
    const answer = edited(base, text => text.split("\n").filter(line => !line.includes("Fix") && !/\bn4\b/.test(line)).join("\n"));
    expect(changedSince(base, theirs)).toBe(0); // None of the previously shown rows changed.
    const result = refine(base, theirs, answer);
    if (attachedToRemoved) expect(result).toMatchObject({ ok: false, reason: "changed" });
    else {
      const next = applied(theirs, ok(result).ops);
      expect(next.has(fix)).toBe(false);
      expect(next.get(linked)).toEqual(theirs.get(linked));
    }
  });
  it("adds, removes and relabels edges between kept nodes without touching the nodes", () => {
    const { doc, base } = board();
    const [a, , c, d] = base.graph.nodes.map((n) => n.id);
    const text = [...base.text.split("\n").filter((l) => !(l.includes(`${d}`) && l.includes("no"))), `  ${a} --> ${c}`].join("\n").replace("yes", "go");
    const out = ok(refine(base, doc, graphOf(text)));
    expect(out.changes).toMatchObject({ kept: 4, added: 0, removed: 0, linesAdded: 1, linesRemoved: 1, linesChanged: 1 });
    const next = applied(doc, out.ops);
    expect(lines(next)).toHaveLength(3);
    expect(lines(next).map((l) => l.text ?? "").sort()).toEqual(["", "", "go"]);
    for (const [id, s] of doc) if (isBox(s)) expect(next.get(id)).toEqual(s);
  });

  it("refuses, writing nothing, when a teammate changed a shape while the request was out", () => {
    const { doc, base } = board();
    const [id] = shapeOf(doc, "Ship");
    const theirs = applied(doc, [{ op: "update", id, patch: { text: "Ship it" } }]);
    expect(changedSince(base, theirs)).toBe(1);
    const out = refine(base, theirs, edited(base, (t) => t.replace("Start", "Begin")));
    expect(out).toMatchObject({ ok: false, reason: "changed" });
    if (!out.ok) expect(out.message).toMatch(/changed on the board/);
  });

  it.each([{ line: "dashed" }, { stroke: "danger" }, { route: "straight" }] satisfies Partial<Connector>[])("does not remove a connector styled by a teammate while the request was out (%j)", patch => {
    const { doc, base } = board();
    const id = need(base.lines.find(line => (doc.get(line) as Connector).text === "no"));
    const theirs = applied(doc, [{ op: "update", id, patch }]);
    const answer = edited(base, text => text.split("\n").filter(line => !line.includes("no")).join("\n"));
    expect(refine(base, doc, answer)).toMatchObject({ ok: true, ops: [{ op: "delete", id }] });
    expect(refine(base, theirs, answer)).toMatchObject({ ok: false, reason: "changed" });
  });

  it("refuses when a teammate removed a shape or a connector of the diagram", () => {
    const { doc, base } = board();
    const gone = applied(doc, [{ op: "delete", id: need(base.lines[0]) }]);
    expect(refine(base, gone, graphOf(base.text))).toMatchObject({ ok: false, reason: "changed" });
  });

  it("refuses an answer that is not a graph", () => {
    const { doc, base } = board();
    expect(refine(base, doc, { nodes: [{ id: "", label: "x", shape: "rect" }], edges: [] })).toMatchObject({ ok: false, reason: "invalid" });
  });
});

describe("suggest children", () => {
  it("hangs the first-level ideas of the answer under the one node, capped, and never renames it", () => {
    const { doc, base: all } = board();
    const [id] = shapeOf(doc, "Ship");
    const base = need(refineBase(doc, buildTree(doc), [id]));
    const tree = parseMindmap("mindmap\n  Something else\n    Changelog\n      Deep\n    Announce\n    Tag\n    Extra");
    if (!tree.ok) throw new Error(tree.error);
    const next = need(childrenGraph(base, tree.value, 3));
    expect(next.nodes.map((n) => n.label)).toEqual(["Ship", "Changelog", "Announce", "Tag"]);
    const out = ok(refine(base, doc, next));
    expect(out.changes).toMatchObject({ kept: 1, added: 3, linesAdded: 3, relabelled: 0, removed: 0 });
    const placed2 = applied(doc, out.ops);
    expect(placed2.get(id)).toEqual(doc.get(id));
    expect(placed2.size).toBe(doc.size + 6);
    // Only one node may be asked about, and an answer with no ideas adds nothing.
    expect(childrenGraph(all, tree.value, 3)).toBeNull();
    expect(childrenGraph(base, { ...tree.value, children: [] }, 3)).toBeNull();
  });
});
