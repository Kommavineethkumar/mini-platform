// A note put on the same board again (againNote.ts): only what is new is offered, by the words and the place of each item.
import { describe, expect, it } from "vitest";
import type { SourceRef } from "@mini/sdk";
import { againOn, againWords } from "../src/againNote";
import { arrivalOps, type BoardArrival } from "../src/handoff";
import { buildTree, transact, type BoxShape, type Doc, type ShapeId } from "../src/model";
import { sourceOf } from "../src/shapeSource";

const NOTE: SourceRef = { kind: "note", id: "n_1", title: "Harbours" }, OTHER: SourceRef = { ...NOTE, id: "n_2" };
const PAGE: SourceRef = { kind: "page", url: "https://a.example/quay", title: "Quay", quote: "holds back" };
const note = (groups: BoardArrival["groups"]): BoardArrival => ({ id: "abcdefgh12", from: "notes", title: "Harbours", groups });
const FIRST = note([{ title: "Walls", items: ["“holds back”", "Ask  Ada"], sources: [PAGE, NOTE] }, { title: "Next", items: ["Read"], sources: [NOTE] }]);
let n = 0;
const put = (doc: Doc, h: BoardArrival): Doc => transact(doc, arrivalOps(h, { doc, tree: buildTree(doc), beside: null, anchor: { x: 0, y: 0 }, nextId: () => `a:${++n}` as ShapeId, source: "From Notes · 24 December 2026" }).ops).doc;
const again = (h: BoardArrival, doc: Doc, shared = false) => againOn(h, doc, (id) => sourceOf(doc.get(id), shared));

describe("againOn", () => {
  it("is nothing on a board the note is not on, whatever few words they share", () => {
    expect(again(FIRST, new Map())).toBeNull();
    const board = put(new Map(), note([{ title: "x", items: ["Read"], sources: [OTHER] }]));
    expect(again(FIRST, board)).toBeNull();
    const words: Doc = new Map([["b:1" as ShapeId, { kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 9, h: 9, rot: 0, fill: "ok", stroke: "none", text: "Read" } as BoxShape]]);
    expect(again(FIRST, words)).toBeNull();
  });
  it("finds every item of a note that did not change, and points at its shapes", () => {
    const board = put(new Map(), FIRST), got = again(FIRST, board);
    expect(got).toMatchObject({ known: 3, total: 3, fresh: null });
    expect(got?.shapes.map((id) => (board.get(id) as BoxShape).text)).toEqual(["“holds back”", "Ask  Ada", "Read"]);
    expect(got && againWords(got)).toBe("All of this note is on this board already.");
    // A note too long for a board says so when it is sent: the rest of it is not here.
    const long = again({ ...FIRST, about: "50 more did not fit on the board." }, board);
    expect(long && againWords(long)).toBe("All of this note that fits on a board is on this one already.");
  });
  it("offers what is new, under its own headings, each with its place", () => {
    const board = put(new Map(), FIRST);
    const got = again(note([{ title: "Walls", items: ["“holds back”", "Ask Ada", "“new”"], sources: [PAGE, NOTE, PAGE] }, { title: "Next", items: ["Read twice"], sources: [NOTE] }]), board);
    expect(got?.fresh).toMatchObject({ title: "Harbours", about: "Only what is new. 2 notes were on this board already.", groups: [{ title: "Walls", items: ["“new”"], sources: [PAGE] }, { title: "Next", items: ["Read twice"], sources: [NOTE] }] });
    expect(got && againWords(got)).toBe("2 of its 4 notes are on this board already. 2 are new or changed.");
  });
  it("goes by the words where the place is not known: a shared board on another device, a team's note", () => {
    // The note's id never goes on a shared board, so there a sticky says nothing about where it came from.
    expect(again(FIRST, put(new Map(), FIRST), true)).toMatchObject({ known: 3, fresh: null });
    expect(again(note(FIRST.groups.map(({ sources: _, ...g }) => g)), put(new Map(), FIRST))).toMatchObject({ known: 3 });
  });
  it("counts a sticky with votes as the same, and one from another note as another", () => {
    const board = new Map(put(new Map(), FIRST));
    for (const [id, s] of board) if ((s as BoxShape).text === "Read") board.set(id, { ...(s as BoxShape), text: "Read\n\n3 votes" });
    expect(again(FIRST, board)?.known).toBe(3);
    for (const [id, s] of board) if ((s as BoxShape).text?.startsWith("Read")) board.set(id, { ...(s as BoxShape), source: OTHER });
    expect(again(FIRST, board)?.fresh?.groups).toEqual([{ title: "Next", items: ["Read"], sources: [NOTE] }]);
  });
});
