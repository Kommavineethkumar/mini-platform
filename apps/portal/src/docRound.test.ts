import { describe, expect, it } from "vitest";
import * as reader from "../../reader/src/looks/model";
import { changesBetween } from "./docChanges";
import { needOf, roundsFor } from "./docNeeds";
import type { ReviewDetail, ReviewNote, RevisionText } from "./docReview";
import { answerId, answerValue, askedWords, askId, askValue, dealtBody, nextStep, nextWords, noteState, roomOf, standingOf, standingWords, STILL_OPEN, waitsFor, whoCanReview, type Entry, type Room } from "./docRound";

const ASHA = { id: "asha", name: "Asha" }, BEN = { id: "ben", name: "Ben" }, CHEN = { id: "chen", name: "Chen" };
const hash = (n: number) => String(n).repeat(64);
const note = (id: string, by = BEN, revision = 1, replies: [typeof ASHA, string][] = []): ReviewNote => ({
  id, revision, body: `${id} says`, author: by, outdated: false, anchor: { kind: "page", page: 1, quote: null }, onLatest: { revision, state: "current", pages: [1] },
  cites: { text: "" }, reference: { reviewId: "drv", revision, page: 1 }, replies: replies.map(([author, body], i) => ({ id: `${id}${i}`, body, author, cites: { text: "" } })),
});
const doc = (latest = 1, comments: ReviewNote[] = []): ReviewDetail => ({
  review: { id: "drv", projectId: "p", title: "Plan", latestRevision: latest, createdBy: ASHA },
  revisions: Array.from({ length: latest }, (_, i) => ({ revision: i + 1, sha256: hash(i + 1), createdAt: (i + 1) * 100, createdBy: ASHA })), comments,
});
const entry = (id: string, by: string, value: unknown, at: number): Entry => ({ id, by, value, at, seq: at });
const ask = (people = [BEN], at = 110, o: Parameters<typeof askValue>[2] = {}, by = ASHA) => entry(askId(by.id, "drv"), by.id, askValue(by, people, o), at);
const answer = (who: typeof BEN, rev: number, says: "good" | "changes", line = "", at = 120, had?: Entry) => entry(answerId(who.id, "drv"), who.id, answerValue(had, who, { rev, hash: hash(rev), says, line }), at);
const room = (...entries: Entry[]): Room => ({ entries, canWrite: true });

describe("where a shared document stands", () => {
  const say = (d: ReviewDetail, r: Room, me = "asha") => standingWords(standingOf(d, r), me);
  it("says who was asked, who has looked, who wants changes and how many of their notes are open", () => {
    expect(say(doc(), room())).toBe("Nobody has been asked to review it yet.");
    expect(say(doc(), room(ask([BEN, CHEN])))).toBe("Ben was asked and has not looked yet. Chen was asked and has not looked yet.");
    const d = doc(1, [note("a", BEN, 1, [[ASHA, "Dealt with."]]), note("b")]), r = room(ask([BEN, CHEN]), answer(BEN, 1, "changes", "The date"), answer(CHEN, 1, "good"));
    expect(say(d, r)).toBe("Ben wants changes, with 1 of 2 notes still open. Chen says it looks good.");
    expect(say(d, r, "ben")).toBe("You want changes, with 1 of 2 notes still open. Chen says it looks good.");
  });
  it("counts instead of naming when many were asked", () => {
    const many = ["d", "e", "f"].map((id) => ({ id, name: id }));
    expect(say(doc(1, [note("a")]), room(ask([BEN, ...many]), answer(BEN, 1, "changes", "x")))).toBe("1 of 4 have looked. 1 wants changes. 1 note still open.");
  });
  it("an answer belongs to the revision it was given for", () => {
    const st = standingOf(doc(2), room(ask(), answer(BEN, 1, "good")));
    expect(standingWords(st, "asha")).toBe("Ben liked revision 1, and has not looked at revision 2 yet.");
    expect([waitsFor(st, "ben"), st.told]).toEqual([true, false]);
  });
  it("passes over entries in somebody else's name, rounds by people who may not ask, and answers with another file's fingerprint", () => {
    const forged = { ...answer(CHEN, 1, "good"), by: "ben" }, wrong = entry(answerId("ben", "drv"), "ben", answerValue(undefined, BEN, { rev: 1, hash: hash(7), says: "good", line: "" }), 5);
    const st = standingOf(doc(), room(ask([BEN], 500, {}, CHEN), forged, wrong));
    expect([st.reviewers, st.ask, st.unsure]).toEqual([[], undefined, ["chen"]]);
    expect(standingOf(doc(), room(ask([BEN], 500, {}, CHEN)), new Set(["chen"])).ask?.by.id).toBe("chen");
    expect(roomOf({ entries: { x: { by: "ben", tomb: true }, y: null, z: { value: 1 } }, capabilities: { canWrite: "yes" } })).toEqual({ entries: [], canWrite: false });
  });
  it("a note is open until somebody deals with it, and again when somebody says so", () => {
    expect(noteState(note("a", BEN, 1, [[ASHA, "Dealt with it already, I think"]])).open).toBe(true);
    expect(noteState(note("a", BEN, 1, [[ASHA, dealtBody("Moved to Tuesday")], [BEN, "Thanks"]]))).toEqual({ open: false, by: "Asha", byId: "asha" });
    expect(noteState(note("a", BEN, 1, [[ASHA, dealtBody()], [BEN, STILL_OPEN]])).open).toBe(true);
  });
});

describe("the next step", () => {
  const step = (d: ReviewDetail, r: Room, me: string, author: boolean) => { const st = standingOf(d, r), n = nextStep(st, me, author); return n && nextWords(n, st.latest); };
  it("goes from asking, to answering notes, to telling who looked, and is nobody's when it is the other's turn", () => {
    expect(step(doc(), room(), "asha", true)).toBe("Ask for a review…");
    expect(step(doc(), room(ask()), "asha", true)).toBeNull();
    expect(step(doc(), room(ask()), "ben", false)).toBe("Review");
    const said = answer(BEN, 1, "changes", "The date");
    expect(step(doc(1, [note("a")]), room(ask(), said), "asha", true)).toBe("Answer 1 open note");
    expect(step(doc(2, [note("a")]), room(ask(), said), "asha", true)).toBe("Tell Ben it is ready for another look");
    expect(step(doc(2), room(ask([BEN], 210), said), "asha", true)).toBeNull();
    expect(step(doc(2), room(ask([BEN], 210), said), "ben", false)).toBe("Review");
  });
  it("somebody who never looked is told about the revision, not of another look; note writers who were not asked are told too", () => {
    expect(step(doc(2), room(ask([BEN, CHEN]), answer(BEN, 1, "good")), "asha", true)).toBe("Tell Ben and Chen about revision 2");
    expect(step(doc(2, [note("a", CHEN)]), room(), "asha", true)).toBe("Tell Chen it is ready for another look");
  });
  it("a finished round waits for nobody; a newer revision opens it again, and says so", () => {
    const closed = (at: number) => entry(askId("asha", "drv"), "asha", { ...askValue(ASHA, [BEN]), closed: 1 }, at);
    expect([step(doc(), room(closed(110)), "ben", false), step(doc(), room(closed(110)), "asha", true)]).toEqual([null, null]);
    expect(step(doc(2), room(closed(110)), "asha", true)).toBe("Tell Ben about revision 2");
    expect(standingWords(standingOf(doc(2), room(closed(110))), "asha")).toBe("Finished at revision 1. Revision 2 came after that. Ben was asked and has not looked yet.");
  });
  it("says that it went", () => {
    expect(askedWords(standingOf(doc(), room(ask())), "asha")).toBe("You asked Ben");
    expect(askedWords(standingOf(doc(2), room(ask([BEN], 210, { ready: { rev: 2, line: "Tuesday" } }))), "ben")).toBe("Asha told you that revision 2 is ready");
  });
});

it("Reader reads what Portal writes, and Portal what Reader writes", () => {
  const facts = { id: "drv", latest: 2, sharers: new Set(["asha"]), hashes: new Map([[1, hash(1)], [2, hash(2)]]) };
  const first = answer(BEN, 1, "changes", "The date");
  const mine = [ask([BEN, CHEN], 210, { ready: { rev: 2, line: "Tuesday" }, day: "2026-12-30" }), answer(BEN, 2, "good", "", 220, first)];
  const looks = reader.readLooks(mine, facts);
  expect(looks.round).toMatchObject({ by: "asha", day: "2026-12-30", closed: false, people: [{ id: "ben", look: { rev: 2, says: "good" } }, { id: "chen" }] });
  expect(looks.earlier).toMatchObject([{ id: "ben", rev: 1, says: "changes", line: "The date" }]);
  const value = (op: reader.Op) => (op.op === "set" ? op.value : null);
  const theirs = [entry(askId("asha", "drv"), "asha", value(reader.askOp(ASHA, "drv", [BEN, CHEN], "2026-12-30")), 210), entry(answerId("ben", "drv"), "ben", value(reader.answerOp([], BEN, "drv", 2, { hash: hash(2), says: "changes", line: "The date" })), 220)];
  const st = standingOf(doc(2), room(...theirs));
  expect(st.ask?.day).toBe("2026-12-30");
  expect(standingWords(st, "asha")).toBe("Ben wants changes. Chen was asked and has not looked yet.");
  expect([reader.waitsFor(reader.readLooks(theirs, facts).round, "chen"), waitsFor(st, "chen")]).toEqual([true, true]);
});

describe("what needs a person", () => {
  const need = (d: ReviewDetail, r: Room, me: string) => needOf(d, standingOf(d, r), me, "p");
  const said = answer(BEN, 1, "changes", "The date");
  it("a review they were asked for, one that is ready for another look, and their own with changes to make", () => {
    expect(need(doc(), room(ask()), "ben")).toMatchObject({ why: "asked", who: "Asha", title: "Plan" });
    expect(need(doc(), room(ask(), said), "ben")).toBeNull();
    expect(need(doc(), room(ask(), said), "asha")).toMatchObject({ why: "changes", who: "Ben", line: "The date" });
    expect(need(doc(2), room(ask([BEN], 210, { ready: { rev: 2, line: "Tuesday" } }), said), "ben")).toMatchObject({ why: "again", who: "Asha", line: "Tuesday" });
  });
  it("a new revision is not another look until its author says that it is ready; who never looked is still asked", () => {
    expect(need(doc(2), room(ask(), said), "ben")).toBeNull();
    expect(need(doc(2), room(ask()), "ben")).toMatchObject({ why: "asked" });
  });
  it("reads a document only for a round that names the person or is theirs", () => {
    expect(roundsFor(room(ask([CHEN])), "ben")).toEqual([]);
    expect(roundsFor(room(ask([CHEN])), "asha")).toEqual(["drv"]);
  });
});

it("only people who may answer can be asked, and two of one name are told apart", () => {
  const row = (userId: string, name: string, role: string) => ({ userId, name, role, email: `${userId}@x.test` });
  const m = { project: [row("asha", "Asha", "member"), row("ben", "Ben", "member")], workspace: [row("ben2", "Ben", "member"), row("vic", "Vic", "viewer"), row("gus", "Gus", "member")], org: [row("gus", "Gus", "guest")] };
  expect(whoCanReview(m, "asha")).toEqual([{ id: "ben", name: "Ben", sub: "ben@x.test" }, { id: "ben2", name: "Ben", sub: "ben2@x.test" }]);
});

describe("what changed between two revisions", () => {
  const text = (...pages: string[]): RevisionText => ({ review: { id: "drv", projectId: "p" }, revision: { revision: 1, fileName: "a.pdf" }, textLayer: true, pages: pages.map((t, i) => ({ page: i + 1, text: t, hasText: !!t })) });
  it("tells the sentences that are different, and not those that only moved to another page", () => {
    expect(changesBetween(text("It is on Monday. Ben books.", "Risks. Rain."), text("New cover.", "It is on Tuesday. Ben books.", "Risks. Rain."))).toEqual({ kind: "words", changes: [
      { page: 1, was: "It is on Monday.", now: "New cover. It is on Tuesday." }] });
    expect(changesBetween(text("One. Two. Three."), text("One. Three."))).toEqual({ kind: "words", changes: [{ page: 1, was: "Two.", now: "" }] });
  });
  it("does not call it the same when only the words are, or when a page has none", () => {
    expect(changesBetween(text("One."), text("One."), true)).toEqual({ kind: "same" });
    expect(changesBetween(text("One."), text("One."))).toEqual({ kind: "layout" });
    expect(changesBetween(text("One.", ""), text("One.", ""))).toEqual({ kind: "unknown" });
  });
  it("still answers for a very long document", () => {
    const long = Array.from({ length: 3000 }, (_, i) => `Line ${i}.`), other = [...long]; other[5] = "New five."; other[2990] = "New late.";
    const c = changesBetween(text(long.join(" ")), text(other.join(" ")));
    expect(c.kind === "words" && c.changes.map((x) => x.now)).toEqual(["New five.", "New late."]);
  });
});
