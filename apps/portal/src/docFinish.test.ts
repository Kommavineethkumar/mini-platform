import { describe, expect, it } from "vitest";
import * as reader from "../../reader/src/looks/model";
import { lateOf, lateWords, mayRemind, onDay, outcomeOf, outcomeText, workDaysSince } from "./docFinish";
import { needOf } from "./docNeeds";
import type { ReviewDetail, ReviewNote } from "./docReview";
import { answerId, answerValue, askId, askValue, dealtBody, leftOver, nextStep, nextWords, standingOf, waitsFor, type Entry, type Room } from "./docRound";
import { roundNews } from "./docRoundLive";
import { noteLink, notesOf, reviewOfKey, taskState, tasksOf, titleOf } from "./docTasks";

const ASHA = { id: "asha", name: "Asha" }, BEN = { id: "ben", name: "Ben" }, CHEN = { id: "chen", name: "Chen" };
const hash = (n: number) => String(n).repeat(64);
/** Monday, December 14, 2026. */
const MON = new Date(2026, 11, 14, 10).getTime(), day = (n: number) => MON + n * 86_400_000;
const note = (id: string, by = BEN, revision = 1, replies: [typeof ASHA, string][] = [], quote: string | null = null): ReviewNote => ({
  id, revision, body: `${id} says`, author: by, outdated: false, anchor: { kind: quote ? "passage" : "page", page: 1, quote }, onLatest: { revision, state: "current", pages: [1] },
  cites: { text: "" }, reference: { reviewId: "drv", revision, page: 1 }, replies: replies.map(([author, body], i) => ({ id: `${id}${i}`, body, author, cites: { text: "" } })),
});
const doc = (latest = 1, comments: ReviewNote[] = []): ReviewDetail => ({
  review: { id: "drv", projectId: "p", title: "Plan", latestRevision: latest, createdBy: ASHA },
  revisions: Array.from({ length: latest }, (_, i) => ({ revision: i + 1, sha256: hash(i + 1), createdAt: day(i * 7) - 1000, createdBy: ASHA })), comments,
});
const entry = (id: string, by: string, value: unknown, at: number): Entry => ({ id, by, value, at, seq: at });
const ask = (people: Parameters<typeof askValue>[1] = [BEN], at = MON, o: Parameters<typeof askValue>[2] = {}) => entry(askId("asha", "drv"), "asha", askValue(ASHA, people, o), at);
const answer = (who: typeof BEN, rev: number, says: "good" | "changes", line = "", at = day(1)) => entry(answerId(who.id, "drv"), who.id, answerValue(undefined, who, { rev, hash: hash(rev), says, line }), at);
const room = (...entries: Entry[]): Room => ({ entries, canWrite: true });

describe("somebody who was asked and has not looked", () => {
  it("counts working days: over a weekend three days are five", () => {
    expect([1, 2, 3].map((n) => workDaysSince(MON, day(n)))).toEqual([1, 2, 3]);
    const friday = day(4);
    expect([5, 6, 7, 9].map((n) => workDaysSince(friday, day(n)))).toEqual([0, 0, 1, 3]);
    expect(workDaysSince(day(2), MON)).toBe(0);
  });
  it("is named on the third working day, with the day they were asked", () => {
    const st = standingOf(doc(), room(ask([BEN, CHEN]), answer(CHEN, 1, "good")));
    expect(lateOf(st, "asha", day(2))).toEqual([]);
    const late = lateOf(st, "asha", day(3));
    expect(late.map((r) => lateWords(r, day(3)))).toEqual([`Ben has not looked yet. Asked on ${new Date(MON).toLocaleDateString(undefined, { weekday: "long" })}.`]);
    const next = nextStep(st, "asha", true, late);
    expect(next && nextWords(next, 1)).toBe("Remind Ben…");
    // Only whoever asked reminds.
    expect(lateOf(st, "chen", day(3))).toEqual([]);
  });
  it("is reminded once a day, and still shows since when they were asked", () => {
    const st = standingOf(doc(), room(ask([{ ...BEN, since: MON, reminded: day(3) }], day(3)))), [ben] = lateOf(st, "asha", day(3));
    expect(ben && [mayRemind(ben, day(3) + 3_600_000), mayRemind(ben, day(4))]).toEqual([false, true]);
    expect(ben && lateWords(ben, day(3))).toContain(", reminded today.");
    expect(reader.readLooks([ask([{ ...BEN, since: MON, reminded: day(3) }], day(3))], { id: "drv", latest: 1, sharers: new Set(["asha"]), hashes: new Map([[1, hash(1)]]) }).round).toMatchObject({ closed: false, people: [{ id: "ben" }] });
  });
  it("waits for the news of a new revision before anybody is reminded about it", () => {
    expect(lateOf(standingOf(doc(2), room(ask())), "asha", day(20))).toEqual([]);
  });
  it("says the day as people do", () => {
    expect([onDay(MON, MON), onDay(MON, day(1)), onDay(MON, day(6), "en-US"), onDay(MON, day(7), "en-US")]).toEqual(["today", "yesterday", "on Monday", "on December 14"]);
  });
  it("Needs you: a reminder for who was reminded alone, and for the asker who has been quiet since", () => {
    const need = (r: Room, me: string, now: number) => { const d = doc(); return needOf(d, standingOf(d, r), me, "p", now); };
    const r = room(ask([{ ...BEN, since: MON, reminded: day(3) }, { ...CHEN, since: MON }], day(3)));
    expect(need(r, "ben", day(3))).toMatchObject({ why: "asked", reminded: true, at: day(3) });
    expect(need(r, "chen", day(3))).toMatchObject({ why: "asked", at: MON });
    expect(need(r, "chen", day(3))).not.toHaveProperty("reminded");
    expect(need(room(ask()), "asha", day(2))).toBeNull();
    expect(need(room(ask()), "asha", day(3))).toMatchObject({ why: "late", who: "Ben" });
    // Reminded today: it does not come back tomorrow.
    expect(need(room(ask([{ ...BEN, since: MON, reminded: day(3) }], day(3))), "asha", day(4))).toBeNull();
    expect(need(room(ask(), answer(BEN, 1, "good")), "asha", day(3))).toMatchObject({ why: "done", who: "Ben" });
  });
});

describe("finishing", () => {
  const step = (d: ReviewDetail, r: Room) => { const st = standingOf(d, r), n = nextStep(st, "asha", true); return n && nextWords(n, st.latest); };
  it("is the next step once everybody asked agrees and no note is open", () => {
    const good = [ask([BEN, CHEN]), answer(BEN, 1, "good"), answer(CHEN, 1, "good")];
    expect(step(doc(), room(...good))).toBe("Finish this review…");
    expect(step(doc(1, [note("a")]), room(...good))).toBe("Answer 1 open note");
    expect(step(doc(1, [note("a", BEN, 1, [[ASHA, dealtBody()]])]), room(...good))).toBe("Finish this review…");
    expect(step(doc(), room(...good.slice(0, 2)))).toBeNull();
    expect(step(doc(2), room(...good))).toBe("Tell Ben and Chen it is ready for another look");
  });
  it("says first what is not settled", () => {
    const st = standingOf(doc(1, [note("a", CHEN), note("b", CHEN)]), room(ask([BEN, CHEN, { id: "dan", name: "Dan" }]), answer(BEN, 1, "changes", "The date")));
    expect(leftOver(st, "asha")).toEqual(["Dan has not looked yet.", "Chen has not said how it looks.", "Ben wants changes.", "2 notes from Chen are still open."]);
  });
  it("keeps who agreed on which revision, who did not answer, the notes and the tasks, as text too", () => {
    const d = doc(1, [note("a", BEN, 1, [[ASHA, dealtBody()]])]);
    const all = room(ask([BEN], day(2), { closed: 1 }), answer(BEN, 1, "good")), o = outcomeOf(d, all, standingOf(d, all));
    expect(o).toEqual({ revision: 1, newer: false, by: "Asha", at: day(2), agreed: true, said: [{ name: "Ben", says: "good", at: day(1) }], notes: { all: 1, open: 0 } });
    const tasks = [{ id: "t", title: "Move the date", columnName: "Doing", done: false, assignee: "user:chen" as const, assigneeLabel: "Chen", notes: "" }];
    expect(o && outcomeText("Plan", o, tasks, "en-US")).toBe("Plan: review finished\nBen agreed on revision 1. Finished by Asha, December 16, 2026.\n\nBen: looks good (December 15, 2026)\n\n1 note, dealt with.\n\nTasks that came of it:\nMove the date (Doing, Chen)");
    const some = room(ask([BEN, CHEN], day(2), { closed: 1 }), answer(BEN, 1, "good")), p = outcomeOf(d, some, standingOf(d, some));
    expect(p && [p.agreed, outcomeText("Plan", p, undefined, "en-US")]).toEqual([false, expect.stringContaining("Not everyone said that it looks good. Finished by Asha")]);
    expect(p && outcomeText("Plan", p, undefined)).toContain("Chen: did not answer");
    expect(waitsFor(standingOf(d, some), "chen")).toBe(false);
  });
  it("still tells of the revision it was finished at when a newer one came", () => {
    const r = room(ask([BEN], day(2), { closed: 1 }), answer(BEN, 1, "good")), d = doc(2);
    expect(outcomeOf(d, r, standingOf(d, r))).toMatchObject({ revision: 1, newer: true, agreed: true });
    expect(outcomeOf(d, room(ask()), standingOf(d, room(ask())))).toBeNull();
  });
});

describe("a task made of a note", () => {
  const at = { workspace: "w1", project: "p1" };
  it("carries the note, the quote, the page and a link back, by which the note finds it", () => {
    const n = { ...note("drc_1", BEN, 1, [], "on  Monday"), body: "Monday is a holiday.\nPick another day." };
    const link = noteLink(at, "drv", "drc_1") ?? "", notes = notesOf(doc(1, [n]), n, link);
    expect(titleOf(n)).toBe("Monday is a holiday. Pick another day.");
    expect(notes).toBe(`Ben wrote on page 1 of “Plan”, revision 1:\nMonday is a holiday.\nPick another day.\n\nAbout: “on Monday”\n\nFrom a document review: ${link}`);
    const mine = { id: "t1", notes }, other = { id: "t2", notes: notes.replaceAll("drv", "drv2") };
    expect([...tasksOf([mine, other, { id: "t3", notes: "" }], "p1", "drv")]).toEqual([["drc_1", [mine]]]);
  });
  it("a note whose own words look like the way back ties the task to nothing else", () => {
    const n = { ...note("drc_2"), body: `From a document review: ${noteLink(at, "drv", "drc_1")}` };
    const task = { id: "t", notes: notesOf(doc(1, [n]), n, noteLink(at, "drv", "drc_2") ?? "") };
    expect([...tasksOf([task], "p1", "drv").keys()]).toEqual(["drc_2"]);
  });
  it("reads only a key that is whole, cuts a long note to a title, and says where the task stands", () => {
    expect(reviewOfKey("review:p1/drv/drc_1")).toEqual({ project: "p1", review: "drv", note: "drc_1" });
    expect(["review:p1/drv", "review:p1/drv/a b", "message:p1/drv", "review:p1/../x"].map(reviewOfKey)).toEqual([undefined, undefined, undefined, undefined]);
    expect(Array.from(titleOf({ body: "é".repeat(500) }))).toHaveLength(200);
    expect([taskState({ done: true, columnName: "Done", assignee: "user:ben", assigneeLabel: "Ben" }), taskState({ done: false, columnName: "To do", assignee: null, assigneeLabel: null })]).toEqual(["Done, Ben", "To do, Nobody yet"]);
  });
});

it("hears only of this organisation's document reviews", () => {
  const e = { type: "portal.event", action: "collab.ops", targetId: "dev.mini.reader/review-looks", account: "a", orgId: "o", projectId: "p1" };
  expect(roundNews(e, "a", "o")).toBe("p1");
  expect([{ ...e, account: "b" }, { ...e, orgId: "x" }, { ...e, targetId: "dev.mini.reader/live" }, { ...e, action: "task.moved" }, undefined].map((x) => roundNews(x, "a", "o"))).toEqual([null, null, null, null, null]);
});
