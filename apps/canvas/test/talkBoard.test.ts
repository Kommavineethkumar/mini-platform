// The talk finds its board everywhere (Trail, Labs; src/talkBoard.ts, work.feedback.canvas 1.9 `talk-board`; docs/design/trail.md
// "The talk finds its board everywhere"). Creative asks, with a talk's key alone, which board here holds the frame that talk is about;
// Canvas answers the board's name and its way back to the frame, and nothing else.
import { describe, expect, it } from "vitest";
import type { BoxShape as Shape, Doc, ShapeId } from "../src/model";
import { boardsHere, COPY_NAME } from "../src/sessionBoards";
import { readTalkBoard, talkBoard, frameWithTalk, type TalkBoardPane } from "../src/talkBoard";
import type { TalkRecord } from "../src/talkAgain";

const A = "aaaaaaaa11111111", B = "bbbbbbbb22222222";
const SCOPE = { key: "workspace:ws_1", workspaceId: "ws_1", label: { workspace: "Design team" } } as const;
const HERE = boardsHere(SCOPE as never);
const COPY = `${HERE.copies}abc`;
const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "accent", stroke: "accent", ...o });
const frame = (o: Partial<Shape> = {}): Shape => shape({ kind: "frame", w: 360, h: 480, fill: "none", stroke: "neutral", text: "Tally", ...o });
const doc = (entries: [string, Shape][]): Doc => new Map(entries.map(([id, s]) => [id as ShapeId, s]));
const record = (o: Partial<TalkRecord> = {}): TalkRecord => ({ board: HERE.shared, frame: "f:1", key: A, sent: ["Only in this frame: the button “Export”"], at: 5, ...o });

describe("talkBoard: which board here holds the talk's frame", () => {
  it("the shared board's frame carrying the key: the board's name and the way back to that frame, nothing else", () => {
    const shared = doc([["f:1", frame({ text: "Pricing page, secret draft", talk: { key: A } } as never)], ["f:2", frame()], ["n:1", shape({ text: "Card words" })]]);
    const out = talkBoard({ key: A, here: HERE, shared, talks: [] });
    expect(out).toEqual({ name: "Design team", back: { go: "f:1" } });
    // Words only: no frame name, no card words, no person.
    expect(JSON.stringify(out)).not.toMatch(/Pricing|secret|Card words|Tally/);
  });
  it("a key no frame carries is none; only a frame's key counts, read strictly", () => {
    const shared = doc([["f:1", frame({ talk: { key: B } } as never)], ["r:1", shape({ talk: { key: A } } as never)], ["f:2", frame({ talk: { key: A, by: "Asha" } } as never)]]);
    expect(talkBoard({ key: A, here: HERE, shared, talks: [] })).toBeNull();
    expect(talkBoard({ key: "short", here: HERE, shared: doc([["f:1", frame({ talk: { key: "short" } } as never)]]), talks: [] })).toBeNull();
  });
  it("two frames carrying one key (against the rules): the lowest id, the same on every device", () => {
    const shared = doc([["f:9", frame({ talk: { key: A } } as never)], ["f:3", frame({ talk: { key: A } } as never)]]);
    expect(frameWithTalk(shared, A)).toBe("f:3");
  });
  it("this device's record answers for a board not read here, and for a frame the board still holds with no other key", () => {
    expect(talkBoard({ key: A, here: HERE, shared: null, talks: [record()] })).toEqual({ name: "Design team", back: { go: "f:1" } });
    expect(talkBoard({ key: A, here: HERE, shared: doc([["f:1", frame()]]), talks: [record()] })).toEqual({ name: "Design team", back: { go: "f:1" } });
    // The board's key wins: the frame carries another talk. Or the frame is gone from the board read here.
    expect(talkBoard({ key: A, here: HERE, shared: doc([["f:1", frame({ talk: { key: B } } as never)]]), talks: [record()] })).toBeNull();
    expect(talkBoard({ key: A, here: HERE, shared: doc([]), talks: [record()] })).toBeNull();
    expect(talkBoard({ key: A, here: HERE, shared: doc([["f:1", shape({})]]), talks: [record()] })).toBeNull();
    // Another talk's record is not this one.
    expect(talkBoard({ key: A, here: HERE, shared: null, talks: [record({ key: B })] })).toBeNull();
  });
  it("a copy on this device in this workspace answers as a copy; a board Creative cannot open from here does not", () => {
    expect(talkBoard({ key: A, here: HERE, shared: null, talks: [record({ board: COPY, frame: "f:7" })] }))
      .toEqual({ name: COPY_NAME, back: { go: "f:7", board: "canvas.copy.abc" } });
    expect(talkBoard({ key: A, here: HERE, shared: null, copy: { board: COPY, doc: doc([]) }, talks: [record({ board: COPY, frame: "f:7" })] })).toBeNull();
    expect(talkBoard({ key: A, here: HERE, shared: null, talks: [record({ board: "workspace:ws_2|" })] })).toBeNull();
    expect(talkBoard({ key: A, here: HERE, shared: null, talks: [record({ board: "personal:ws_2|canvas.copy.abc" })] })).toBeNull();
  });
});

describe("readTalkBoard: `talk-board` as served", () => {
  const pane = (o: Partial<TalkBoardPane> = {}): TalkBoardPane => ({
    scope: () => SCOPE as never, shared: async () => null, copy: () => null, talks: async () => [], ...o,
  });
  it("answers { board }, {} for none, and null when this device cannot be read", async () => {
    const shared = doc([["f:1", frame({ talk: { key: A } } as never)]]);
    expect(await readTalkBoard(A, pane({ shared: async () => shared }))).toEqual({ board: { name: "Design team", back: { go: "f:1" } } });
    expect(await readTalkBoard(B, pane({ shared: async () => shared }))).toEqual({});
    // The shared board cannot be read: the record still answers; a board that throws is read as not read.
    expect(await readTalkBoard(A, pane({ shared: async () => { throw new Error("gone"); }, talks: async () => [record()] }))).toEqual({ board: { name: "Design team", back: { go: "f:1" } } });
    expect(await readTalkBoard(A, pane({ scope: () => null }))).toBeNull();
    expect(await readTalkBoard(A, pane({ talks: async () => { throw new Error("kv"); } }))).toBeNull();
    expect(await readTalkBoard("../k", pane())).toBeNull();
  });
  it("reads the shared board of the scope it was asked in", async () => {
    const asked: string[] = [];
    await readTalkBoard(A, pane({ shared: async (k) => { asked.push(k); return null; } }));
    expect(asked).toEqual(["workspace:ws_1"]);
  });
});
