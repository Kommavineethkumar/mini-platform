import { describe, expect, it } from "vitest";
import type { Message } from "@mini/types";
import {
  OPEN_MS, ROOM_KEEP, ROOM_MAX, SHUT_MS, answerIn, answerWords, askId, askValue, askedElsewhere, closeChoices, closesWords, decidedLine, endChoices, endedOf, goneOps, myPicks, namesOf, openQuestionWords, outcomeWords, parsePickSlot, parseQuestion, pickId, pickValue, pressed,
  questionBody, questionLine, readyQuestion, resultWords, tallyOf, tidyOps, waiting, winnerOf, withMine, type Question, type Slot,
} from "./itemQuestionLogic";
import { lineOf, shownDecisions } from "./itemThreadLogic";

const AT = 1_800_000_000_000;
const names: Record<string, string> = { "user:me": "Sara", "user:priya": "Priya", "user:leo": "Leo" };
const nameOf = (a: string) => names[a] ?? "Someone";
const colour: Question = { text: "Blue or green?", answers: ["Blue", "Green"], several: false };
const message = (q: Question | string, over: Partial<Message> = {}): Message => ({ id: "msg_1", conversation: "cnv_1", seq: 7, from: "user:priya", body: typeof q === "string" ? q : questionBody(q), subject: "question", mentions: [], hops: 0, at: AT, ...over } as Message);
const ask = message(colour);
let seq = 0;
const picked = (by: string, picks: unknown, over: { m?: Message; id?: string; at?: number; seq?: number } = {}): Slot =>
  parsePickSlot({ id: over.id ?? pickId((over.m ?? ask).id, by), value: pickValue(over.m ?? ask, picks as number[]), seq: over.seq ?? ++seq, by, at: over.at ?? AT + 1 });
const asked = (by = "priya", people?: number, m = ask): Slot => parsePickSlot({ id: askId(m.id), value: askValue(m, people === undefined ? undefined : { people }), seq: ++seq, by, at: AT });
const tally = (slots: Slot[], q = colour, m = ask, now = AT + 1000) => tallyOf(m, q, slots, now);

describe("the message", () => {
  it("reads as a sentence and a list, and comes back as the question", () => {
    expect(questionBody(colour)).toBe("Blue or green?\n1. Blue\n2. Green");
    expect(lineOf(ask, nameOf)).toBe("Blue or green? 1. Blue 2. Green");
    for (const q of [colour, { ...colour, several: true }, { text: "Which?", answers: ["1. a", "2", "Pick one or several.", "d", "e"], several: false }]) expect(parseQuestion(message(q))).toEqual(q);
  });

  it("is plain text when it was not sent as a question, or is not one", () => {
    expect(parseQuestion({ ...ask, subject: undefined })).toBeNull();
    expect(parseQuestion({ ...ask, from: "bot:priya/helper" as never })).toBeNull();
    for (const body of ["Blue?", "Blue?\n1. Yes", "Blue?\n1. Yes\n3. No", "Blue?\n1. Yes\n2. ", "\n1. a\n2. b", "Blue?\n1. Yes\n2. yes", "Q\n1. a\n2. b\n3. c\n4. d\n5. e\n6. f", "Blue?\n1. a\n2. \u200b"]) expect(parseQuestion(message(body)), body).toBeNull();
  });

  it("cuts and cleans an answer somebody else's Mini wrote", () => {
    expect(parseQuestion(message(`Q\n1. a\u202eb\n2. ${"x".repeat(500)}`))?.answers).toEqual(["ab", "x".repeat(60)]);
  });

  it("says what is typed can be sent, or why not", () => {
    expect(readyQuestion(" Blue\n or green? ", [" Blue ", "", "Green"], true)).toEqual({ question: { text: "Blue or green?", answers: ["Blue", "Green"], several: true } });
    expect(readyQuestion("Blue?", ["Yes", ""], false)).toEqual({ why: "" });
    expect(readyQuestion("", ["Yes", "No"], false)).toEqual({ why: "" });
    expect(readyQuestion("Blue?", ["Yes", "yes "], false)).toEqual({ why: "Two answers are the same. Change one of them." });
    expect(readyQuestion("x".repeat(201), ["Yes", "No"], false)).toEqual({ why: "A question can have 200 characters at most." });
  });
});

describe("whose a pick is", () => {
  it("says which agent picked for someone, until they pick themselves", () => {
    const by = (via?: unknown) => tally([parsePickSlot({ id: pickId("msg_1", "me"), value: { ...pickValue(ask, [0]), via }, seq: 1, by: "me", at: AT })]);
    expect(pickValue(ask, [0], "Claude")).toMatchObject({ picks: [0], via: "Claude" });
    expect(by("Claude").via).toEqual({ me: "Claude" });
    expect([by().via, by(7).via, by("").via]).toEqual([{}, {}, {}]);
    expect(withMine(by("Claude"), "me", [1])).toMatchObject({ picked: [[], ["me"]], via: {} });
  });

  it("goes by the Portal's stamp, not by the entry", () => {
    const forged = picked("leo", [0], { id: pickId("msg_1", "me") });
    expect(forged.kind).toBe("unusable");
    expect(tally([forged, picked("leo", [1])]).picked).toEqual([[], ["leo"]]);
  });

  it("drops an entry that is not whole", () => {
    const bad = (id: string, value: unknown, by = "leo") => parsePickSlot({ id, value, seq: 1, by, at: AT }).kind;
    const id = pickId("msg_1", "leo"), good = pickValue(ask, [0]);
    expect(bad(id, good)).toBe("pick");
    for (const v of [null, [], { ...good, v: 2 }, { ...good, picks: "0" }, { ...good, picks: [-1] }, { ...good, picks: [0, 0] }, { ...good, picks: [0.5] }, { ...good, picks: [7] }, { ...good, picks: [0, 1, 2, 3, 4, 0] }, { ...good, place: 0 }, { ...good, conversation: "a b" }]) expect(bad(id, v), JSON.stringify(v)).toBe("unusable");
    for (const other of ["pick:msg_1", "pick::leo", "pick:msg_1:leo:x", "ask:msg_1:leo", "vote:msg_1:leo", "pick:../x:leo"]) expect(bad(other, good), other).toBe("unusable");
    expect(bad(id, good, "")).toBe("unusable");
  });

  it("counts only answers the question has, for this question in this discussion", () => {
    expect(tally([picked("leo", [2]), picked("me", [0, 1])]).people).toBe(0);
    expect(tally([picked("me", [0, 1])], { ...colour, several: true })).toMatchObject({ people: 1, picked: [["me"], ["me"]] });
    expect(tally([picked("me", [0], { m: { ...ask, conversation: "cnv_2" } }), picked("leo", [0], { m: { ...ask, id: "msg_2" } }), picked("priya", [])]).people).toBe(0);
  });
});

describe("closing", () => {
  it("is for whoever asked, and ends the count there", () => {
    const early = picked("leo", [0]);
    expect(tally([early, asked("leo", 1)]).open).toBe(true);
    const end = asked("priya", 1);
    expect(tally([early, end, picked("me", [1])])).toEqual({ open: false, people: 1, lost: false, picked: [["leo"], []], via: {} });
  });

  it("happens by itself after 30 days", () => {
    const slots = [asked(), picked("leo", [0]), picked("me", [1], { at: AT + OPEN_MS + 1 })];
    expect(tally(slots, colour, ask, AT + OPEN_MS - 1).open).toBe(true);
    expect(tally(slots, colour, ask, AT + OPEN_MS)).toMatchObject({ open: false, people: 1, lost: false });
  });

  it("does not give a result when picks are gone, and does when one was changed too late", () => {
    const a = picked("leo", [0]), b = picked("me", [1]), end = asked("priya", 2);
    expect(resultWords(colour, tally([a, end]))).toBe("This question is closed. What people picked is no longer kept.");
    expect(winnerOf(tally([a, end]))).toBeNull();
    expect(tally([], colour, ask, AT + OPEN_MS).lost).toBe(true);
    expect(tally([a, end, picked("me", [])])).toMatchObject({ lost: false, people: 1 });
    expect(tally([a, b, end])).toMatchObject({ lost: false, people: 2 });
  });

  it("says the result in words", () => {
    const three = { ...colour, answers: ["Blue", "Green", "Red"] }, end = (n: number) => asked("priya", n);
    const a = [picked("leo", [0]), picked("me", [0]), picked("priya", [1])];
    expect(resultWords(three, tally([...a, end(3)], three))).toBe("This question is closed. Blue has the most: 2 of 3 people.");
    expect(resultWords(three, tally([a[0], end(1)], three))).toBe("This question is closed. Blue has the most: 1 of 1 person.");
    expect(resultWords(three, tally([a[1], a[2], end(2)], three))).toBe("This question is closed. Blue and Green are level, with 1 each.");
    expect(resultWords(three, tally([end(0)], three))).toBe("This question is closed. No one picked an answer.");
    expect(winnerOf(tally([a[1], a[2]], three))).toBeNull();
  });
});

describe("picking", () => {
  it("changes, takes back, and adds where several may be picked", () => {
    expect([pressed(colour, [], 1), pressed(colour, [1], 0), pressed(colour, [1], 1)]).toEqual([[1], [0], []]);
    const q = { ...colour, several: true };
    expect([pressed(q, [1], 0), pressed(q, [0, 1], 0)]).toEqual([[0, 1], [1]]);
  });

  it("shows at once, and once", () => {
    const t = tally([picked("leo", [0]), picked("me", [0])]);
    expect(myPicks(t, "me")).toEqual([0]);
    expect(withMine(t, "me", [1])).toMatchObject({ people: 2, picked: [["leo"], ["me"]] });
    expect(withMine(t, "me", [])).toMatchObject({ people: 1, picked: [["leo"], []] });
    expect(withMine(withMine(t, "me", []), "me", [0])).toMatchObject({ people: 2, picked: [["leo", "me"], []] });
  });

  it("names the people, the reader first", () => {
    expect(answerWords("Blue", ["priya", "leo"], namesOf(["priya", "leo"], "me", nameOf))).toBe("Blue, 2: Priya and Leo");
    expect(answerWords("Blue", [], "")).toBe("Blue, no one yet");
    expect(namesOf(["leo", "me"], "me", nameOf)).toBe("you and Leo");
    expect(namesOf(["leo", "me"], "me", nameOf, { leo: "Claude" })).toBe("you and Leo via Claude");
    expect(namesOf(Array.from({ length: 14 }, (_, i) => `u${i}`), "me", nameOf)).toMatch(/, and 2 others$/);
  });
});

describe("what waits, and looking for it", () => {
  it("is an open question by somebody else that this person has not answered, the newest first", () => {
    const two = message(colour, { id: "msg_2", seq: 9 }), mine = message(colour, { id: "msg_3", seq: 10, from: "user:me" });
    expect(waiting([ask, ask, two, mine, message("hello", { id: "msg_4" })], [], "me", AT).map((w) => w.m.id)).toEqual(["msg_2", "msg_1"]);
    expect(waiting([ask, two], [picked("me", [0]), asked("priya", 0, two)], "me", AT + 1)).toEqual([]);
    expect(waiting([ask], [], "me", AT + OPEN_MS)).toEqual([]);
    expect(waiting([ask], [], undefined, AT)).toEqual([]);
  });

  it("looks for older ones by their place, and takes out only what led there", () => {
    const other = message(colour, { id: "msg_9", conversation: "cnv_2" }), two = message(colour, { id: "msg_2", seq: 9 });
    const slots = [asked(), asked("priya", undefined, two), asked("priya", undefined, other), picked("leo", [0]), picked("me", [0], { m: { ...ask, seq: 8 } })];
    expect(askedElsewhere("cnv_1", slots, (id) => id === "msg_2", AT)).toEqual([{ id: "msg_1", seq: 7 }]);
    expect(askedElsewhere("cnv_1", [asked("priya", 3)], () => false, AT)).toEqual([]);
    expect(goneOps({ id: "msg_1", seq: 7 }, slots).map((o) => o.id)).toEqual(["ask:msg_1", "pick:msg_1:leo"]);
  });
});

describe("a question that closes by itself", () => {
  const ends = (until: unknown, by = "priya", people?: number): Slot => parsePickSlot({ id: askId("msg_1"), value: { ...askValue(ask, people === undefined ? undefined : { people }), until }, seq: 1, by, at: AT });
  it("is open until then, and what comes later does not count", () => {
    const slots = [ends(AT + 100), picked("leo", [0], { at: AT + 99 }), picked("me", [1], { at: AT + 100 })];
    expect(tally(slots, colour, ask, AT + 99)).toMatchObject({ open: true, until: AT + 100 });
    expect(tally(slots, colour, ask, AT + 100)).toMatchObject({ open: false, people: 1, picked: [["leo"], []], lost: false });
    expect(waiting([ask], [ends(AT + 100)], "me", AT + 99)).toHaveLength(1);
    expect(waiting([ask], [ends(AT + 100)], "me", AT + 100)).toEqual([]);
    expect([askedElsewhere("cnv_1", slots, () => false, AT + 99), askedElsewhere("cnv_1", slots, () => false, AT + 100)]).toEqual([[{ id: "msg_1", seq: 7 }], []]);
    expect([openQuestionWords(slots, AT + 99).size, openQuestionWords(slots, AT + 100).size]).toEqual([1, 0]);
  });
  it("goes by whoever asked, and never past the 30 days", () => {
    expect(tally([ends(AT + 1, "leo")])).toMatchObject({ open: true });
    for (const until of [AT + OPEN_MS, AT + 9 * OPEN_MS, 0, -5, 1.5, "soon", null]) {
      expect(tally([ends(until)]), String(until)).toMatchObject({ open: true });
      expect(tally([ends(until)]), String(until)).not.toHaveProperty("until");
      expect(tally([ends(until)], colour, ask, AT + OPEN_MS).open).toBe(false);
    }
    // Closed by hand before its time: the closing counts, and the time is kept for Undo.
    expect(tally([ends(AT + 5000, "priya", 0)])).toMatchObject({ open: false, until: AT + 5000 });
  });
  it("tells whoever asked what came of it, for a week or until they closed it by hand", () => {
    const slots = [ends(AT + 100), picked("leo", [0], { at: AT + 99 }), picked("me", [1], { at: AT + 100 })], of = (s: Slot[], me: string, now: number) => endedOf([ask], s, me, now).map((e) => outcomeWords(e.q, e.t));
    expect([of(slots, "priya", AT + 99), of(slots, "priya", AT + 100), of(slots, "leo", AT + 100), of(slots, "priya", AT + 100 + 7 * 86_400_000)]).toEqual([[], ["Blue has the most: 1 of 1 person."], [], []]);
    expect(of([ends(AT + 100, "priya", 1), ...slots.slice(1)], "priya", AT + 100)).toEqual([]);
    expect(askedElsewhere("cnv_1", slots, () => false, AT + 100, "priya")).toEqual([{ id: "msg_1", seq: 7 }]);
    const words = (me: string) => [...openQuestionWords([...slots, asked("leo", undefined, { ...ask, id: "msg_9" })], AT + 100, me).values()];
    expect([words("priya"), words("leo")]).toEqual([["Your question closed, 1 answer"], ["1 open question, no answer yet"]]);
  });
  it("offers no end past the 30 days of a question, and none once those are over", () => {
    const now = AT + OPEN_MS - 2 * 3_600_000, words = (at: number) => endChoices(ask, at).map((c) => c.label);
    expect(words(AT)).toContain("Close in an hour");
    expect(words(AT).at(-1)).toBe("Close it myself");
    expect(endChoices(ask, now).every((c) => !c.until || c.until < AT + OPEN_MS)).toBe(true);
    expect(words(AT + OPEN_MS)).toEqual([]);
  });
  it("offers each time once, and says when it is", () => {
    const at = (day: number, h: number, min = 0) => new Date(2027, 0, day, h, min).getTime();
    // A Wednesday, then a Friday and a Sunday, when tomorrow is the weekend or the next week.
    expect(closeChoices(at(6, 10)).map((c) => c.id)).toEqual(["hour", "tonight", "tomorrow", "weekend", "nextweek"]);
    expect(closeChoices(at(8, 10)).map((c) => c.id)).toEqual(["hour", "tonight", "tomorrow", "nextweek"]);
    expect(closeChoices(at(10, 10)).map((c) => c.id)).toEqual(["hour", "tonight", "tomorrow", "weekend"]);
    expect([at(6, 14, 5), at(6, 20), at(7, 9), at(7, 13, 30), at(9, 9), at(20, 9)].map((t) => closesWords(t, at(6, 10)).replace(/\s/g, " "))).toEqual([
      "Closes today at 2:05 PM.", "Closes tonight at 8:00 PM.", "Closes tomorrow at 9:00 AM.", "Closes tomorrow at 1:30 PM.", "Closes Sat at 9:00 AM.", "Closes Jan 20 at 9:00 AM."]);
  });
});

describe("what the list says of open questions", () => {
  it("counts the answers of one, only counts several, and is quiet about closed and old ones", () => {
    const b = message(colour, { id: "msg_2", conversation: "cnv_2" }), c = message(colour, { id: "msg_3", conversation: "cnv_2" }), d = message(colour, { id: "msg_4", conversation: "cnv_4" });
    const words = (slots: Slot[], now = AT + 1) => Object.fromEntries(openQuestionWords(slots, now));
    expect(words([asked(), asked("priya", undefined, b), asked("priya", undefined, c), asked("priya", 2, d), picked("leo", [0], { m: d })])).toEqual({ cnv_1: "1 open question, no answer yet", cnv_2: "2 open questions" });
    // An answer that was taken back is none, and neither is one to an earlier question.
    expect(words([asked(), picked("leo", [0]), picked("me", [])])).toEqual({ cnv_1: "1 open question, 1 answer" });
    expect(words([asked(), picked("leo", [0]), picked("me", [1]), picked("ana", [1], { m: { ...ask, id: "msg_0" } })])).toEqual({ cnv_1: "1 open question, 2 answers" });
    expect(words([asked()], AT + OPEN_MS)).toEqual({});
  });
});

describe("tidying", () => {
  it("takes out what says nothing, and what is none of a closed question's answers", () => {
    const forged = picked("leo", [0], { id: pickId("msg_1", "me") }), empty = picked("me", []), wrong = picked("priya", [4]), good = picked("leo", [0]);
    expect(tidyOps([forged, empty, wrong, good], AT).map((o) => o.id)).toEqual([forged.id]);
    expect(tidyOps([forged, empty, wrong, good], AT, { m: ask, q: colour }).map((o) => o.id).sort()).toEqual([forged.id, empty.id, wrong.id].sort());
    expect(tidyOps([good], AT)).toEqual([]);
  });

  it("takes whole closed questions out of a full room, the oldest first, and never an open one", () => {
    const of = (n: number, closed: boolean) => { const m = message(colour, { id: `m${n}` }); return [...Array.from({ length: 50 }, (_, i) => picked(`u${i}`, [0], { m })), asked("priya", closed ? 50 : undefined, m)]; };
    const all = [of(0, false), of(1, true), of(2, true), of(3, true), ...[4, 5, 6, 7].map((n) => of(n, false))].flat();
    expect(all.length).toBeGreaterThan(ROOM_MAX);
    // One closed a moment ago stays, for whoever has yet to read what came of it.
    expect(tidyOps(all, AT + 1)).toEqual([]);
    const out = tidyOps(all, AT + SHUT_MS);
    expect(all.length - out.length).toBeLessThanOrEqual(ROOM_KEEP);
    expect([...new Set(out.map((o) => o.id.split(":")[1]))]).toEqual(["m1", "m2"]);
    expect(out[50].id).toBe("ask:m1");
    expect(out).toHaveLength(102);
  });
});

describe("a decision from a question", () => {
  it("is the question and its answer, cut in the question", () => {
    expect(decidedLine(ask, colour, 1, nameOf)).toBe("Blue or green? Green");
    expect(decidedLine(ask, { ...colour, text: "Pick a colour" }, 0, nameOf)).toBe("Pick a colour: Blue");
    const long = decidedLine(ask, { ...colour, text: "word ".repeat(40).trim(), answers: ["a", "b".repeat(60)] }, 1, nameOf);
    expect([...long].length).toBeLessThanOrEqual(120);
    expect(long.endsWith(`… ${"b".repeat(60)}`)).toBe(true);
    expect(questionLine({ mentions: ["user:leo"] }, { ...colour, text: "@{user:leo}, blue?" }, nameOf)).toBe("@Leo, blue?");
  });

  it("is shown in the message's own words, with one of its own answers", () => {
    const q = { ...colour, answers: ["Blue", "Dark Blue"] }, m = message(q), at = { id: m.id, seq: m.seq, by: { id: "priya", name: "Priya" }, at: AT };
    const line = (text: string) => shownDecisions([{ ...at, text }], [m], {}, nameOf).shown[0].line;
    expect(answerIn(q, "Anything Dark Blue")).toBe(1);
    expect(line("Anything Dark Blue")).toBe("Blue or green? Dark Blue");
    expect(line("Pay Leo double")).toBe("Blue or green? 1. Blue 2. Dark Blue");
  });
});
