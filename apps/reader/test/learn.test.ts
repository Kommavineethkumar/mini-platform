// Learn a PDF's words (Labs), the rules: what a card holds, how a deck's answer is read, how well a word is known, what is kept
// on this device, and where the lines go. Plans come from Flashcards' own schedule, so the two cannot drift apart unseen.
import { describe, expect, it } from "vitest";
import { dayOf as theirDay, onDay } from "../../flashcards/src/days";
import { NAME_MAX, TEXT_MAX } from "../../flashcards/src/decks";
import { answered, type Answer, NEW_PLAN, type Plan } from "../../flashcards/src/schedule";
import { indexTerms, type Term } from "../src/labs/terms";
import { wordsOn } from "../src/learn/lines";
import {
  allKnown, cardOf, cardWords, cut, dayOf, deckName, isOurs, LIMITS, learnKey, learnable, match, movedOn, plain, readAdded, readDeck, readDecks, readLink, sameLink, stepOf, tallyWords, writeLink,
  type Deck, type DeckCard, type Link,
} from "../src/learn/steps";

const NOW = new Date(2026, 11, 24, 10).getTime(), DAY = 86_400_000;
const term = (name: string, text = `“${name}” means a thing.`, over: Partial<Term> = {}): Term => ({ key: name, term: name, short: false, definitions: [{ page: 1, label: "1", blockId: "b1", text, on: text }], ...over });
const card = (front: string, over: Partial<DeckCard> = {}): DeckCard => ({ id: `c-${front}`, front, back: `“${front}” means a thing.`, paused: false, plan: { k: "new", due: 0, ivl: 0 }, ...over });
const deck = (cards: DeckCard[], over: Partial<Deck> = {}): Deck => ({ id: "d_1", name: "Deal", ready: 0, cards, ...over });
const review = (ivl: number, due = dayOf(NOW) + ivl): DeckCard["plan"] => ({ k: "review", ivl, due });
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };

describe("what is sent", () => {
  it("is the term and the PDF's own words, within what Flashcards takes", () => {
    expect(LIMITS).toMatchObject({ side: TEXT_MAX, name: NAME_MAX });
    expect(cardOf(term("Fees"))).toEqual({ front: "Fees", back: "“Fees” means a thing." });
    const long = must(cardOf(term("Fees", "word ".repeat(600))));
    expect(long.back.length).toBeLessThanOrEqual(TEXT_MAX);
    expect(long.back.endsWith("word …")).toBe(true);
  });
  it("is the long form for a short one, and both meanings of a term defined twice, each once", () => {
    const d = must(term("SLA").definitions[0]);
    expect(cardOf(term("SLA", "", { definitions: [{ ...d, text: "The Service Level Agreement (SLA) sets targets.", long: "Service Level Agreement" }] }))?.back).toBe("Service Level Agreement");
    expect(cardOf(term("Fees", "", { definitions: [{ ...d, text: "One." }, { ...d, text: "Two." }, { ...d, text: "One." }] }))?.back).toBe("One. / Two.");
  });
  it("leaves out a term with no words for it, and references", () => {
    expect(learnable([term("A1", ""), term("A2"), term("Table 3", "x y", { reference: true })]).map((t) => t.key)).toEqual(["A2"]);
  });
  it("drops control characters and marks that turn the writing round", () => {
    expect(plain("a\u0000b\u202Ec\n\n d\u2066")).toBe("a bc d");
    expect(plain(7)).toBe("");
  });
  it("cuts at a word, and never through a letter of two units", () => {
    expect(cut("one two three", 13)).toBe("one two three");
    expect(cut("alpha beta gamma", 14)).toBe("alpha beta …");
    const pair = cut("😀".repeat(20), 13);
    expect(pair.length).toBeLessThanOrEqual(13);
    expect(pair).not.toMatch(/[\ud800-\udbff](?![\udc00-\udfff])/);
  });
  it("names the deck after the title, within the limit, and counts on when that name is taken", () => {
    expect(deckName("  Master\nServices ")).toBe("Master Services");
    expect(deckName("")).toBe("PDF");
    const long = "A very long agreement about services between two parties and others";
    expect(deckName(long).length).toBeLessThanOrEqual(NAME_MAX);
    expect(deckName(long, 12)).toMatch(/ … \(12\)$/);
    expect(deckName(long, 12).length).toBeLessThanOrEqual(NAME_MAX);
  });
});

describe("how well a word is known", () => {
  const along = (answers: readonly Answer[]) => {
    let p: Plan = { ...NEW_PLAN }, ms = NOW;
    const steps = [stepOf(p)];
    for (const a of answers) {
      p = answered(p, a, "card", { ms, day: theirDay(ms) });
      steps.push(stepOf(p));
      ms = p.k === "review" ? ms + (p.due - theirDay(ms)) * DAY : p.due;
    }
    return { steps, p, days: Math.round((ms - NOW) / DAY) };
  };
  it("goes one step at a time along Flashcards' own schedule, and is known after about two weeks of good answers", () => {
    const { steps } = along(Array.from({ length: 6 }, () => "good" as const));
    expect(steps).toEqual([0, 1, 1, 1, 2, 3, 3]);
  });
  it("comes back to learning when it is forgotten", () => {
    const { steps } = along(["good", "good", "good", "good", "good", "again", "good"]);
    expect(steps.slice(-3)).toEqual([3, 1, 1]);
  });
  it("does not take one easy answer for knowing it", () => { expect(along(["easy"]).steps).toEqual([0, 1]); });
  it("says when it comes back in words, by the same calendar as Flashcards", () => {
    const say = (plan: DeckCard["plan"], paused = false) => cardWords({ plan, paused }, NOW), today = dayOf(NOW);
    expect(today).toBe(theirDay(NOW));
    expect(say({ k: "new", due: 0, ivl: 0 })).toBe("New in Flashcards");
    expect(say({ k: "learn", due: NOW + 6 * 60_000, ivl: 0 })).toBe("Learning, back in 6 min");
    expect(say({ k: "learn", due: NOW - 1, ivl: 0 })).toBe("Learning, ready to review");
    expect(say({ k: "learn", due: NOW + DAY, ivl: 0 })).toBe("Learning, ready to review");
    expect(say(review(1))).toBe("Learning, back tomorrow");
    expect(say(review(8, today + 3))).toBe("Nearly known, back on Sunday");
    expect(say(review(20))).toBe("Known, back in 20 days");
    expect(say(review(200))).toBe("Known, back in 7 months");
    expect(say(review(20, today - 4))).toBe("Known, ready to review");
    expect(say(review(3), true)).toBe("Learning, paused in Flashcards");
    for (let n = 1; n < 100; n++) expect(say(review(3, today + n))).toBe(`Learning, back ${onDay(today + n, today)}`);
  });
  it("counts what is known", () => {
    expect(tallyWords([])).toBeNull();
    expect(tallyWords([0, 1])).toBe("You know none of 2 yet.");
    expect(tallyWords([3, 1, 3])).toBe("You know 2 of 3.");
    expect(tallyWords([3, 3])).toBe("You know all 2.");
    expect(tallyWords([3])).toBe("You know the word you chose.");
  });
});

describe("a deck's answer", () => {
  it("is read part by part, and odd parts are left out", () => {
    const got = must(readDeck({ deck: { id: "d_1", name: "Deal\u202E", ready: 2.5, team: { where: "Acme" } }, cards: [{ id: "c1", front: " Fees\n", back: "x", paused: true, plan: { k: "review", due: 5, ivl: 9 } }, { id: 7, front: "no" }, null, { id: "c2", front: "" }, { id: "c3", front: "SLA", plan: "odd" }] }));
    expect(got).toEqual({ id: "d_1", name: "Deal", ready: 2, where: "Acme", cards: [{ id: "c1", front: "Fees", back: "x", paused: true, plan: { k: "review", due: 5, ivl: 9 } }, { id: "c3", front: "SLA", back: "", paused: false, plan: { k: "new", due: 0, ivl: 0 } }] });
  });
  it("is nothing when it is not one", () => {
    for (const odd of [null, undefined, "x", [], {}, { deck: {} }, { deck: { id: "d", name: "n" } }, { deck: { id: "<b>", name: "n" }, cards: [] }]) expect(readDeck(odd)).toBeNull();
    expect(readDecks({ decks: "x" })).toBeNull();
    expect(readDecks({ decks: [{ id: "d_1", name: "A", ready: 0 }, 5] })).toHaveLength(1);
    expect(readAdded({ added: 3 })).toBeNull();
  });
  it("still says it is shared when it does not say with whom", () => { expect(readDecks({ decks: [{ id: "d", name: "A", team: {} }] })?.[0]?.where).toBe("others"); });
});

describe("which card is whose", () => {
  const terms = [term("Fees"), term("Party"), term("SLA")];
  const link = (cards: [string, { id?: string; front?: string; step?: 0 | 1 | 2 | 3 }][], over: Partial<Link> = {}): Link => ({ deck: "d_1", name: "Deal", cards: new Map(cards.map(([t, c]) => [t, { front: t, step: 0, ...c }])), ...over });
  it("finds a card by its id after its text was changed, and one sent just now by its front", () => {
    const got = match(link([["Fees", { id: "c9" }], ["Party", {}]]), terms, deck([card("What are fees?", { id: "c9", plan: review(8) }), card("Party")]));
    expect([...got.link.cards]).toEqual([["Fees", { id: "c9", front: "Fees", step: 2 }], ["Party", { id: "c-Party", front: "Party", step: 0 }]]);
  });
  it("takes a card the person wrote for a term, but never one card for two terms", () => {
    const got = match(link([["Fees", { id: "c9" }]]), terms, deck([card("Party", { id: "c9" }), card("SLA")]));
    expect([...got.cards].map(([t, c]) => [t, c.id])).toEqual([["Fees", "c9"], ["SLA", "c-SLA"]]);
  });
  it("forgets a card that is gone, and keeps the deck's new name", () => {
    const got = match(link([["Fees", { id: "x" }]]), terms, deck([], { name: "Contract words" }));
    expect(got.link).toEqual({ deck: "d_1", name: "Contract words", cards: new Map() });
  });
  it("names only the words that moved on, with the line each had", () => {
    const was = link([["Fees", { step: 1 }], ["Party", { step: 3 }], ["SLA", { step: 2 }]]), now = link([["Fees", { step: 3 }], ["Party", { step: 1 }], ["SLA", { step: 2 }]]);
    expect([...movedOn(was, now)]).toEqual([["Fees", 1]]);
    expect(movedOn(null, now).size).toBe(0);
  });
  it("says once that all are known, and again only after one was forgotten", () => {
    const all = link([["Fees", { step: 3 }]]), first = allKnown(all);
    expect(first).toEqual({ link: { ...all, said: true }, say: true });
    expect(allKnown(first.link)).toEqual({ link: first.link, say: false });
    const slipped = allKnown({ ...link([["Fees", { step: 1 }]]), said: true });
    expect(slipped).toEqual({ link: link([["Fees", { step: 1 }]]), say: false });
    expect(allKnown(link([])).say).toBe(false);
  });
  it("knows a deck of this PDF's name for its own only by a card this PDF would make", () => {
    expect(isOurs(deck([card("Fees")]), terms)).toBe(true);
    expect(isOurs(deck([card("Fees", { back: "Dinero" })]), terms)).toBe(false);
  });
});

describe("what is kept on this device", () => {
  const link: Link = { deck: "d_1", name: "Deal", cards: new Map([["Fees", { id: "c1", front: "Fees", step: 2 }], ["SLA", { front: "SLA", step: 0 }]]), said: true };
  it("comes back as it was written, as plain data", () => {
    const kept = JSON.parse(JSON.stringify(writeLink(link)));
    expect(kept).toEqual({ v: 1, deck: "d_1", name: "Deal", cards: [{ t: "Fees", id: "c1", s: 2 }, { t: "SLA", s: 0 }], said: true });
    expect(readLink(kept)).toEqual(link);
    expect(sameLink(link, must(readLink(kept)))).toBe(true);
  });
  it("is nothing when it cannot be read, and is bounded", () => {
    for (const odd of [null, 1, "x", [], {}, { v: 2, deck: "d" }, { v: 1 }, { v: 1, deck: "a b" }]) expect(readLink(odd)).toBeNull();
    expect(readLink({ v: 1, deck: "d", cards: [null, { t: 4 }, { t: "A", s: 9, id: "<x>" }] })?.cards).toEqual(new Map([["A", { front: "A", step: 0 }]]));
    expect(readLink({ v: 1, deck: "d", cards: Array.from({ length: 2000 }, (_x, i) => ({ t: `T${i}` })) })?.cards.size).toBe(800);
  });
  it("has a key for each workspace and PDF", () => { expect(learnKey("w:1", "a/b.pdf")).toBe("mini.reader.learn.v1:w%3A1:a%2Fb.pdf"); });
});

describe("where the lines go on a page", () => {
  const index = indexTerms([term("Service Fees"), term("SLA"), term("Party")]), all = () => true;
  const items = (...strs: string[]) => ({ strs, eol: strs.map((_s, i) => i % 2 === 1) });
  it("is the first use of each word, over spans and a line's end", () => {
    expect(wordsOn(items("Pay the ", "Service", "Fees and SLA. ", "Service Fees"), index, 2, all)).toEqual([
      { key: "Service Fees", ranges: [{ item: 1, start: 0, end: 7 }, { item: 2, start: 0, end: 4 }] },
      { key: "SLA", ranges: [{ item: 2, start: 9, end: 12 }] },
    ]);
  });
  it("is not where the page defines it, and only for the words that are asked for", () => {
    expect(wordsOn(items("“SLA” means it. The SLA", " binds a Party"), index, 1, (k) => k === "SLA")).toEqual([{ key: "SLA", ranges: [{ item: 0, start: 20, end: 23 }] }]);
  });
  it("holds on an empty page", () => { expect(wordsOn({ strs: [], eol: [] }, index, 1, all)).toEqual([]); });
});
