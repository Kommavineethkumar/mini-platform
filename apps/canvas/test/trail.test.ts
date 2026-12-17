// Trail (Labs): what Canvas reads from a hand-off's trail, by the ways back it already takes, and which kept trail a
// selection was made from.
import { describe, expect, it } from "vitest";
import { boardHere, boardTrail, checkBack, keepArrival, readBook, selectionTrail, trailLab, type HereRoom } from "../src/trail";

const NOW = 1_700_000_000_000;
const handoff = (o: Record<string, unknown> = {}) => ({ handoff: { v: 1, id: "abc12345def", at: NOW, from: "builder", title: "Launch tracker", groups: [], back: { project: "p1" }, ...o } });

describe("Trail in Canvas", () => {
  it("is on only when the Canvas's own switch is", () => {
    expect(trailLab({ labsTrail: true })).toBe(true);
    expect(trailLab({ labsTrail: "yes" })).toBe(false);
    expect(trailLab(null)).toBe(false);
  });

  it("checks each stop's way back by the rules Canvas already uses", () => {
    expect(checkBack("canvas", { go: "abc:1,abc:2", board: "copy-1", ws: "x" })).toEqual({ go: "abc:1,abc:2", board: "copy-1" });
    expect(checkBack("canvas", { go: "not a link" })).toBeUndefined();
    expect(checkBack("canvas", { go: "abc:1", board: "../x" })).toBeUndefined();
    expect(checkBack("creative", { session: "s1", title: "Spring", kind: "review", who: "Asha" })).toEqual({ session: "s1", title: "Spring", kind: "review" });
    expect(checkBack("creative", { session: "s1", title: "Spring", kind: "party" })).toBeUndefined();
    expect(checkBack("builder", { project: "p 1" })).toBeUndefined();
  });

  it("reads what arrived: the trail it came with, cut to six, bad stops left out, its sender last", () => {
    const earlier = Array.from({ length: 8 }, (_, i) => ({ from: "canvas", title: `Board ${i}`, at: NOW - 1000 + i, back: { go: `abc:${i}` } }));
    const t = boardTrail(handoff({ trail: [...earlier, { from: "canvas", title: "Bad", at: NOW, back: { go: "!" } }] }));
    expect(t?.map((s) => s.title)).toEqual(["Board 3", "Board 4", "Board 5", "Board 6", "Board 7", "Launch tracker"]);
    expect(t?.at(-1)).toEqual({ from: "builder", title: "Launch tracker", at: NOW, back: { project: "p1" } });
    expect(boardTrail({ go: "abc:1" })).toBeNull();
    expect(boardTrail(handoff({ trail: "x" }))).toHaveLength(1);
  });

  it("finds the trail of a selection by the shapes an arrival put down on this board, the newest first", () => {
    let book = keepArrival([], "ws|", "one00000", ["abc:5", "abc:6"], [{ from: "creative", title: "First", at: NOW }]);
    book = keepArrival(book, "ws|", "two00000", ["abc:9"], [{ from: "builder", title: "Second", at: NOW }]);
    book = readBook(JSON.parse(JSON.stringify(book)));
    expect(selectionTrail(book, "ws|", new Set(["abc:7", "abc:6"]))[0]?.title).toBe("First");
    expect(selectionTrail(book, "ws|", new Set(["abc:9"]))[0]?.title).toBe("Second");
    expect(selectionTrail(book, "other|", new Set(["abc:9"]))).toEqual([]);
    expect(selectionTrail(book, null, new Set(["abc:9"]))).toEqual([]);
    expect(selectionTrail(book, "ws|", new Set(["abc:1"]))).toEqual([]);
  });
});

describe("Who is on a board now (work.here.canvas)", () => {
  const peer = (id: string, hue: number, session = `${id}-1`) => ({ id, name: id, role: "member" as const, hue, session, at: NOW });
  const room = (o: Partial<HereRoom> = {}): HereRoom => ({
    status: "live", presence: () => [], freshPresence: () => [peer("u1", 2), peer("u1", 2, "u1-2"), peer("me", 5), peer("u2", 7)],
    scope: { self: { id: "me", name: "Me" } } as HereRoom["scope"], ...o,
  });

  it("counts the other people on the shared canvas open here, by their colours, never the person asking", () => {
    expect(boardHere({ go: "abc:1" }, { room: room(), board: null }, NOW)).toEqual({ count: 2, hues: [2, 7], at: NOW });
  });
  it("answers nothing for a bad way back, a copy board, another board open here, or a room not ready", () => {
    expect(boardHere({ go: "not a link" }, { room: room(), board: null }, NOW)).toBeNull();
    expect(boardHere({ go: "abc:1", board: "copy-1" }, { room: room(), board: "copy-1" }, NOW)).toBeNull();
    expect(boardHere({ go: "abc:1" }, { room: room(), board: "copy-1" }, NOW)).toBeNull();
    expect(boardHere({ go: "abc:1" }, { room: room(), board: undefined }, NOW)).toBeNull();
    expect(boardHere({ go: "abc:1" }, { room: null, board: null }, NOW)).toBeNull();
    for (const status of ["loading", "closed", "access-removed"] as const) expect(boardHere({ go: "abc:1" }, { room: room({ status }), board: null }, NOW)).toBeNull();
  });
});
