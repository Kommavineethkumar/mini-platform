// The talk finds its board everywhere (Trail, Labs; src/talkBoard.ts, src/sessionWhere.ts; docs/design/trail.md "The talk finds its
// board everywhere"): a talk's session is listed with its key, so on a device whose Trail path does not know the board, Creative asks
// Canvas (`talk-board`) which board holds the talk's frame, and the talk row is that board with Open. Say only what was confirmed.
import { describe, expect, it } from "vitest";
import { TRAIL_BOARD_NOT_CONFIRMED, type TrailStop } from "@mini/kit";
import { sessionWhere, TALK_FRAME, talkStopOf } from "../src/sessionWhere";
import { keepSessionListing, listedTalkKey, talkBoardAfter, talkBoardOf, type KnownTalkBoard } from "../src/talkBoard";

const KEY = "a1b2c3d4e5f6g7h8", OTHER = "Zz9Yy8Xx7Ww6Vv5U";
const board = (title = "Launch board", back: Record<string, unknown> = { go: "f1:2" }): TrailStop => ({ from: "canvas", title, at: 1, back });
const app = (): TrailStop => ({ from: "builder", title: "Tally", at: 2, back: { project: "p1" } });
const DESIGN = { name: "Design team", back: { go: "f:1" } };

describe("talkBoardOf: Canvas's answer as Creative takes it", () => {
  it("a board with a way back Creative would open; none; anything else is no answer", () => {
    expect(talkBoardOf({ state: "known", board: DESIGN })).toEqual(DESIGN);
    expect(talkBoardOf({ state: "known", board: { name: "Copy of the board", back: { go: "f:7", board: "canvas.copy.abc" } } }))
      .toEqual({ name: "Copy of the board", back: { go: "f:7", board: "canvas.copy.abc" } });
    expect(talkBoardOf({ state: "none" })).toBeNull();
    expect(talkBoardOf({ state: "absent" })).toBeUndefined();
    // Creative's own rule for a Canvas link refuses a way back it would not open, and drops what it does not know.
    expect(talkBoardOf({ state: "known", board: { name: "Design team", back: { go: "not a link" } } })).toBeUndefined();
    expect(talkBoardOf({ state: "known", board: { name: "Design team", back: { project: "p1" } } })).toBeUndefined();
    expect(talkBoardOf({ state: "known", board: { name: "Design team", back: { go: "f:1", extra: "x" } } })).toEqual(DESIGN);
  });
});

describe("talkBoardAfter: say only what was confirmed", () => {
  const known: KnownTalkBoard = { session: "s1", key: KEY, ...DESIGN, confirmed: true };
  it("an answer always wins; none is an answer, so no board", () => {
    expect(talkBoardAfter(null, "s1", KEY, DESIGN)).toEqual(known);
    expect(talkBoardAfter(known, "s1", KEY, { name: "Copy of the board", back: { go: "f:7" } })).toEqual({ ...known, name: "Copy of the board", back: { go: "f:7" } });
    expect(talkBoardAfter(known, "s1", KEY, null)).toBeNull();
  });
  it("no answer keeps the board Canvas named before for this session and key, no longer confirmed; else nothing", () => {
    expect(talkBoardAfter(known, "s1", KEY, undefined)).toEqual({ ...known, confirmed: false });
    expect(talkBoardAfter({ ...known, confirmed: false }, "s1", KEY, undefined)).toEqual({ ...known, confirmed: false });
    expect(talkBoardAfter(null, "s1", KEY, undefined)).toBeNull();
    expect(talkBoardAfter(known, "s2", KEY, undefined)).toBeNull();
    expect(talkBoardAfter(known, "s1", OTHER, undefined)).toBeNull();
  });
});

describe("listedTalkKey: the key the list of sessions carries", () => {
  it("reads the listing App keeps open, strictly, and nothing once it closed", () => {
    const list: Record<string, unknown> = { s1: { title: "Talk: Tally", kind: "review", talk: KEY }, s2: { title: "Plain", kind: "review" }, s3: { title: "Odd", kind: "review", talk: "short" } };
    const close = keepSessionListing((s) => list[s]);
    expect(listedTalkKey("s1")).toBe(KEY);
    expect(listedTalkKey("s2")).toBeNull();
    expect(listedTalkKey("s3")).toBeNull();
    expect(listedTalkKey("nope")).toBeNull();
    // A newer list replaces it; closing an older one leaves the newer in place.
    const close2 = keepSessionListing(() => ({ talk: OTHER }));
    close();
    expect(listedTalkKey("s1")).toBe(OTHER);
    close2();
    expect(listedTalkKey("s1")).toBeNull();
    const close3 = keepSessionListing(() => { throw new Error("gone"); });
    expect(listedTalkKey("s1")).toBeNull();
    close3();
  });
});

describe("sessionWhere: the talk row from Canvas's answer", () => {
  it("talkStopOf: the path knows the talk's board only when a board sent the session", () => {
    expect(talkStopOf([board()], true)?.title).toBe("Launch board");
    expect(talkStopOf([board()], false)).toBeNull();
    expect(talkStopOf([board(), app()], true)).toBeNull();
    expect(talkStopOf([], true)).toBeNull();
    expect(talkStopOf(null, true)).toBeNull();
  });
  it("no path: the board Canvas named is the talk row, with how the cards are going and Open to the frame", () => {
    const rows = sessionWhere({ trail: [], talk: true, progress: { cards: 5, done: 3 }, talkBoard: { ...DESIGN, confirmed: true } });
    expect(rows).toEqual([{
      kind: "talk", app: "canvas", name: "Design team", state: `${TALK_FRAME} · 3 of 5 cards done`,
      open: { label: "Open", name: "Open the frame this talk is about, on Design team in Canvas", title: "Open the frame this talk is about, on Design team in Canvas", to: "canvas", params: { go: "f:1" } },
    }]);
  });
  it("no answer since: the board named before keeps its row and Open, and says Canvas did not confirm it", () => {
    const rows = sessionWhere({ talk: true, progress: { cards: 2, done: 2 }, talkBoard: { ...DESIGN, confirmed: false } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.state).toBe(`${TRAIL_BOARD_NOT_CONFIRMED} · all 2 cards done`);
    expect(rows[0]?.state).not.toContain(TALK_FRAME);
    expect(rows[0]?.open?.params).toEqual({ go: "f:1" });
  });
  it("nothing known, or not a talk: no row", () => {
    expect(sessionWhere({ talk: true })).toEqual([]);
    expect(sessionWhere({ talk: false, talkBoard: { ...DESIGN, confirmed: true } })).toEqual([]);
  });
  it("the path's board stays the talk row where the path knows it; Canvas's answer adds no second row", () => {
    const rows = sessionWhere({ trail: [board()], talk: true, talkBoard: { ...DESIGN, confirmed: true } });
    expect(rows.map((r) => [r.kind, r.name])).toEqual([["talk", "Launch board"]]);
  });
  it("comes last, after the app, as the path's talk row does", () => {
    const rows = sessionWhere({ talk: true, made: { project: "p1", name: "Tally" }, talkBoard: { ...DESIGN, confirmed: true } });
    expect(rows.map((r) => r.kind)).toEqual(["app", "talk"]);
  });
});
