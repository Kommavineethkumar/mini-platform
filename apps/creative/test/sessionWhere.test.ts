// Where this session is (Trail, Labs; src/sessionWhere.ts): which places a session connects to, in one order, with their state in
// words and one action that only opens. Rows only for places this device knows; the room only gives them words.
import { describe, expect, it } from "vitest";
import type { TrailStop } from "@mini/kit";
import {
  BOARD_SKETCH, boardsAfter, boardWords, changedWords, MADE_FROM_SKETCH, OLDER_ON_BOARD, progressWords, REVIEWING, sessionFacts, sessionWhere, SHOWS_SESSION, STARTED_HERE,
  TALK_FRAME, UPDATE, WAS_HERE, whereLabel, IN_STEP_PARAM, inStepHint,
} from "../src/sessionWhere";

const board = (title = "Launch board", back: Record<string, unknown> | null = { go: "f1:2" }): TrailStop => ({ from: "canvas", title, at: 1, ...(back ? { back } : {}) });
const app = (title = "Tally", back: Record<string, unknown> | null = { project: "p1" }): TrailStop => ({ from: "builder", title, at: 2, ...(back ? { back } : {}) });
const card = (lane: string, o: Record<string, unknown> = {}) => ({ t: "card", text: "A card", lane, by: { id: "u1", name: "Ana" }, at: 1, ...o });
const outline = (title: string) => ({ t: "outline", app: "builder", outline: { title, groups: [{ title: "Buttons", items: ["Save"] }] }, at: 3 });
const sketch = { t: "sketch", from: "canvas", title: "Sign up", screen: [{ k: "button", t: "Save" }], at: 1 };

describe("sessionWhere", () => {
  it("knows nothing without a path or a record, even when the room describes an app", () => {
    expect(sessionWhere({})).toEqual([]);
    expect(sessionWhere({ trail: [], appName: "Tally", sketched: true, changed: 2 })).toEqual([]);
  });

  it("lists the board a session started from, with Open through its way back", () => {
    expect(sessionWhere({ trail: [board()] })).toEqual([{
      kind: "board", app: "canvas", name: "Launch board", state: STARTED_HERE,
      open: { label: "Open", title: "Open Launch board in Canvas", to: "canvas", params: { go: "f1:2" } },
    }]);
    expect(sessionWhere({ trail: [board()], sketched: true })[0]?.state).toBe(BOARD_SKETCH);
  });

  it("names the app a review is about as Builder last described it, with the cards changed there", () => {
    const rows = sessionWhere({ trail: [board("Spring board"), app("Old name")], appName: "Tally", changed: 2 });
    expect(rows.map((r) => r.kind)).toEqual(["board", "app"]);
    expect(rows[0]?.state).toBe(WAS_HERE);
    expect(rows[1]).toEqual({
      kind: "app", app: "builder", name: "Tally", state: `${REVIEWING} · 2 cards changed in Builder`,
      open: { label: "Open", title: "Open Tally in Builder", to: "builder", params: { project: "p1" } },
    });
    expect(sessionWhere({ trail: [app()] })[0]?.state).toBe(STARTED_HERE);
    expect(sessionWhere({ trail: [app(), board()] })[0]?.kind).toBe("board");
    expect(sessionWhere({ trail: [app(), board()] })[1]?.state).toBe(WAS_HERE);
  });

  it("lists the app a sketch's review followed into, in place of any Builder stop", () => {
    const rows = sessionWhere({ trail: [app("Older app", { project: "p0" }), board("Sign up")], sketched: true, made: { project: "p9", name: "Signup" } });
    expect(rows.map((r) => [r.kind, r.name, r.state])).toEqual([["board", "Sign up", BOARD_SKETCH], ["app", "Signup", MADE_FROM_SKETCH]]);
    expect(rows[1]?.open?.params).toEqual({ project: "p9" });
    // With no path at all, the record alone is a place.
    expect(sessionWhere({ made: { project: "p9", name: "Signup" } }).map((r) => r.kind)).toEqual(["app"]);
  });

  it("makes the board a talk came from its talk row, last, with how its cards are going", () => {
    const rows = sessionWhere({ trail: [app(), board("Sign up")], talk: true, progress: { cards: 5, done: 3 } });
    expect(rows.map((r) => r.kind)).toEqual(["app", "talk"]);
    expect(rows[1]).toEqual({
      kind: "talk", app: "canvas", name: "Sign up", state: `${TALK_FRAME} · 3 of 5 cards done`,
      open: { label: "Open", title: "Open Sign up in Canvas", to: "canvas", params: { go: "f1:2" } },
    });
    expect(sessionWhere({ trail: [board()], talk: true })[0]?.state).toBe(TALK_FRAME);
    // A talk record for a session whose sender was not the board: the board stays a board row.
    expect(sessionWhere({ trail: [board(), app()], talk: true }).map((r) => r.kind)).toEqual(["board", "app"]);
  });

  it("adds each board Canvas says shows the session in the board position, with Open when nothing says which session", () => {
    const shown = [{ name: "Design team", older: true, back: { go: "f:3" } }, { name: "Copy of the board", back: { go: "f:7", board: "canvas.copy.abc" } }];
    const rows = sessionWhere({ trail: [app()], boards: shown });
    expect(rows.map((r) => [r.kind, r.name, r.state, r.open?.label, r.open?.params])).toEqual([
      ["board", "Design team", OLDER_ON_BOARD, "Open", { go: "f:3" }],
      ["board", "Copy of the board", SHOWS_SESSION, "Open", { go: "f:7", board: "canvas.copy.abc" }],
      ["app", "Tally", STARTED_HERE, "Open", { project: "p1" }],
    ]);
    // No path at all: a board alone is a place.
    expect(sessionWhere({ boards: [shown[1] as (typeof shown)[number]] }).map((r) => [r.kind, r.state])).toEqual([["board", SHOWS_SESSION]]);
    // Without the session's id there is no hint to send: Open only.
    expect(rows.every((r) => r.open?.label === "Open")).toBe(true);
    expect(boardWords({ older: true })).toBe("Older version on the board");
    expect(boardWords({ older: false })).toBe("Shows this session");
    expect(boardWords({})).toBe("Shows this session");
  });

  it("Update from the session: only an older board offers Update, the same way back with Canvas's hint, named in words", () => {
    const shown = [{ name: "Design team", older: true, back: { go: "f:3" } }, { name: "Copy of the board", older: false, back: { go: "f:7", board: "canvas.copy.abc" } }, { name: "Elsewhere", back: { go: "f:9" } }];
    const rows = sessionWhere({ session: "s-kept", trail: [app()], boards: shown });
    expect(rows.map((r) => [r.name, r.state, r.open?.label, r.open?.params])).toEqual([
      ["Design team", OLDER_ON_BOARD, UPDATE, { go: "f:3", inStep: { v: 1, session: "s-kept" } }],
      ["Copy of the board", SHOWS_SESSION, "Open", { go: "f:7", board: "canvas.copy.abc" }],
      ["Elsewhere", SHOWS_SESSION, "Open", { go: "f:9" }],
      ["Tally", STARTED_HERE, "Open", { project: "p1" }],
    ]);
    expect(rows[0]?.open).toMatchObject({ name: "Update Design team in Canvas", title: "Opens Design team in Canvas, ready to bring in the session's new cards", to: "canvas" });
    // Open rows are as they were: no accessible name of their own, the title names them.
    expect(rows[1]?.open?.name).toBeUndefined();
    // The board the session came from, also older: that one row offers Update, through its own way back.
    const merged = sessionWhere({ session: "s-kept", trail: [board()], boards: [{ name: "Design team", older: true, back: { go: "f:3" } }] });
    expect(merged.map((r) => [r.state, r.open?.label, r.open?.params])).toEqual([[`${STARTED_HERE} · ${OLDER_ON_BOARD}`, UPDATE, { go: "f1:2", inStep: inStepHint("s-kept") }]]);
    // Not older: plain Open, even with the session's id.
    expect(sessionWhere({ session: "s-kept", trail: [board()] })[0]?.open?.label).toBe("Open");
    // A board row with no way back stays words only.
    expect(sessionWhere({ session: "s-kept", trail: [board("Board", null)], boards: [{ name: "Design team", older: true, back: { go: "f:3" } }] })[0]?.open).toBeNull();
    expect(IN_STEP_PARAM).toBe("inStep");
  });

  it("merges a board that is also the board the session came from into that one row", () => {
    const rows = sessionWhere({ trail: [board()], boards: [{ name: "Design team", older: true, back: { go: "f:3" } }] });
    expect(rows).toEqual([{
      kind: "board", app: "canvas", name: "Launch board", state: `${STARTED_HERE} · ${OLDER_ON_BOARD}`,
      open: { label: "Open", title: "Open Launch board in Canvas", to: "canvas", params: { go: "f1:2" } },
    }]);
    // A copy is another board: two rows.
    const two = sessionWhere({ trail: [board()], boards: [{ name: "Copy of the board", back: { go: "f:7", board: "canvas.copy.abc" } }] });
    expect(two.map((r) => [r.name, r.state])).toEqual([["Launch board", STARTED_HERE], ["Copy of the board", SHOWS_SESSION]]);
    // The origin on a copy merges with that copy.
    const copy = sessionWhere({ trail: [board("Launch board", { go: "f1:2", board: "canvas.copy.abc" })], boards: [{ name: "Copy of the board", older: false, back: { go: "f:7", board: "canvas.copy.abc" } }] });
    expect(copy.map((r) => [r.name, r.state])).toEqual([["Launch board", `${STARTED_HERE} · ${SHOWS_SESSION}`]]);
    // Without an answer, today's rows.
    expect(sessionWhere({ trail: [board()], boards: null })).toEqual(sessionWhere({ trail: [board()] }));
  });

  it("keeps a stop with no way back as words only", () => {
    expect(sessionWhere({ trail: [board("Board", null)] })[0]?.open).toBeNull();
  });

  it("says counts in plain words", () => {
    expect(changedWords(0)).toBe("");
    expect(changedWords(1)).toBe("1 card changed in Builder");
    expect(progressWords({ cards: 0, done: 0 })).toBe("");
    expect(progressWords({ cards: 1, done: 1 })).toBe("1 of 1 card done");
    expect(progressWords({ cards: 4, done: 4 })).toBe("All 4 cards done");
    expect(progressWords({ cards: 4, done: 9 })).toBe("All 4 cards done");
    // After a " · " in a row, the same words as Canvas's line: "all 4 cards done".
    expect(progressWords({ cards: 4, done: 4 }, true)).toBe("all 4 cards done");
    expect(sessionWhere({ trail: [board()], talk: true, progress: { cards: 4, done: 4 } })[0]?.state).toBe(`${TALK_FRAME} · all 4 cards done`);
    expect(whereLabel("Spring launch")).toBe("Where Spring launch is");
    expect(whereLabel("  ")).toBe("Where this session is");
  });
});

describe("sessionFacts", () => {
  it("reads the sketch, the app's name, changed cards and how the cards about a part are going", () => {
    const entries = [
      { id: "sketch", value: sketch },
      { id: "o:builder", value: outline("Tally") },
      { id: "c1", value: card("change", { changed: { at: 5, app: "Tally" }, about: { k: "button", t: "Save" } }) },
      { id: "c2", value: card("good", { about: { k: "button", t: "Save" } }) },
      { id: "c3", value: card("change", { about: { k: "field", t: "Email" } }) },
      { id: "c4", value: card("change", { changed: null }) },
      { id: "c5", value: { t: "card", text: "What changed in Tally", lane: "change", at: 1, fromApp: { app: "builder", at: 1 } } },
    ];
    expect(sessionFacts("review", entries)).toEqual({ sketched: true, appName: "Tally", changed: 1, progress: { cards: 3, done: 2 } });
  });

  it("says nothing it cannot read", () => {
    expect(sessionFacts("review", [{ id: "o:builder", value: { t: "outline", app: "builder" } }, { id: "sketch", value: { t: "sketch" } }]))
      .toEqual({ sketched: false, appName: null, changed: 0, progress: { cards: 0, done: 0 } });
  });
});

describe("Say only what was confirmed", () => {
  const OLDER = { name: "Design team", older: true, back: { go: "f:3" } };
  const COPY = { name: "Copy of the board", older: false, back: { go: "f:7", board: "canvas.copy.abc" } };

  it("keeps the boards Canvas named before, no longer confirmed, when it gives no answer; an answer always wins", () => {
    const known = boardsAfter(null, "s1", [OLDER, COPY]);
    expect(known).toEqual({ session: "s1", list: [OLDER, COPY], confirmed: true });
    expect(boardsAfter(known, "s1", null)).toEqual({ session: "s1", list: [OLDER, COPY], confirmed: false });
    expect(boardsAfter(boardsAfter(known, "s1", null), "s1", [COPY])).toEqual({ session: "s1", list: [COPY], confirmed: true });
    // Never named, named for another session, or named none: nothing to keep.
    expect(boardsAfter(null, "s1", null)).toBeNull();
    expect(boardsAfter(known, "s2", null)).toBeNull();
    expect(boardsAfter(boardsAfter(null, "s1", []), "s1", null)).toBeNull();
  });

  it("a board Canvas did not confirm now says so, in place of its remembered state, and offers Open, never Update", () => {
    const rows = sessionWhere({ session: "s1", trail: [app()], boards: [OLDER, COPY], boardsConfirmed: false });
    expect(rows.map((r) => [r.kind, r.name, r.state, r.open?.label, r.open?.params])).toEqual([
      ["board", "Design team", "Canvas board not confirmed", "Open", { go: "f:3" }],
      ["board", "Copy of the board", "Canvas board not confirmed", "Open", { go: "f:7", board: "canvas.copy.abc" }],
      ["app", "Tally", STARTED_HERE, "Open", { project: "p1" }],
    ]);
    // The board the session came from keeps its own words, and says the rest is not confirmed.
    const merged = sessionWhere({ session: "s1", trail: [board()], boards: [OLDER], boardsConfirmed: false });
    expect(merged.map((r) => [r.state, r.open?.label, r.open?.params])).toEqual([[`${STARTED_HERE} · Canvas board not confirmed`, "Open", { go: "f1:2" }]]);
    // Nothing anywhere claims what Canvas shows now.
    for (const r of [...rows, ...merged]) expect(r.state).not.toMatch(/Shows this session|Older version on the board/);
  });
});
