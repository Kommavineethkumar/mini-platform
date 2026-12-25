// Where a shape came from (shapeSource.ts): what may be written on which board, what a device keeps instead, and that a copy takes it along.
import { describe, expect, it } from "vitest";
import type { SourceRef } from "@mini/sdk";
import { pasteOps, readShapes, takeShapes, writeShapes } from "../src/boardClipboard";
import { duplicateOps, quickAddOps } from "../src/connectorOps";
import { transact, validShape, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { dropHeld, HELD_SOURCES_MAX, heldOn, keepHeld, readHeld, sourceButtonName, sourceOf, splitSources, withHeld, layoutWithHeld } from "../src/shapeSource";
import { Layout } from "../src/spatial";

const must = <T>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("expected a value"); return v; };
const sticky = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 200, h: 120, rot: 0, fill: "progress", stroke: "none", text: "words", ...o });
const board = (shapes: Record<string, Shape>): Doc => new Map(Object.entries(shapes) as [ShapeId, Shape][]);
const PAGE: SourceRef = { kind: "page", url: "https://tideline.example/beans", title: "Beans", quote: "roasted" };
const CODE: SourceRef = { kind: "file", path: "papers/fit.py", line: 12, to: 18, title: "fit" };
const PDF: SourceRef = { kind: "document", path: "papers/cells.pdf", page: 12, quote: "ATP" };
const NOTE: SourceRef = { kind: "note", id: "n1", title: "Ideas" };
const CHAT: SourceRef = { kind: "chat", id: "c1", title: "Coffee" };

describe("the field", () => {
  it("is optional, and one that does not read is no source: the shape stands", () => {
    for (const source of [PAGE, { kind: "page", url: "javascript:alert(1)" }, "x", 4, null, { kind: "document", path: "../../etc/passwd" }]) {
      expect(validShape("a:1", sticky({ source }))).toBeNull();
    }
    expect(sourceOf(sticky(), false)).toBeNull();
    expect(sourceOf(sticky({ source: { kind: "page", url: "javascript:alert(1)" } }), false)).toBeNull();
    expect(sourceOf(sticky({ source: { kind: "document", path: "../../etc/passwd" } }), false)).toBeNull();
    expect(sourceOf(sticky({ source: { ...PAGE, url: "https://me:pw@tideline.example/beans?token=s#x", extra: 1 } }), true)).toEqual(PAGE);
    expect(validShape("a:1", { kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral", source: PAGE })).toBe("a connector has no source");
  });

  it("offers a shared board's page and never a path, a note or a chat another build wrote there", () => {
    expect(sourceOf(sticky({ source: PAGE }), true)).toEqual(PAGE);
    for (const source of [PDF, NOTE, CHAT, CODE]) {
      expect(sourceOf(sticky({ source }), true)).toBeNull();
      expect(sourceOf(sticky({ source }), false)).toEqual(source);
    }
  });
});

describe("what an edit may write", () => {
  it("leaves every kind on your own board, and only pages on a shared one", () => {
    const ops = [PAGE, PDF, NOTE, CHAT, CODE].map((source, i) => ({ op: "create" as const, id: `a:${i}` as ShapeId, shape: sticky({ source }) }));
    expect(splitSources(ops, false).held).toEqual([]);
    expect(splitSources(ops, false).ops).toEqual(ops);
    const shared = splitSources(ops, true);
    expect(shared.held).toEqual([{ shape: "a:1", source: PDF }, { shape: "a:2", source: NOTE }, { shape: "a:3", source: CHAT }, { shape: "a:4", source: CODE }]);
    expect(JSON.stringify(shared.ops)).not.toContain("papers");
    expect(shared.ops.map((o) => o.op === "create" && "source" in o.shape)).toEqual([true, false, false, false, false]);
  });

  it("checks what it writes, drops what does not read, and leaves other edits as they are", () => {
    const plain = [{ op: "update" as const, id: "a:1" as ShapeId, patch: { x: 4 } }, { op: "delete" as const, id: "a:2" as ShapeId }];
    expect(splitSources(plain, true).ops).toBe(plain);
    expect(splitSources([{ op: "update", id: "a:1", patch: { source: PDF } }], true)).toEqual({ ops: [], held: [{ shape: "a:1", source: PDF }] });
    expect(splitSources([{ op: "update", id: "a:1", patch: { source: { kind: "page", url: "ftp://x" }, x: 1 } }], false).ops).toEqual([{ op: "update", id: "a:1", patch: { x: 1 } }]);
    // Taking a source off is an edit like any other.
    const off = [{ op: "update" as const, id: "a:1" as ShapeId, patch: { source: undefined } }];
    expect(splitSources(off, true).ops).toEqual(off);
    expect(transact(board({ "a:1": sticky({ source: PAGE }) }), off).doc.get("a:1")).not.toHaveProperty("source");
  });
});

describe("a copy", () => {
  let n = 0;
  const id = () => `z:${++n}` as ShapeId;
  it("takes the source along: Duplicate, and copy and paste through the clipboard", () => {
    const layout = new Layout(board({ "a:1": sticky({ source: PDF }) }));
    expect(duplicateOps(layout, ["a:1"], id).ops[0]).toMatchObject({ op: "create", shape: { source: PDF } });
    const copied = must(readShapes(writeShapes(must(takeShapes(layout.doc, ["a:1"])))));
    expect(pasteOps(layout, copied, { x: 0, y: 0 }, id).ops[0]).toMatchObject({ op: "create", shape: { source: PDF } });
  });

  it("takes along what this device holds for a shared board, without changing the board", () => {
    const layout = new Layout(board({ "a:1": sticky(), "a:2": sticky({ source: PAGE }) })), held = new Map<ShapeId, SourceRef>([["a:1", PDF], ["a:2", NOTE], ["a:9", CHAT]]);
    expect(withHeld(layout.doc, held).get("a:1")).toMatchObject({ source: PDF });
    expect(withHeld(layout.doc, held).get("a:2")).toMatchObject({ source: PAGE });
    expect(layout.doc.get("a:1")).not.toHaveProperty("source");
    expect(withHeld(layout.doc, new Map())).toBe(layout.doc);
    const made = duplicateOps(layoutWithHeld(layout, held), ["a:1"], id).ops;
    expect(splitSources(made, true).held).toMatchObject([{ source: PDF }]);
  });

  it("is not a quick-added shape, which starts empty", () => {
    const layout = new Layout(board({ "a:1": sticky({ source: PAGE }) }));
    expect(must(quickAddOps(layout, "a:1", "right", { shape: "b:1", line: "b:2" }))[0]).not.toHaveProperty("shape.source");
  });
});

describe("kept on this device", () => {
  it("keeps each shape's newest per board, reads it back, and forgets one or the oldest", () => {
    const a = keepHeld([], "team|", [{ shape: "a:1", source: PDF }], 1).rows;
    const b = keepHeld(a, "other|", [{ shape: "a:1", source: NOTE }], 2).rows;
    const c = keepHeld(b, "team|", [{ shape: "a:1", source: CHAT }], 3);
    expect([...heldOn(readHeld(JSON.parse(JSON.stringify(c))), "team|")]).toEqual([["a:1", CHAT]]);
    expect([...heldOn(c.rows, "other|")]).toEqual([["a:1", NOTE]]);
    expect(heldOn(dropHeld(c.rows, "team|", "a:1").rows, "team|").size).toBe(0);
    const many = Array.from({ length: HELD_SOURCES_MAX + 5 }, (_, i) => ({ shape: `a:${i}` as ShapeId, source: PDF }));
    const kept = keepHeld([], "team|", many, 1).rows;
    expect([kept.length, kept[0]?.shape]).toEqual([HELD_SOURCES_MAX, "a:5"]);
  });

  it("reads nothing out of a malformed book", () => {
    for (const bad of [undefined, null, 4, [], { v: 2, rows: [] }, { v: 1, rows: "x" }]) expect(readHeld(bad)).toEqual([]);
    expect(readHeld({ v: 1, rows: [null, { board: 1 }, { board: "t|", shape: "a:1", source: { kind: "document", path: "../x" }, at: 1 }, { board: "t|", shape: "a:1", source: PDF, at: 1 }] })).toHaveLength(1);
  });
});

it("names the button by what it opens, then the place", () => {
  expect(sourceButtonName(PAGE)).toBe("Open tideline.example, Beans · tideline.example");
  expect(sourceButtonName({ kind: "page", url: "https://tideline.example/" })).toBe("Open tideline.example");
  expect(sourceButtonName(PDF)).toBe("Open in Reader · p. 12, cells.pdf, p. 12");
  expect(sourceButtonName(CODE)).toBe("Open in Editor · lines 12–18, fit, lines 12–18");
  expect(sourceButtonName(NOTE)).toBe("Open the note, Ideas");
});
