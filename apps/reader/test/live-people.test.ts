import { describe, expect, it } from "vitest";
import { arrivalWords, markSeen, noteKey, pageHere, parseSignal, placeWords, readersOf, readNews, replyKeyOf, roomName, scopeFits, shownName, signalOf, type PeerLike } from "../src/live/people";
import type { Note, ReviewView } from "../src/review";

const peer = (over: Partial<PeerLike> = {}): PeerLike => ({ id: "u2", name: "Asha Rao", role: "member", session: "s2", hue: 1, live: signalOf(2, 3, 0), ...over });

describe("what a peer's presence says", () => {
  it("reads what signalOf writes", () => {
    expect(parseSignal(signalOf(2, 14, 3))).toEqual({ place: { revision: 2, page: 14 }, wrote: 3 });
  });
  it("counts anything unusable as not given", () => {
    for (const live of [undefined, null, 4, "x", [], [1, 2], { rev: 1 }, { rev: 0, page: 1 }, { rev: 1, page: 1.5 }, { rev: "1", page: 1 }, { rev: 1, page: Number.NaN }, { rev: 1, page: 1e12 }]) {
      expect(parseSignal(live).place).toBeNull();
    }
    for (const wrote of [-1, "2", 1.5, Number.POSITIVE_INFINITY, {}, 1e12]) expect(parseSignal({ rev: 1, page: 1, wrote }).wrote).toBe(0);
  });
  it("carries three numbers and nothing else", () => {
    expect(Object.entries(signalOf(1, 2, 3)).every(([, v]) => typeof v === "number")).toBe(true);
    expect(Object.keys(signalOf(1, 2, 3))).toEqual(["rev", "page", "wrote"]);
  });
  it("shows a name as plain words, whatever was sent", () => {
    expect(shownName("  Asha\n\u202eRao ")).toBe("Asha Rao");
    expect(shownName("\u200b\u200b")).toBe("A teammate");
    expect(shownName(undefined)).toBe("A teammate");
    expect(shownName("x".repeat(500))).toHaveLength(60);
  });
});

describe("the people here", () => {
  it("is one row a person, where they last moved, without this person or a window that says no place", () => {
    const peers = [peer({ session: "old" }), peer({ session: "new", live: signalOf(2, 9, 0) }), peer({ id: "me", session: "mine2" }), peer({ id: "u3", name: "Ravi", session: "s3", live: { rev: "2" } }), peer({ id: "", session: "s4" })];
    const moved = new Map([["old", 1], ["new", 2]]);
    expect(readersOf(peers, "me", moved).map((r) => [r.id, r.place.page])).toEqual([["u2", 9]]);
    expect(readersOf(peers, "me", new Map([["old", 5], ["new", 2]])).map((r) => r.place.page)).toEqual([3]);
  });
  it("is in order of name", () => {
    expect(readersOf([peer({ id: "b", name: "Ravi" }), peer({ id: "a", name: "Asha", session: "x" })], "me", new Map()).map((r) => r.name)).toEqual(["Asha", "Ravi"]);
  });
  it("gives a page to go to only on the revision shown here, and inside it", () => {
    const [r] = readersOf([peer()], "me", new Map());
    if (!r) throw new Error("no reader");
    expect(pageHere(r, 2, 10)).toBe(3);
    expect(pageHere(r, 1, 10)).toBeNull();
    expect(pageHere(r, 2, 2)).toBeNull();
    expect(placeWords(r, 2, 10)).toBe("page 3");
    expect(placeWords(r, 1, 10)).toBe("on revision 2, page 3");
    expect(placeWords(r, 2, 2)).toBe("here");
  });
});

describe("the room", () => {
  it("has a name every room accepts", () => {
    expect(roomName("a".repeat(64))).toMatch(/^[a-z0-9][a-z0-9._-]{0,63}$/);
  });
  it("is joined only from the review's own project", () => {
    const at = { account: "a", org: "o", workspace: "a/w", project: "p" };
    const scope = { kind: "project", account: "a", orgId: "o", workspaceId: "a/w", projectId: "p", self: { id: "u", name: "U" }, capabilities: { canRead: true } };
    expect(scopeFits(scope, at)).toBe(true);
    expect(scopeFits(undefined, at)).toBe(false);
    for (const other of [{ kind: "workspace" }, { kind: "personal" }, { account: "b" }, { orgId: "x" }, { workspaceId: "a/x" }, { projectId: "q" }, { self: undefined }, { capabilities: { canRead: false } }]) {
      expect(scopeFits({ ...scope, ...other }, at)).toBe(false);
    }
  });
});

const author = (id: string) => ({ id, name: id === "me" ? "Me" : id });
const note = (id: string, by: string, replies: { id: string; by: string }[] = []) => ({ id, author: author(by), replies: replies.map((r) => ({ id: r.id, author: author(r.by) })) }) as unknown as Note;
const view = (comments: Note[], latestRevision = 1, id = "r1") => ({ review: { id, latestRevision }, revisions: [], comments }) as unknown as ReviewView;

describe("what is new", () => {
  it("is nothing on opening, then what others add", () => {
    const start = readNews(null, view([note("1", "Asha")]), "me");
    expect(start.news.fresh.size).toBe(0);
    const next = readNews(start.news, view([note("1", "Asha", [{ id: "a", by: "Ravi" }]), note("2", "me"), note("3", "Asha")]), "me");
    expect([...next.news.fresh]).toEqual([replyKeyOf("a"), noteKey("3")]);
    expect(arrivalWords(next.came)).toBe("1 new comment and 1 new reply from Asha and Ravi.");
    // The same view again brings nothing, and the same object back.
    const again = readNews(next.news, view([note("1", "Asha", [{ id: "a", by: "Ravi" }]), note("2", "me"), note("3", "Asha")]), "me");
    expect(again.news).toBe(next.news);
    expect(arrivalWords(again.came)).toBe("");
    const seen = markSeen(next.news, [noteKey("3")]);
    expect([...seen.fresh]).toEqual([replyKeyOf("a")]);
    expect(markSeen(seen, [noteKey("3")])).toBe(seen);
  });
  it("marks nothing without knowing who this person is, and starts again for another review", () => {
    const start = readNews(null, view([]), undefined);
    const next = readNews(start.news, view([note("1", "Asha")]), undefined);
    expect(next.news.fresh.size).toBe(0);
    expect(readNews(next.news, view([note("9", "Asha")], 1, "r2"), "me").news.fresh.size).toBe(0);
  });
  it("is said in one sentence", () => {
    expect(arrivalWords({ comments: ["Asha"], replies: [] })).toBe("New comment from Asha.");
    expect(arrivalWords({ comments: [], replies: ["Asha", "Asha"] })).toBe("2 new replies from Asha.");
    expect(arrivalWords({ comments: ["A", "B", "C", "D"], replies: [] })).toBe("4 new comments from A, B and 2 others.");
    expect(arrivalWords({ comments: [], replies: [], revision: 3 })).toBe("Revision 3 is available.");
  });
  it("says a new revision once", () => {
    const start = readNews(null, view([], 1), "me");
    const next = readNews(start.news, view([], 2), "me");
    expect(next.came.revision).toBe(2);
    expect(readNews(next.news, view([], 2), "me").came.revision).toBeUndefined();
  });
});
