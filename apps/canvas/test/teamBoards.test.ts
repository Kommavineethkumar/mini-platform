import { describe, expect, it } from "vitest";
import type { Conversation } from "@mini/types";
import { TEAM_PREFIX, boardChanges, boardRows } from "../src/boards";
import type { Shape, ShapeId } from "../src/model";
import { channelScope, chatRoomOf, conversationIn } from "../src/chat";
import { boardAsked, teamCopyOps } from "../src/teamShare";
import { besideBoard, goneWords, isBeside, isTeamBoard, newTeamBoard, onList, readTeamBoards, teamBoardProblem, type TeamBoardEntry } from "../src/teamBoards";

const ID = "canvas.team.abc123", OTHER = "canvas.team.def456";
const entry = (o: Partial<TeamBoardEntry> = {}): TeamBoardEntry => ({ title: "Launch", by: { id: "usr_asha", name: "Asha" }, at: 5, ...o });

describe("the list of the team's boards", () => {
  it("takes a board, named, renamed, removed and put back", () => {
    expect(teamBoardProblem(newTeamBoard(), entry())).toBeNull();
    expect(teamBoardProblem(ID, entry({ gone: { id: "usr_priya", name: "Priya", at: 9 } }))).toBeNull();
    expect(teamBoardProblem(ID, entry({ gone: null }))).toBeNull();
  });
  it.each([
    ["another room's id", "canvas", entry()],
    ["a person's own board", "canvas.copy.abc123", entry()],
    ["a name with a slash in it", `${TEAM_PREFIX}abc/123`, entry()],
    ["no title", ID, entry({ title: "" })],
    ["a title on two lines", ID, entry({ title: "a\nb" })],
    ["a very long title", ID, entry({ title: "x".repeat(500) })],
    ["nobody who made it", ID, { title: "Launch", at: 5 }],
    ["a time that is no number", ID, { ...entry(), at: "today" }],
    ["a removal without a person", ID, { ...entry(), gone: true }],
    ["a list", ID, []],
    ["nothing", ID, null],
  ])("refuses %s", (_what, id, value) => { expect(teamBoardProblem(id, value)).toEqual(expect.any(String)); });
  it("reads only what is valid, the oldest first, and shows what is on the list", () => {
    const read = readTeamBoards([{ id: OTHER, value: entry({ at: 9 }) }, { id: "x", value: entry() }, { id: ID, value: entry({ gone: { id: "u", name: "Priya", at: 9 } }) }]);
    expect(read.map((b) => b.id)).toEqual([ID, OTHER]);
    expect(onList(read).map((b) => b.id)).toEqual([OTHER]);
  });
  it("says who removed a board", () => {
    expect(goneWords({ id: "u1", name: "Priya" }, "u2")).toBe("Priya removed this board from the team’s list. Nothing on it was deleted.");
    expect(goneWords({ id: "u1", name: "Priya" }, "u1")).toMatch(/^You removed/);
    expect(goneWords({ id: "u1", name: " " }, undefined)).toMatch(/^Someone removed/);
  });
});

describe("what is kept beside a board", () => {
  it("is the first board's room as before, and another room for each team board", () => {
    expect(besideBoard("canvas-feedback", "canvas")).toBe("canvas-feedback");
    expect(besideBoard("canvas-feedback", ID)).toBe("canvas-feedback.team.abc123");
    expect(besideBoard("canvas-feedback", ID)).not.toBe(besideBoard("canvas-feedback", OTHER));
    expect(isBeside("canvas-feedback", "canvas-feedback")).toBe(true);
    expect(isBeside("canvas-feedback", besideBoard("canvas-feedback", ID))).toBe(true);
    expect(isBeside("canvas-feedback", "canvas-feedback.team./")).toBe(false);
    expect(isBeside("canvas-feedback", besideBoard("canvas-versions", ID))).toBe(false);
  });
  it("has names a room can have, also for the longest id", () => {
    for (const base of ["canvas-feedback", "canvas-workshop", "canvas-versions", "canvas-history"]) expect(besideBoard(base, newTeamBoard())).toMatch(/^[a-z0-9][a-z0-9._-]{0,63}$/);
  });
});

describe("the rows of the sidebar", () => {
  const args = { have: [], shared: { key: "place", title: "Design", subtitle: "Team board" }, pins: [], boards: [{ id: "canvas.copy.mine", title: "Sketches", at: 1 }], open: ID, me: "v1" };
  it("puts the team's boards after the first one and before the person's own, and says whose each is", () => {
    const rows = boardRows({ ...args, team: { canWrite: true, boards: [{ id: ID, title: "Launch" }] } });
    expect(rows.map((r) => [r.title, r.subtitle])).toEqual([["Design", "Team board"], ["Launch", "Team board"], ["Sketches", "Board on this device"]]);
    expect(rows[1]?.actions?.map((a) => a.id)).toEqual(["rename", "remove"]);
  });
  it("tells a person's own board from the team's of the same name", () => {
    const named = (team: string) => boardRows({ ...args, team: { canWrite: true, boards: [{ id: ID, title: team }] } }).map((r) => r.title);
    expect(named("Sketches")).toEqual(["Design", "Sketches", "Sketches (only you)"]);
    expect(named("Launch")).toEqual(["Design", "Launch", "Sketches"]);
  });
  it("offers a viewer nothing to change on them", () => {
    const rows = boardRows({ ...args, team: { canWrite: false, boards: [{ id: ID, title: "Launch" }] } });
    expect(rows[1]?.actions ?? []).toEqual([]);
  });
  it("keeps the team's rows while the list is still being read", () => {
    const have = boardRows({ ...args, team: { canWrite: true, boards: [{ id: ID, title: "Launch" }] } });
    const rows = boardRows({ ...args, team: null });
    expect(boardChanges(have, rows, true, false).remove).toEqual([]);
    expect(boardChanges(have, rows, true, true).remove).toEqual([ID]);
  });
});

describe("a mention in a team board's chat", () => {
  const here = { kind: "workspace" as const, workspaceId: "acc_1/ws_1" };
  it("finds the board whose chat it is, only in this place", () => {
    const scope = channelScope(here) as Conversation["scope"] | null;
    if (!scope) throw new Error("no scope");
    expect(conversationIn({ chat: true, conversation: "c_1" })).toBe("c_1");
    expect(conversationIn({ conversation: "c_1" })).toBeNull();
    expect(chatRoomOf({ title: `canvas:${ID}`, scope }, here)).toBe(ID);
    expect(chatRoomOf({ title: "Lunch", scope }, here)).toBeNull();
    expect(chatRoomOf({ title: `canvas:${ID}`, scope }, { ...here, workspaceId: "acc_1/ws_2" })).toBeNull();
  });
});

describe("going to a board, and giving the team one", () => {
  it("reads the team board, or the person's own, that view params name", () => {
    expect(boardAsked({ board: ID })).toBe(ID);
    expect(boardAsked({ board: "canvas.copy.abc" })).toBe("canvas.copy.abc");
    for (const p of [{}, null, [], { board: "canvas.boards" }, { board: "canvas.team.X" }]) expect(boardAsked(p)).toBeNull();
    expect(isTeamBoard("canvas.boards")).toBe(false);
  });
  it("copies every shape, and leaves out where on this computer it came from", () => {
    const shape = (o: object): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "accent", stroke: "accent", ...o }) as Shape;
    const doc = new Map<ShapeId, Shape>([
      ["a:1", shape({})],
      ["a:2", shape({ source: { kind: "note", ref: "Private.md", title: "Private", at: 1 } })],
    ]);
    const ops = teamCopyOps(doc);
    expect(ops.filter((o) => o.op === "set")).toHaveLength(2);
    expect(JSON.stringify(ops)).not.toContain("Private");
  });
});
