import { describe, expect, it } from "vitest";
import {
  answerOp, askOp, choicesOf, dayOf, dayWords, type Entry, factsOf, fits, inOrder, LIMITS, managersOf, nextOpen, openComments, type Op,
  readAnswers, readDay, readLooks, readMembers, type ReviewFacts, roundDay, shortWords, summaryWords, tally, waitsFor,
} from "../src/looks/model";
import type { Note, ReviewView } from "../src/review";

const H1 = "a".repeat(64), H2 = "b".repeat(64);
const facts = (over: Partial<ReviewFacts> = {}): ReviewFacts => ({ id: "rev", latest: 1, sharers: new Set(["asha"]), hashes: new Map([[1, H1], [2, H2]]), ...over });
const asha = { id: "asha", name: "Asha" }, ben = { id: "ben", name: "Ben" }, chen = { id: "chen", name: "Chen" }, dev = { id: "dev", name: "Dev" };
let at = 0;
const put = (op: Op, by: string, more: Partial<Entry> = {}): Entry => ({ id: op.id, value: op.op === "set" ? op.value : null, by, at: ++at, ...more });
const says = (who: { id: string; name: string }, rev: number, s: "good" | "changes", line = "", entries: Entry[] = []) =>
  put(answerOp(entries, who, "rev", rev, { hash: rev === 1 ? H1 : H2, says: s, line }), who.id);
const ask = (people = [ben, chen, dev], day?: string, closed?: number) => put(askOp(asha, "rev", people, day, closed), "asha");

describe("a round", () => {
  it("counts who looked at the newest revision, with a word for each person", () => {
    const { round } = readLooks([ask(), says(ben, 1, "changes", "See page 2"), says(chen, 1, "good")], facts());
    expect(round && summaryWords(round)).toBe("2 of 3 looked, 1 needs changes");
    expect(round?.people.map((p) => [p.name, p.look?.says, p.look?.line])).toEqual([["Ben", "changes", "See page 2"], ["Chen", "good", ""], ["Dev", undefined, undefined]]);
  });
  it("asks again on a new revision and keeps the old answers", () => {
    const entries = [ask([ben]), says(ben, 1, "good")];
    const now = readLooks(entries, facts({ latest: 2 }));
    expect(now.round?.people[0]?.look).toBeUndefined();
    expect(waitsFor(now.round, "ben")).toBe(true);
    expect(now.earlier.map((l) => [l.name, l.rev, l.says])).toEqual([["Ben", 1, "good"]]);
    entries[1] = says(ben, 2, "changes", "Still", [entries[1] as Entry]);
    const after = readLooks(entries, facts({ latest: 2 }));
    expect(after.round?.people[0]?.look?.says).toBe("changes");
    expect(after.earlier.map((l) => l.rev)).toEqual([1]);
  });
  it("stays closed at the revision it was closed at", () => {
    const { round } = readLooks([ask([ben, chen], undefined, 1), says(ben, 1, "good"), says(chen, 1, "good")], facts({ latest: 2 }));
    expect(round).toMatchObject({ closed: true, rev: 1 });
    expect(waitsFor(round, "ben")).toBe(false);
    expect(shortWords(round, "ben", "2026-12-24")).toBe("Closed: Both looked, looks good to all");
  });
  it("says the rest of it in words", () => {
    const words = (...e: Entry[]) => { const { round } = readLooks(e, facts()); return round ? summaryWords(round) : ""; };
    expect(words(ask())).toBe("0 of 3 looked");
    expect(words(ask([ben]))).toBe("Ben has not looked yet");
    const mine = readLooks([ask([ben])], facts()).round;
    expect(mine && summaryWords(mine, "ben")).toBe("You have not looked yet");
    expect(words(ask([ben]), says(ben, 1, "changes"))).toBe("Ben looked: needs changes");
    expect(words(ask(), says(ben, 1, "good"), says(chen, 1, "good"), says(dev, 1, "good"))).toBe("All 3 looked, looks good to all");
    expect(words(ask([ben, chen]), says(ben, 1, "changes"), says(chen, 1, "changes"))).toBe("Both looked, 2 need changes");
  });
  it("lists people who answered without being asked apart, and does not count them", () => {
    const { round, others } = readLooks([ask([ben]), says(chen, 1, "good")], facts());
    expect(round && tally(round)).toMatchObject({ asked: 1, looked: 0 });
    expect(others.map((l) => l.name)).toEqual(["Chen"]);
  });
  it("lets the newest round by someone who may ask count, a pending one first", () => {
    const mine = ask([ben]), theirs = put(askOp(dev, "rev", [ben, chen], undefined, 1), "dev");
    expect(readLooks([mine, theirs], facts())).toMatchObject({ round: { by: "asha" }, unsure: ["dev"] });
    expect(readLooks([mine, theirs], facts(), new Set(["dev"]))).toMatchObject({ round: { by: "dev", closed: true }, unsure: [] });
    expect(readLooks([mine, theirs], facts(), new Set())).toMatchObject({ round: { by: "asha" }, unsure: [] });
    expect(readLooks([{ ...mine, pending: true }, theirs], facts(), new Set(["dev"])).round?.by).toBe("asha");
  });
});

describe("what others may write", () => {
  it("counts only a person's own answer", () => {
    const forged = { ...says(ben, 1, "good"), by: "dev" };
    expect(readLooks([ask([ben]), forged], facts()).round?.people[0]?.look).toBeUndefined();
    expect(readLooks([{ ...ask([ben]), by: "dev" }], facts(), new Set(["dev"])).round).toBeUndefined();
  });
  it("passes over answers for another file, a revision that is not there, and anything misshapen", () => {
    const answers = (a: unknown): Entry => ({ id: "answer:ben:rev", by: "ben", at: 1, value: { v: 1, name: "Ben", answers: a } });
    for (const a of [null, "x", [null], [{ rev: 1, hash: H2, says: "good" }], [{ rev: 9, hash: H1, says: "good" }], [{ rev: 1.5, hash: H1, says: "good" }], [{ rev: 1, hash: H1, says: "approved" }], [{ rev: 1, hash: 4, says: "good" }]]) {
      expect(readLooks([ask([ben]), answers(a)], facts()).round?.people[0]?.look).toBeUndefined();
    }
    for (const value of [null, 1, [], {}, { v: 2, people: [ben] }, { v: 1, people: [] }, { v: 1, people: [asha] }, { v: 1, people: [{ id: 3 }] }]) {
      expect(readLooks([{ id: "ask:asha:rev", by: "asha", at: 1, value }], facts()).round).toBeUndefined();
    }
  });
  it("cuts what is too long, takes hidden characters out, and drops a day that is not one", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `u${i}`, name: `N${i}` }));
    const e: Entry = { id: "ask:asha:rev", by: "asha", at: 1, value: { v: 1, name: "A\u202esha", people: many, day: "2026-02-31" } };
    const { round } = readLooks([e], facts());
    expect(round?.people).toHaveLength(LIMITS.people);
    expect(round?.byName).toBe("A sha");
    expect(round?.day).toBeUndefined();
    expect(readAnswers({ v: 1, answers: [{ rev: 1, hash: H1, says: "changes", line: "x\n".repeat(900) }] })[0]?.line.length).toBeLessThanOrEqual(LIMITS.line);
    expect(readAnswers({ v: 1, answers: [{ rev: 1, hash: H1, says: "good", line: "kept from view" }] })[0]?.line).toBe("");
  });
  it("prefers the Portal's name for a person", () => {
    const { round } = readLooks([ask([{ id: "ben", name: "The boss" }])], facts({ names: new Map([["ben", "Ben"]]) }));
    expect(round?.people[0]?.name).toBe("Ben");
  });
});

describe("days", () => {
  const today = "2026-12-24"; // a Thursday
  it("are in words", () => {
    expect(["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-30", "2026-12-31", "2027-01-12", "2026-12-23", "2026-12-20"].map((d) => dayWords(d, today))).toEqual(
      ["By today", "By tomorrow", "By Saturday", "By Wednesday", "By Dec 31", "By Jan 12, 2027", "Overdue since yesterday", "Overdue since Dec 20"]);
    expect(readDay("2026-12-24")).toBe("2026-12-24");
    expect([readDay("2026-13-01"), readDay("24.12.2026"), readDay(5)]).toEqual([undefined, undefined, undefined]);
    expect(dayOf(new Date(2026, 0, 5, 23, 59).getTime())).toBe("2026-01-05");
  });
  it("go once everyone has answered", () => {
    const open = readLooks([ask([ben], "2026-12-20")], facts()).round, done = readLooks([ask([ben], "2026-12-20"), says(ben, 1, "good")], facts()).round;
    expect(open && roundDay(open, today)).toBe("Overdue since Dec 20");
    expect(done && roundDay(done, today)).toBe("");
  });
});

it("puts what waits for me first, then my rounds, then the rest as it came", () => {
  const row = (name: string, e: Entry[]) => ({ name, round: readLooks(e, facts()).round });
  const rows = [row("none", []), row("bens", [ask([ben], "2026-12-30")]), row("later", [ask([chen], "2026-12-30")]), row("late", [ask([chen], "2026-12-20")]), row("no day", [ask([chen])]), row("answered", [ask([chen], "2026-12-01"), says(chen, 1, "good")])];
  expect(inOrder(rows, "chen").map((r) => r.name)).toEqual(["late", "later", "no day", "none", "bens", "answered"]);
  expect(inOrder(rows, "asha").map((r) => r.name)[0]).toBe("answered");
  expect(shortWords(rows[3]?.round, "chen", "2026-12-24")).toBe("Waits for you · Overdue since Dec 20");
  expect(shortWords(undefined, "chen", "2026-12-24")).toBe("");
});

describe("writing", () => {
  it("changes one answer, keeps the others, and takes the entry out with the last one", () => {
    const first = says(ben, 1, "good");
    const second = says(ben, 2, "changes", "Page\n3", [first]);
    expect(readAnswers(second.value).map((a) => [a.rev, a.says, a.line])).toEqual([[2, "changes", "Page 3"], [1, "good", ""]]);
    expect(answerOp([second], ben, "rev", 2, null)).toMatchObject({ op: "set" });
    expect(answerOp([first], ben, "rev", 1, null)).toEqual({ op: "del", id: "answer:ben:rev" });
    // Somebody else's entry under my name is not carried into mine.
    expect(answerOp([{ ...first, by: "dev" }], ben, "rev", 1, null)).toEqual({ op: "del", id: "answer:ben:rev" });
  });
  it("never asks the asker, and stops at the limit", () => {
    expect(askOp(asha, "rev", [asha, ben], undefined)).toMatchObject({ value: { people: [ben] } });
    const full = Array.from({ length: LIMITS.entries }, (_, i): Entry => ({ id: `x${i}`, value: 1, by: "x", at: 1 }));
    const op = askOp(asha, "rev", [ben], undefined);
    expect(fits(full, op)).toBe(false);
    expect(fits([...full, { id: op.id, value: 1, by: "asha", at: 1 }], op)).toBe(true);
    expect(fits(full, { op: "del", id: "x1" })).toBe(true);
  });
});

describe("who can be asked", () => {
  const m = (userId: string, role: string, name = userId) => ({ userId, role, name, email: `${userId}@example.com` });
  const members = {
    project: readMembers({ members: [m("asha", "manager"), m("vera", "viewer"), m("wil", "viewer")] }), workspace: readMembers({ members: [m("ben", "member"), m("wil", "member"), m("gus", "member"), m("vic", "viewer"), m("lead", "admin")] }),
    org: readMembers({ members: [{ ...m("gus", "guest"), status: "active" }, m("own", "owner")] }),
  };
  it("is members and people seen in the review, without me and those who may only look", () => {
    expect(choicesOf(members, [{ id: "dev", name: "Dev" }, ben], "asha").map((c) => c.id)).toEqual(["ben", "dev", "lead", "wil"]);
    expect(choicesOf(null, [ben], "asha")).toEqual([ben]);
    expect([...managersOf(members)].sort()).toEqual(["asha", "lead", "own"]);
  });
  it("reads only usable rows", () => {
    expect(readMembers(null)).toBeNull();
    expect(readMembers({ members: [null, { userId: "" }, { ...m("x", "member"), status: "removed" }, { userId: "y", email: "y@example.com" }] })).toEqual([{ id: "y", name: "y@example.com", role: "", email: "y@example.com" }]);
  });
});

describe("open comments", () => {
  const n = (id: string, by: string, page: number, revision = 1, replies: string[] = []) => ({ id, revision, createdAt: 1, author: { id: by, name: by }, anchor: { page }, replies: replies.map((r) => ({ author: { id: r, name: r } })) }) as unknown as Note;
  const notes = [n("a", "ben", 3), n("mine", "asha", 1), n("done", "ben", 1, 1, ["asha"]), n("back", "asha", 2, 1, ["asha", "ben"]), n("old", "ben", 1, 2)];
  it("are those nobody has resolved, on this revision by page first, and one follows the other both ways", () => {
    const resolved = new Set(["mine", "done"]), open = openComments(notes, (id) => resolved.has(id), 1);
    expect(open.map((x) => x.id)).toEqual(["back", "a", "old"]);
    expect(nextOpen(open, undefined, 1)?.id).toBe("back");
    expect(nextOpen(open, open[0], 1)?.id).toBe("a");
    expect(nextOpen(open, open[2], 1)?.id).toBe("back");
    // The one I was at has been answered since: the next one is still the one after it.
    expect(nextOpen(open.slice(1), open[0], 1)?.id).toBe("a");
    expect(nextOpen([], open[0], 1)).toBeUndefined();
    expect([undefined, open[0], open[1], open[2]].map((n) => nextOpen(open, n, 1, true)?.id)).toEqual(["old", "old", "back", "a"]);
    expect(nextOpen(open.slice(1), open[0], 1, true)?.id).toBe("old");
    expect(nextOpen([], open[0], 1, true)).toBeUndefined();
  });
});

it("reads the facts of an open review", () => {
  const f = factsOf({ review: { id: "rev", latestRevision: 2, createdBy: asha }, revisions: [{ revision: 1, sha256: H1, createdBy: asha }, { revision: 2, sha256: H2, createdBy: dev }], comments: [{ author: ben, replies: [{ author: chen }] }] } as unknown as ReviewView);
  expect([[...f.sharers], [...f.names?.keys() ?? []], f.hashes?.get(2)]).toEqual([["asha", "dev"], ["asha", "dev", "ben", "chen"], H2]);
});
