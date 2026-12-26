// The talk in Where this app is (Trail, Labs; src/talkAgain.ts `talkKeyFor`, `readTalkKeyIn`; work.feedback.canvas 1.8 `talk-key`).
// Builder asks, with the project of an app made from a frame here, for the key of the talk about that frame. Canvas answers only
// for a frame it keeps as that app's sketch (sketchMade.ts), the newest such talk, and only the opaque key.
import { describe, expect, it } from "vitest";
import type { TrailEntry } from "@mini/kit";
import { madeKey } from "../src/sketchMade";
import { readTalkKeyIn, storedTalks, talkKeyFor, TALKS_KEY, type TalkRecord } from "../src/talkAgain";
import { TRAIL_BOOK_KEY } from "../src/trail";

const BOARD = "personal:ws_1|";
const COPY = "personal:ws_1|canvas.copy.abc";
const K1 = "a1b2c3d4e5f6g7h8";
const K2 = "Zz9Yy8Xx7Ww6Vv5U";
const made = (board: string, project: string, frame: string, at = 10): TrailEntry => ({
  key: madeKey(board, project), ids: [frame], trail: [{ from: "builder", title: "Tally", at, back: { project } }],
});
const talk = (board: string, frame: string, key: string, at: number): TalkRecord => ({ board, frame, key, sent: ["Only in this frame: the button “Export”"], at });

describe("talkKeyFor: the talk about the frame an app was made from", () => {
  it("finds the talk about the frame this device keeps as that app's sketch, and only that one", () => {
    const book = [made(BOARD, "prj_tally", "f:1")];
    expect(talkKeyFor(book, [talk(BOARD, "f:1", K1, 5)], "prj_tally")).toBe(K1);
    // Another frame on the same board, the same frame on another board, or another app: no talk of this app's.
    expect(talkKeyFor(book, [talk(BOARD, "f:2", K1, 5)], "prj_tally")).toBeNull();
    expect(talkKeyFor(book, [talk(COPY, "f:1", K1, 5)], "prj_tally")).toBeNull();
    expect(talkKeyFor(book, [talk(BOARD, "f:1", K1, 5)], "prj_other")).toBeNull();
    expect(talkKeyFor([], [talk(BOARD, "f:1", K1, 5)], "prj_tally")).toBeNull();
    expect(talkKeyFor(book, [], "prj_tally")).toBeNull();
  });
  it("of two boards that each keep a sketch of the app, the newest talk", () => {
    const book = [made(BOARD, "prj_tally", "f:1"), made(COPY, "prj_tally", "f:7")];
    expect(talkKeyFor(book, [talk(BOARD, "f:1", K1, 5), talk(COPY, "f:7", K2, 9)], "prj_tally")).toBe(K2);
    expect(talkKeyFor(book, [talk(BOARD, "f:1", K1, 12), talk(COPY, "f:7", K2, 9)], "prj_tally")).toBe(K1);
  });
  it("an entry that is not the app's (its last stop another app or project) is not a sketch of it", () => {
    const odd: TrailEntry = { ...made(BOARD, "prj_tally", "f:1"), trail: [{ from: "creative", title: "Review", at: 1, back: { session: "s1", title: "Review", kind: "review" } }] };
    expect(talkKeyFor([odd], [talk(BOARD, "f:1", K1, 5)], "prj_tally")).toBeNull();
  });
});

describe("readTalkKeyIn: `talk-key` on this device's kv", () => {
  const kv = (data: Record<string, unknown>) => ({ get: async (k: string) => data[k] });
  it("answers { key }, {} for none, and null when it cannot read", async () => {
    const both = { [TRAIL_BOOK_KEY]: [made(BOARD, "prj_tally", "f:1")], [TALKS_KEY]: storedTalks([talk(BOARD, "f:1", K1, 5)]) };
    expect(await readTalkKeyIn(kv(both) as never, "prj_tally")).toEqual({ key: K1 });
    expect(await readTalkKeyIn(kv(both) as never, "prj_other")).toEqual({});
    expect(await readTalkKeyIn(kv({}) as never, "prj_tally")).toEqual({});
    expect(await readTalkKeyIn(undefined, "prj_tally")).toBeNull();
    expect(await readTalkKeyIn({ get: async () => { throw new Error("gone"); } } as never, "prj_tally")).toBeNull();
    // A talk record off the rules is no talk.
    expect(await readTalkKeyIn(kv({ ...both, [TALKS_KEY]: { v: 1, talks: [{ ...talk(BOARD, "f:1", K1, 5), by: "Asha" }] } }) as never, "prj_tally")).toEqual({});
  });
});
