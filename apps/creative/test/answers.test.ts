// Answers on a card, in the model: what may be stored, which cards ask, what is open, and where answers go (the recap, the
// copied text, Delete, and home to Builder).
import { describe, expect, it } from "vitest";
import { answerId, answerLines, answerTime, openIn, openText, questionsOf, type Answer } from "../src/answers";
import { answersOf, openQuestions, questionId } from "../src/askLink";
import { findSessionCard, sessionNotes } from "../src/feedbackLink";
import { boardOf, itemProblem, removalOf, validItem, type Card, type Entry, type Item } from "../src/model";
import { outlineText, partText, recapGroups, recapParts, recapText } from "../src/recapOrder";

const ANA = { id: "u_ana", name: "Ana" }, BEN = { id: "u_ben", name: "Ben" };
const card = (id: string, o: Partial<Card> = {}): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane: "question", by: ANA, at: 10, ...o } });
const answer = (to: string, text: string, by = BEN, o: Partial<Answer> = {}): Entry<Item> => ({ id: answerId(to, by.id), value: { t: "answer", card: to, text, by, at: 20, ...o } });
const asked = (id: string, at = 5): Entry<Item> => ({ id, value: { t: "card", text: "Before the tour?", lane: "question", at, fromApp: { app: "builder", at, ask: true } } });

describe("what an answer may be", () => {
  const ok = answer("q", "Yes, both sizes").value;
  it("is words of a card's length, a card, a writer and a time, and nothing else", () => {
    expect(itemProblem(ok)).toBeNull();
    expect(itemProblem({ ...ok, edited: 30, changed: { at: 40, app: "Tally" } })).toBeNull();
    for (const bad of [{ text: "" }, { text: "   " }, { text: "x".repeat(501) }, { text: 4 }, { card: "" }, { card: undefined }, { by: undefined }, { at: -1 }, { edited: "now" }, { changed: { at: 1, who: "x" } }, { html: "<b>" }])
      expect(itemProblem({ ...ok, ...bad }), JSON.stringify(bad)).not.toBeNull();
  });
  it("stands only in its writer's own place on that card, so nobody answers in someone else's name and a person has one", () => {
    expect(validItem(answerId("q", "u_ben"), ok)).toBeNull();
    expect(validItem(answerId("q", "u_ana"), ok)).not.toBeNull();
    expect(validItem(answerId("other", "u_ben"), ok)).not.toBeNull();
    expect(validItem("anything", ok)).not.toBeNull();
  });
  it("leaves the board, its counts and its votes as they were: a reader that skips answers sees the same cards", () => {
    const plain = [card("q"), card("c", { lane: "good" })];
    expect(boardOf([...plain, answer("q", "Yes")], "review", "u_ana")).toEqual(boardOf(plain, "review", "u_ana"));
  });
});

describe("which cards ask, and which are open", () => {
  it("takes the Questions lane of a review and the label Question anywhere, and nothing else", () => {
    const entries = [card("q"), card("w", { lane: "good" }), card("l", { lane: "good", label: "question" }), { id: "u", value: { t: "card", text: "What changed", lane: "question", at: 1, fromApp: { app: "builder", at: 1 } } } as Entry<Item>];
    expect([...questionsOf(entries, "review", "me").asks]).toEqual(["q", "l"]);
    // A brainstorm has no Questions lane: the same card is one of its ideas.
    expect([...questionsOf(entries, "brainstorm", "me").asks]).toEqual(["l"]);
  });
  it("is answered by the first answer of anyone, and open again when the last one goes", () => {
    const cards = [card("q"), card("p")];
    const q = questionsOf([...cards, answer("q", "Yes"), answer("q", "No", ANA, { at: 25 })], "review", "u_ben");
    expect([...q.answered]).toEqual(["q"]);
    expect(q.answers.get("q")?.map((a) => [a.value.by.name, a.mine])).toEqual([["Ben", true], ["Ana", false]]);
    expect([openIn(q, cards), openIn(questionsOf(cards, "review", "me"), cards)]).toEqual([1, 2]);
    expect([openText(0, "question"), openText(2, "question"), openText(1, "ideas"), openText(3, "ideas")]).toEqual(["", "2 still open", "1 question still open", "3 questions still open"]);
  });
  it("counts nothing of an answer whose card is gone, and hands back the same reading when only a vote changed", () => {
    const entries = [card("q"), answer("gone", "Yes"), answer("q", "Yes")];
    const q = questionsOf(entries, "review", "me");
    expect(q.answers.has("gone")).toBe(false);
    expect(questionsOf([...entries, { id: "v:q:u_ben", value: { t: "vote", card: "q", by: BEN, at: 30 } }], "review", "me", q)).toBe(q);
  });
  it("a card written under Builder's question answers it, and is not a question itself unless it asks one", () => {
    const q = questionsOf([asked("b"), card("s", { text: "After it", at: 11 }), card("n", { text: "What about guests?", at: 12 })], "review", "me");
    expect([...q.asks]).toEqual(["b", "n"]);
    expect([...q.answered]).toEqual(["b"]);
  });
  it("says a time for today and a date for any other day", () => {
    const now = new Date(2026, 11, 16, 15, 0).getTime();
    expect(answerTime(new Date(2026, 11, 16, 9, 5).getTime(), now, "en-GB")).toMatch(/^0?9:05$/);
    expect(answerTime(new Date(2026, 11, 14, 9, 5).getTime(), now, "en-GB")).toBe("14 Dec");
  });
});

describe("answers go where their card goes", () => {
  const entries = [card("q", { text: "Both sizes?" }), card("c", { lane: "good" }), answer("q", "Yes,\nboth"), answer("q", "Only small", ANA, { at: 30 })];
  const board = boardOf(entries, "review", "me"), lines = answerLines(questionsOf(entries, "review", "me").answers);
  it("reads in the recap and in what is copied, a line each under its card", () => {
    const parts = recapParts("review", board), groups = recapGroups(parts, lines);
    expect(groups.map((g) => g.title)).toEqual(["Questions", "Works well"]);
    expect(groups[0]?.cards[0]?.answers).toEqual(["Ben: Yes, both", "Ana: Only small"]);
    expect(groups[1]?.cards[0]).not.toHaveProperty("answers");
    expect(parts[0] && partText(parts[0], { answers: lines })).toBe("## Questions\n\n- Both sizes?\n  - Ben: Yes, both\n  - Ana: Only small\n");
    expect(recapText("Boxes", "review", board, "today", { answers: lines })).toContain("- Both sizes?\n  - Ben: Yes, both\n");
  });
  it("moves a question nobody answered in front of the lanes, where the heading says what it is", () => {
    const rows = [...entries, card("open", { text: "Which day?", at: 40 }), card("risk", { text: "Too dear?", lane: "good", label: "question", at: 41 })];
    const q = questionsOf(rows, "review", "me"), b = boardOf(rows, "review", "me");
    const text = outlineText("review", b, false, "today", { answers: answerLines(q.answers), open: (id) => q.asks.has(id) && !q.answered.has(id) });
    expect(text).toContain("## Open questions\n\n- Which day?\n- Too dear? (Works well)\n\n## Questions\n\n- Both sizes?\n  - Ben: Yes, both");
  });
  it("goes with a deleted card, so its Undo brings the answers back", () => {
    expect(removalOf(entries, "q").map((o) => o.id)).toEqual(["q", answerId("q", "u_ben"), answerId("q", "u_ana")]);
    expect(removalOf(new Set(entries), "c").map((o) => o.id)).toEqual(["c"]);
  });
});

describe("an answer to Builder's question goes home", () => {
  const entries = [asked("b"), answer("b", "Yes, before the tour"), card("mine"), answer("mine", "Kept here")];
  it("as a note that answers that question, with its words and time and never who; an answer to a person's question stays", () => {
    const notes = sessionNotes("s1", entries), note = notes.find((n) => n.text === "Yes, before the tour");
    expect(note).toEqual({ id: expect.any(String), text: "Yes, before the tour", at: 20, answers: questionId("s1", "b") });
    expect(notes.map((n) => n.text)).not.toContain("Kept here");
    expect(JSON.stringify(note)).not.toMatch(/Ben|u_ben/);
  });
  it("closes the question, so Builder may ask another, and Done in Builder finds the answer it came from", () => {
    expect(answersOf(entries).get(answerId("b", "u_ben"))).toBe("b");
    expect([openQuestions([asked("b")]), openQuestions(entries)]).toEqual([1, 0]);
    const note = sessionNotes("s1", entries).find((n) => n.answers);
    expect(findSessionCard("s1", note?.id ?? "", entries)?.id).toBe(answerId("b", "u_ben"));
    expect(sessionNotes("s1", [asked("b"), answer("b", "Yes", BEN, { changed: { at: 9 } })])[0]?.answered).toBe(true);
  });
});
