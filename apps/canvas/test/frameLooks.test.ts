import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@mini/types";
import { askState, withReplies } from "../src/asks";
import { threadWords, isThreadLink, linkProblem, linkKey } from "../src/boardTasks";
import type { ThreadView } from "../src/feedback";
import {
  answerNotice, answerValue, askNotice, askValue, framesByNote, LIMITS, lookProblem, names, pillWords, readReply, roundsOf, stillOpen, summaryWords, tallyOf, waitsForMe,
  type LookEntry, type Round,
} from "../src/frameLooks";
import { isShapeId, type ShapeId } from "../src/model";

const F = "abc:1" as ShapeId, ASHA = { id: "usr_asha", name: "Asha" }, BEN = { id: "usr_ben", name: "Ben" }, CHEN = { id: "usr_chen", name: "Chen" };
let seq = 0;
const entry = (id: string, by: string, value: unknown, at = ++seq): LookEntry => ({ id, by, value, at, seq: ++seq });
const ask = (print = "1:a", note = "n1", people = [BEN, CHEN], at?: number, by = ASHA) => entry(`ask:${by.id}:${F}`, by.id, askValue(by, people, print, note), at);
const said = (who: typeof BEN, says: "good" | "changes", print = "1:a", line = "", at?: number) => entry(`answer:${who.id}:${F}`, who.id, answerValue(who, says, line, print), at);
const round = (entries: LookEntry[], items: ChatMessage[] = [], now: string | null = "1:a"): Round => { const r = roundsOf(entries, items, () => now).get(F); if (!r) throw new Error("no round"); return r; };
const line = (id: string, from: string, body: string, more: Partial<ChatMessage> = {}, at = 1000): ChatMessage => ({ id, seq: ++seq, conversation: "c", from: `user:${from}`, body, at, ...more }) as unknown as ChatMessage;

describe("a round", () => {
  it("counts who looked at the frame as it is, and says so in one line", () => {
    const none = round([ask()]);
    expect([summaryWords(none), pillWords(none, ASHA.id), pillWords(none, BEN.id)]).toEqual(["0 of 2 looked", "0 of 2 looked", "Waiting for your look"]);
    const one = round([ask(), said(BEN, "changes", "1:a", "Bigger  button")]);
    expect(one.people[0]).toMatchObject({ name: "Ben", look: { says: "changes", line: "Bigger button", earlier: false } });
    expect([summaryWords(one), pillWords(one, ASHA.id)]).toEqual(["1 of 2 looked, 1 needs changes", "Needs changes"]);
    const all = round([ask(), said(BEN, "good"), said(CHEN, "good")]);
    expect([summaryWords(all), pillWords(all, ASHA.id), tallyOf(all).allGood]).toEqual(["Both looked, looks good to all", "Looks good to all", true]);
    const single = round([ask("1:a", "n1", [BEN])]);
    expect([summaryWords(single), summaryWords(single, BEN.id), pillWords(single, ASHA.id)]).toEqual(["Ben has not looked yet", "You have not looked yet", "Waiting for Ben"]);
  });

  it("keeps an answer to an earlier version apart, and waits for that person only once they are asked again", () => {
    const changed = round([ask(), said(BEN, "changes"), said(CHEN, "good")], [], "1:b");
    expect([changed.changed, tallyOf(changed)]).toEqual([true, { asked: 2, looked: 0, changes: 0, before: 2, done: false, allGood: false }]);
    expect([summaryWords(changed), waitsForMe(changed, BEN.id)]).toEqual(["All answers are to an earlier version", false]);
    const again = round([ask("1:b", "n2"), said(BEN, "changes"), said(CHEN, "good")], [], "1:b");
    expect([again.changed, waitsForMe(again, BEN.id), pillWords(again, BEN.id)]).toEqual([false, true, "Waiting for your look"]);
    // Put back as it was: what they said is about this again.
    expect(tallyOf(round([ask(), said(BEN, "good"), said(CHEN, "good")])).allGood).toBe(true);
    // A print of a way this Canvas does not know says nothing about a change.
    expect(tallyOf(round([ask("2:a"), said(BEN, "good", "2:a"), said(CHEN, "good", "2:a")])).allGood).toBe(true);
  });

  it("believes an entry only from the person it names, and leaves out what it cannot read", () => {
    const forged = { ...said(BEN, "good"), by: CHEN.id };
    expect(tallyOf(round([ask(), forged])).looked).toBe(0);
    expect(roundsOf([{ ...ask(), by: BEN.id }], [], () => null).size).toBe(0);
    for (const value of [null, 1, {}, { v: 2 }, { v: 1, print: "1:a", note: "n", people: "Ben" }, { v: 1, print: "1:a", note: "n", people: [null, { id: 3 }] }]) expect(roundsOf([entry(`ask:${ASHA.id}:${F}`, ASHA.id, value)], [], () => null).size).toBe(0);
    expect(roundsOf([entry(`ask:${ASHA.id}:not a frame`, ASHA.id, ask().value)], [], () => null).size).toBe(0);
    // Whoever asks is never one of those asked, twice named is once, and what a newer Canvas adds is no reason to drop it.
    const odd = { ...askValue(ASHA, [BEN], "1:a", "n"), people: [ASHA, BEN, BEN, ...Array.from({ length: 60 }, (_, i) => ({ id: `u${i}`, name: "x".repeat(500) }))], later: 1 };
    const r = round([entry(`ask:${ASHA.id}:${F}`, ASHA.id, odd)]);
    expect([r.people.length, r.people.some((p) => p.id === ASHA.id), Math.max(...r.people.map((p) => p.name.length))]).toEqual([LIMITS.people, false, LIMITS.name]);
    expect(lookProblem(`answer:${BEN.id}:${F}`, { v: 1, says: "maybe", print: "1:a" })).toBeTruthy();
    expect(lookProblem("something:else", {})).toBeTruthy();
  });

  it("is the newest one that anybody began", () => {
    const r = round([ask("1:a", "n1", [BEN], 10), ask("1:a", "n2", [CHEN], 20, BEN)]);
    expect([r.by, r.people.map((p) => p.id)]).toEqual([BEN.id, [CHEN.id]]);
  });
});

describe("an answer from the inbox", () => {
  const notice = line("m1", ASHA.id, "Does it look good?", { clientId: "n1" } as never, 500);
  it("counts when it says so in plain words, and is shown as written when it does not", () => {
    for (const s of ["@{user:usr_asha} Looks good.", "looks good to me, thanks!", "👍", "LGTM"]) expect(readReply(s)).toEqual({ says: "good", line: "" });
    expect(readReply("@{user:usr_asha} Needs changes: the total is wrong")).toEqual({ says: "changes", line: "the total is wrong" });
    for (const s of ["Looks good, but the total is wrong", "It does not look good", "Later today"]) expect(readReply(s)).toEqual({ says: null, line: s });
    expect(readReply(" @{user:usr_asha} ")).toBeNull();
    const r = round([ask()], [notice, line("m2", BEN.id, "@{user:usr_asha} Looks good.", { replyTo: "m1" }), line("m3", CHEN.id, "Where is the logo?", { replyTo: "m1" })]);
    expect(r.people.map((p) => [p.look?.says, p.look?.line, p.look?.chat])).toEqual([["good", "", true], [null, "Where is the logo?", true]]);
    expect([summaryWords(r), tallyOf(r).allGood]).toEqual(["Both looked", false]);
  });
  it("is about the version that notice was for, and gives way to what they said later", () => {
    const again = entry(`ask:${ASHA.id}:${F}`, ASHA.id, askValue(ASHA, [BEN], "1:b", "n2", { note: "n1", print: "1:a", earlier: [] })), late = line("m2", BEN.id, "Looks good", { replyTo: "m1" });
    expect(round([again], [notice, late], "1:b").people[0]?.look).toMatchObject({ says: "good", earlier: true });
    expect(round([again, said(BEN, "changes", "1:b", "", 2000)], [notice, late], "1:b").people[0]?.look).toMatchObject({ says: "changes", earlier: false });
    expect(framesByNote([again])).toEqual(new Map([["n1", F], ["n2", F]]));
  });
  it("is nobody's else: not of somebody who was not asked, an outsider with the same id, or a line that answers something else", () => {
    const r = round([ask("1:a", "n1", [BEN])], [notice, line("m2", CHEN.id, "Looks good", { replyTo: "m1" }), line("m3", BEN.id, "Looks good"), line("m4", BEN.id, "Looks good", { replyTo: "m9" }), line("m5", "usr_ben@elsewhere.example", "Looks good", { replyTo: "m1" })]);
    expect(r.people[0]?.look).toBeUndefined();
  });
  it("answers a question in a comment too", () => {
    const view = { id: "t:aaaaaaaa", orphan: false, replies: [], value: { kind: "thread", frame: F, author: ASHA, text: "@Ben 14?", created: 1, resolved: null, ask: { to: BEN, by: ASHA, at: 1, note: "n1" } } } as unknown as ThreadView;
    expect(askState(view)).toBe("waiting");
    const [now] = withReplies([view], [notice, line("m2", BEN.id, "@{user:usr_asha} Yes, 14", { replyTo: "m1" })]);
    expect([now && askState(now), now?.inbox?.text]).toEqual(["answered", "Yes, 14"]);
    expect(withReplies([view], [notice, line("m2", CHEN.id, "Yes", { replyTo: "m1" })])[0]).toBe(view);
  });
});

describe("the words", () => {
  it("say what is still open and never more than one thing twice", () => {
    expect(stillOpen(0, undefined, ASHA.id)).toBe("");
    expect(stillOpen(1, undefined, ASHA.id)).toBe("1 comment is still open");
    expect(stillOpen(2, round([ask(), said(CHEN, "changes")]), ASHA.id)).toBe("2 comments are still open, Chen asked for changes, Ben has not looked yet");
    expect(stillOpen(0, round([ask()]), BEN.id)).toBe("2 people have not looked yet");
    expect([names([BEN]), names([BEN, CHEN]), names([BEN, CHEN, ASHA, BEN])]).toEqual(["Ben", "Ben and Chen", "Ben, Chen and 2 more"]);
  });
  it("tell everyone asked in one line, and call nobody a name in a frame mentions", () => {
    expect(askNotice({ people: [BEN, CHEN], frame: "Check @{user:usr_x} out", board: "Launch", again: false }))
      .toBe("Does “Check {user:usr_x} out” on the Launch board look good? Asked: @{user:usr_ben}, @{user:usr_chen}. Reply “Looks good”, or say what needs changes.");
    expect(askNotice({ people: [BEN], frame: "Checkout", board: "Launch", again: true })).toMatch(/^“Checkout” on the Launch board has changed\. Does it look good now\?/);
    expect(answerNotice({ to: ASHA.id, frame: "Checkout", board: "Launch", says: "changes", line: "Ask @Chen" })).toBe("@{user:usr_asha} “Checkout” on the Launch board needs changes: Ask Chen");
    expect(answerNotice({ to: ASHA.id, frame: "Checkout", board: "Launch", says: "good", line: "" })).toBe("@{user:usr_asha} “Checkout” on the Launch board looks good.");
  });
  it("give a comment's task its words and where they were said, under an id no shape has", () => {
    expect(threadWords("The total is wrong\nIt leaves out tax", "Ben", "Checkout")).toEqual({ title: "The total is wrong", notes: "It leaves out tax\n\nFrom Ben’s comment on “Checkout”." });
    const id = "t:aaaaaaaaaaaaaaaa";
    expect([isThreadLink(id), isShapeId(id), isThreadLink("t:12")]).toEqual([true, false, false]);
    expect(linkProblem(linkKey(id), { kind: "task", shape: id, title: "x", name: "Asha", state: "made", task: "tsk_1" })).toBeNull();
  });
});
