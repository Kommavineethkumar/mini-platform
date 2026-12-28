// @vitest-environment happy-dom
// "Move or copy to another workspace" (docs/design/move-work.md), the pure part: what an app may say of its thing, the words before the
// press, and where a moved thing is found again.
import { beforeEach, describe, expect, it } from "vitest";
import { type MoveParcel, parseWorkAsk, readMoveParcel, readTake } from "@mini/types/moveWork";
import { closedWords, forgetMoved, type Moved, movedFrom, type MovePlace, moveNotes, noteMoved } from "./moveWork";

const HOME = { workspace: "local:home" }, SIDE = { workspace: "local:side" }, TEAM = { account: "a", org: "a/acme", workspace: "a/design" };
const at = (name: string, more: Partial<MovePlace> = {}) => ({ context: HOME, name, team: false, write: true, ...more }) as MovePlace;
const raw = { key: "board", title: "Launch", kind: "board", mark: "m1", goes: ["3 tasks"], stays: [], shared: true, body: { v: 1 } };
const parcel = (more: object = {}) => readMoveParcel({ ...raw, ...more }) as MoveParcel;

describe("what an app says of its thing", () => {
  it("is read field by field, the newer ones too, and nothing else gets through", () => {
    expect(parcel()).toEqual({ ...raw, linksHere: 0 });
    expect(parcel({ onlyTeam: " For\neveryone. ", away: "Archives it.", becomes: { team: "A project.", me: "", odd: 1 }, odd: true })).toEqual({ ...raw, linksHere: 0, onlyTeam: "For everyone.", away: "Archives it.", becomes: { team: "A project." } });
    expect(parcel({ onlyTeam: 5, away: {}, becomes: "x" })).toEqual({ ...raw, linksHere: 0 });
  });
  it("names the thing a missing one was a part of only beside its key", () => {
    expect(parseWorkAsk({ act: "follow", key: "task:1", within: "board" })).toEqual({ act: "follow", key: "task:1", within: "board" });
    expect(parseWorkAsk({ act: "follow", title: "Plan", within: "board" })).toEqual({ act: "follow", title: "Plan" });
    expect(parseWorkAsk({ act: "follow", key: "task:1", within: 5 })).toBeNull();
  });
  it("hands on what the person calls the first workspace", () => {
    const ask = { token: "mf0abcde0123456789xyz", from: HOME, parcel: raw };
    expect(readTake({ ...ask, fromName: " Home\n" }, SIDE).fromName).toBe("Home");
    expect(readTake({ ...ask, fromName: 7 }, SIDE)).not.toHaveProperty("fromName");
  });
});

describe("the words before the press", () => {
  const team = at("Design", { team: true, context: TEAM });
  it("say what it becomes there and what a move does here", () => {
    const p = parcel({ away: "Moving archives this project.", becomes: { me: "Its tasks join yours.", team: "A new project." } });
    expect(moveNotes(p, team, team, true)).toEqual(["A new project.", "Moving archives this project."]);
    expect(moveNotes(p, at("Home"), at("Side"), false)).toEqual(["Its tasks join yours.", "Only you can see it there.", "Moving archives this project."]);
    expect(moveNotes(p, at("Home"), undefined, false)).toEqual(["Moving archives this project."]);
    // An app that says nothing of it gets the words it always had.
    expect(moveNotes(parcel(), team, team, true)).toEqual(["Moving takes it from everyone in Design. They can bring it back from Recently deleted."]);
    expect(moveNotes(parcel({ copyOnly: "Only a copy.", away: "x" }), team, team, true)).toEqual(["Only a copy."]);
  });
  it("say why what is for a whole team can't go where the person only looks", () => {
    const p = parcel({ onlyTeam: "For everyone." });
    expect(closedWords(p, team)).toBeNull();
    expect(closedWords(p, { ...team, write: false })).toBe("You can only look at things in Design, so this board can’t go there.");
    expect(closedWords(parcel({ onlyTeam: "For everyone.", notTeam: "Too many tasks." }), team)).toBe("Too many tasks.");
    expect([closedWords(p, at("Side")), closedWords(parcel({ notTeam: "Too long." }), team), closedWords(undefined, team)]).toEqual([null, null, null]);
  });
});

describe("where a moved thing is", () => {
  beforeEach(() => localStorage.clear());
  const went = (from: object, to: object, more: Partial<Moved> = {}): Moved => ({ app: "board", key: "mine:board", title: "Your board", from, to, toKey: "mine:board", ...more }) as Moved;

  it("is found for a part of it, by the part's own key only where that was kept", () => {
    noteMoved(went(HOME, SIDE, { parts: true }));
    noteMoved(went({ ...TEAM, project: "a/p1" }, { ...TEAM, project: "a/p2" }, { key: "board", toKey: "board" }));
    expect(movedFrom("board", HOME, { key: "mine:t1", within: "mine:board" })).toMatchObject({ to: SIDE, toKey: "mine:t1" });
    expect(movedFrom("board", { ...TEAM, project: "a/p1" }, { key: "task:t1", within: "board" })).toMatchObject({ to: { project: "a/p2" }, toKey: "board" });
    expect(movedFrom("board", HOME, { key: "mine:t1" })).toBeUndefined();
    expect(movedFrom("board", TEAM, { key: "task:t1", within: "board" })).toBeUndefined();
    forgetMoved("board", HOME, "mine:board");
    expect(movedFrom("board", HOME, { key: "mine:t1", within: "mine:board" })).toBeUndefined();
  });
  it("is never two places that send a link to each other", () => {
    noteMoved(went(HOME, SIDE, { parts: true }));
    noteMoved(went(SIDE, HOME, { parts: true }));
    expect(movedFrom("board", HOME, { key: "mine:t1", within: "mine:board" })).toBeUndefined();
    expect(movedFrom("board", SIDE, { key: "mine:t1", within: "mine:board" })?.to).toEqual(HOME);
  });
});
