import { describe, expect, it } from "vitest";
import { boardTitleOf, COPIES_LIMITS, copiesOn, copyOf, dropCopy, keepCopy, outAndBackLab, readCopies, type BoardCopy } from "../src/copies";

const copy = (o: Partial<BoardCopy> = {}): BoardCopy => ({
  id: "c1", board: "ws|", workspace: "ws", frame: "a:1", kind: "note", ref: "n_1", title: "Launch plan", at: 5, stamp: "9",
  lines: [{ shape: "a:2", frame: "a:1", words: "Book the room" }], ...o,
});

describe("the book of what a board became", () => {
  it("is on only when its switch says true", () => {
    expect([undefined, {}, { labsOutAndBack: "true" }, { labsOutAndBack: true }].map(outAndBackLab)).toEqual([false, false, false, true]);
  });

  it("reads back what it kept, and nothing it cannot read", () => {
    const good = copy({ drawn: "x1" });
    expect(readCopies(JSON.parse(JSON.stringify(keepCopy([], good))))).toEqual([good]);
    const bad: unknown[] = [null, { ...good, frame: "no" }, { ...good, kind: "song" }, { ...good, ref: "" }, { ...good, at: Number.NaN }, { ...good, lines: "x" }];
    expect(readCopies({ v: 1, copies: [...bad, good] })).toEqual([good]);
    for (const s of [null, 4, { v: 2, copies: [good] }, { v: 1, copies: {} }]) expect(readCopies(s)).toEqual([]);
  });

  it("drops a record whole when one of its lines cannot be read, so the line never looks deleted", () => {
    expect(readCopies({ v: 1, copies: [{ ...copy(), lines: [...copy().lines, { shape: "a:3", frame: null }] }] })).toEqual([]);
  });

  it("keeps what the board was called, and only drops the name when it does not read", () => {
    const named = copy(boardTitleOf("  Hack\n week "));
    expect(readCopies(JSON.parse(JSON.stringify(keepCopy([], named))))[0]?.boardTitle).toBe("Hack week");
    expect(boardTitleOf(" \n")).toEqual({});
    for (const boardTitle of [4, "", "x".repeat(COPIES_LIMITS.title + 1)]) expect(readCopies({ v: 1, copies: [{ ...copy(), boardTitle }] })).toEqual([copy()]);
  });

  it("keeps one of each kind for a frame, and one for the whole board beside it", () => {
    const table = copy({ id: "c2", kind: "table", ref: "Plan.csv" }), board = copy({ id: "c3", frame: null });
    const again = copy({ id: "c4", ref: "n_2" });
    const book = [table, board, again].reduce((b, c) => keepCopy(b, c).copies, keepCopy([], copy()).copies);
    expect(book.map((c) => c.id)).toEqual(["c2", "c3", "c4"]);
    expect(copyOf(book, "a:1", "note")?.ref).toBe("n_2");
    expect(copyOf(book, null, "note")?.id).toBe("c3");
    expect(dropCopy(book, "c3").copies.map((c) => c.id)).toEqual(["c2", "c4"]);
  });

  it("keeps the newest, and answers for one board in one workspace", () => {
    const many = Array.from({ length: COPIES_LIMITS.copies + 3 }, (_, i) => copy({ id: `c${i}`, board: `b${i}` }));
    const book = many.reduce<BoardCopy[]>((b, c) => keepCopy(b, c).copies, []);
    expect([book.length, book[0]?.id]).toEqual([COPIES_LIMITS.copies, "c3"]);
    expect(copiesOn(book, "b4", "ws").map((c) => c.id)).toEqual(["c4"]);
    expect([copiesOn(book, "b4", "other"), copiesOn(book, null, "ws")]).toEqual([[], []]);
  });
});
