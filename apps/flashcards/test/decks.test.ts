import { describe, expect, it } from "vitest";
import {
  byName,
  addCard, allCards, at, begin, type Book, type Card, cardIn, chunkOf, chunksFor, CHUNK_CARDS, cleanCards, cleanDeck, type Deck, DECK_CARDS_MAX, findCards, learnMore, newDeck,
  loadAhead, newLeft, nextText, nextUp, pairKey, perDay, pickDeck, planAdd, readyCards, readyIn, removeCard, replaceCard, returnCard, tidy,
} from "../src/decks";
import { answered, ANSWERS, isReady, learnReady, NEW_PLAN } from "../src/schedule";

const T = new Date(2026, 11, 24, 10).getTime(), now = at(T), LIMIT = 10;
const book = (deck: Deck = newDeck("d_1", "Spanish", T)): Book => ({ deck, chunks: new Map(), touched: new Set() });
const filled = (n: number) => { const b = book(); for (let i = 1; i <= n; i++) addCard(b, { front: `f${i}`, back: `b${i}` }); return b; };
/** The tally as it must be, counted from the cards. */
function counted(b: Book) {
  const cards = allCards(b), live = cards.filter((c) => !c.paused);
  const days: Record<string, number> = {};
  for (const c of live) if (c.plan.k === "review") days[c.plan.due] = (days[c.plan.due] ?? 0) + 1;
  return { total: cards.length, paused: cards.length - live.length, fresh: live.filter((c) => c.plan.k === "new").length, learn: live.filter((c) => c.plan.k === "learn").map((c) => c.plan.due).sort((x, y) => x - y), days, chunks: [...b.chunks].filter(([, c]) => c.length).map(([n, c]) => [n, c.length]).sort() };
}
const tally = ({ total, paused, fresh, learn, days, chunks }: Deck) => ({ total, paused, fresh, learn, days, chunks: [...chunks].sort() });

describe("the tally of a deck", () => {
  it("always agrees with its cards, whatever is done to them", () => {
    const b = filled(130);
    const gone: Card[] = [];
    let seed = 5;
    const pick = (n: number) => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((seed / 2_147_483_648) * n); };
    for (let i = 0; i < 1500; i++) {
      const cards = allCards(b), card = cards[pick(cards.length)];
      const what = pick(10);
      if (!card || what === 0) addCard(b, { front: `n${i}`, back: "x" });
      else if (what === 1) gone.push(removeCard(b, card.id));
      else if (what === 2) { const back = gone.pop(); if (back) returnCard(b, back); }
      else if (what === 3) { const { paused, ...rest } = card; replaceCard(b, paused ? rest : { ...rest, paused: true }); }
      else replaceCard(b, { ...card, plan: answered(card.plan, ANSWERS[pick(4)] ?? "good", card.id, { ms: T + i * 60_000, day: now.day + (i >> 6) }) });
    }
    expect(tally(b.deck)).toEqual(counted(b));
    for (const [, size] of b.deck.chunks) expect(size).toBeLessThanOrEqual(CHUNK_CARDS);
    expect(new Set(allCards(b).map((c) => c.id)).size).toBe(b.deck.total);
  });
  it("says how many cards are ready, the same as going through them", () => {
    const b = filled(30);
    allCards(b).slice(0, 12).forEach((c, i) => { replaceCard(b, { ...c, plan: { ...NEW_PLAN, k: "review", ivl: 3, due: now.day - 3 + i, reps: 1 } }); });
    expect(readyIn(b.deck, now, LIMIT)).toBe(4 + 10);
    expect(readyCards(b, now, LIMIT)).toHaveLength(14);
    expect(readyCards(b, now, LIMIT).filter((c) => c.plan.k === "new").map((c) => c.front)[0]).toBe("f13");
  });
});

describe("chunks", () => {
  it("fill up before a new one is begun, and a deck of 3,000 cards takes 60", () => {
    const b = filled(3000);
    expect(b.deck.chunks).toHaveLength(60);
    removeCard(b, "3-101");
    expect(chunksFor(b.deck, 1)).toEqual([3]);
    expect(chunksFor(b.deck, 60)).toEqual([3, 61, 62]);
    expect(chunkOf(addCard(b, { front: "x", back: "y" }).id)).toBe(3);
  });
  it("the largest chunk there can be is far under 1 MB", () => {
    const long = "\u6c34".repeat(1000);
    const b = book();
    for (let i = 0; i < CHUNK_CARDS; i++) addCard(b, { front: long, back: long, paused: true });
    expect(new TextEncoder().encode(JSON.stringify(b.chunks.get(1))).length).toBeLessThan(400_000);
  });
  it("a full deck says so", () => {
    const b = book({ ...newDeck("d", "Full", T), total: DECK_CARDS_MAX });
    expect(() => addCard(b, { front: "a", back: "b" })).toThrow("A deck holds up to 5,000 cards. Start another deck for the rest.");
  });
  it("a deleted card comes back under its own id, or a new one when its place was filled", () => {
    const b = filled(50);
    const card = removeCard(b, "1-7");
    expect(returnCard(b, card).id).toBe("1-7");
    removeCard(b, "1-7");
    addCard(b, { front: "new", back: "one" });
    expect(returnCard(b, card)).toMatchObject({ id: "2-52", front: "f7" });
    expect(() => cardIn(b, "1-7")).toThrow("no longer in this deck");
  });
});

describe("new cards", () => {
  it("come at most so many a day, and start again the next day", () => {
    const { deck } = filled(25);
    expect(newLeft(deck, now, LIMIT)).toBe(10);
    for (let i = 0; i < 7; i++) begin(deck, now, 1);
    expect(newLeft(deck, now, LIMIT)).toBe(3);
    begin(deck, now, -1);
    expect(newLeft(deck, now, LIMIT)).toBe(4);
    expect(newLeft(deck, { ...now, day: now.day + 1 }, LIMIT)).toBe(10);
  });
  it.each([[10, 10], [0, 0], [10, 25], [40, 5]])("with a limit of %i and %i begun, Learn more gives at least 10", (limit, done) => {
    const { deck } = filled(100);
    for (let i = 0; i < done; i++) begin(deck, now, 1);
    learnMore(deck, now, limit);
    expect(newLeft(deck, now, limit)).toBe(Math.max(10, limit - done));
  });
  it("the number comes from the setting, and anything odd is the usual 10", () => {
    expect([{ newPerDay: 3 }, { newPerDay: 0 }, { newPerDay: -2 }, { newPerDay: "5" }, {}, undefined, { newPerDay: 1e9 }].map(perDay)).toEqual([3, 0, 10, 10, 10, 10, 200]);
  });
});

describe("what comes next", () => {
  const withDays = (days: Record<number, number>, more: Partial<Deck> = {}) => ({ ...newDeck("d", "D", T), days: Object.fromEntries(Object.entries(days).map(([d, n]) => [now.day + Number(d), n])), ...more });
  it("is said in words, the nearest first", () => {
    expect(nextText(nextUp([withDays({ 0: 5, 1: 3, 4: 9 })], now, LIMIT))).toBe("3 cards tomorrow");
    expect(nextText(nextUp([withDays({ 3: 1 }), withDays({ 3: 2 })], now, LIMIT))).toBe("3 cards on Sunday");
    expect(nextText(nextUp([withDays({ 40: 1 })], now, LIMIT))).toBe("1 card in 40 days");
    expect(nextText(nextUp([withDays({ 1: 3 }, { learn: [T + 8 * 60_000, T + 9 * 60_000] })], now, LIMIT))).toBe("2 cards in 8 min");
    expect(nextUp([withDays({})], now, LIMIT)).toBeNull();
  });
  it("counts the new cards that wait for tomorrow", () => {
    expect(nextText(nextUp([withDays({ 1: 2 }, { fresh: 25 })], now, LIMIT))).toBe("12 cards tomorrow");
    expect(nextText(nextUp([withDays({}, { fresh: 13 })], now, LIMIT))).toBe("3 cards tomorrow");
    expect(nextUp([withDays({}, { fresh: 13 })], now, 0)).toBeNull();
  });
});

describe("adding", () => {
  it("leaves out what the deck or the list already has, whatever the capitals and spaces, and makes both ways", () => {
    const have = new Set([pairKey({ front: "Cat", back: "gato" })]);
    const plan = planAdd(have, [{ front: "cat ", back: "Gato" }, { front: "dog", back: "perro" }, { front: "dog", back: "perro" }, { front: "dog", back: "can" }], false);
    expect(plan.add.map((p) => p.back)).toEqual(["perro", "can"]);
    expect(plan.skipped).toHaveLength(2);
    expect(planAdd(have, [{ front: "cat", back: "gato" }, { front: "dog", back: "perro" }], true).add).toEqual([{ front: "gato", back: "cat" }, { front: "dog", back: "perro" }, { front: "perro", back: "dog" }]);
    expect(planAdd(new Set(), [{ front: "taxi", back: "taxi" }], true).add).toHaveLength(1);
  });
  it("keeps line breaks and drops stray characters", () => { expect(tidy("  one \r\ntwo\u0000\t \n")).toBe("one\ntwo"); });
});

describe("finding", () => {
  const cards = [{ front: "Käse", back: "cheese" }, { front: "Brot", back: "a loaf of bread" }, { front: "水", back: "water" }];
  it("needs every word, on either side, without accents or capitals", () => {
    expect(findCards(cards, "kase").map((c) => c.back)).toEqual(["cheese"]);
    expect(findCards(cards, "BREAD brot")).toHaveLength(1);
    expect(findCards(cards, "bread cheese")).toHaveLength(0);
    expect(findCards(cards, "水")).toHaveLength(1);
    expect(findCards(cards, " ")).toHaveLength(3);
  });
  it("finds a deck by id or name, and says what there is otherwise", () => {
    const decks = [{ id: "d_1", name: "Spanish" }, { id: "d_2", name: "Names" }, { id: "d_3", name: "names" }];
    expect(pickDeck(decks, "d_2").name).toBe("Names");
    expect(pickDeck(decks, " spanish").id).toBe("d_1");
    expect(() => pickDeck(decks, "NAMES")).toThrow("2 decks are called “NAMES”. Use the id of one of them: d_2, d_3.");
    expect(() => pickDeck(decks, "French")).toThrow("There is no deck called “French”. Your decks: Spanish, Names, names.");
    expect(() => pickDeck([], "French")).toThrow("There are no decks yet.");
  });
});

describe("reading what is stored", () => {
  it("skips what is no deck and mends the rest", () => {
    for (const v of [null, 3, "x", [], {}, { id: "a" }, { id: "", name: "x" }]) expect(cleanDeck(v)).toBeNull();
    const deck = cleanDeck({ id: "a", name: "A", chunks: [[1, 5], "x", [2, 0]], learn: ["no", 5], days: { x: 3, 20000: 2, 20001: -1 }, begun: 4, total: "many" });
    expect(deck).toMatchObject({ chunks: [[1, 5]], learn: [5], days: { 20000: 2 }, begun: { day: 0, count: 0, extra: 0 }, total: 0, seq: 1 });
  });
  it("skips broken cards", () => {
    expect(cleanCards(null)).toEqual([]);
    expect(cleanCards({ cards: [null, { id: "1-1", front: "a", back: "b", plan: "?" }, { id: "1-2", front: "a" }] })).toEqual([{ id: "1-1", front: "a", back: "b", plan: NEW_PLAN }]);
  });
  it("an odd learning time never hides a card", () => { expect(learnReady(T + 99_999_999, T) && isReady({ ...NEW_PLAN, k: "learn", due: T - 1 }, now)).toBe(true); });
});

describe("the order of decks", () => {
  it("counts numbers as numbers, and is the alphabet otherwise", () => {
    const sorted = (names: string[]) => names.map((name) => ({ name })).sort(byName).map((d) => d.name);
    expect(sorted(["Week 10", "week 2", "Week 1", "Week 02", "Week"])).toEqual(["Week", "Week 1", "week 2", "Week 02", "Week 10"]);
    expect(sorted(["Zoology", "3 a day", "Art", "12 verbs", "artist"])).toEqual(["3 a day", "12 verbs", "Art", "artist", "Zoology"]);
    expect(sorted([`Part ${"9".repeat(400)}`, `Part ${"9".repeat(401)}`, "Part 1"]).map((n) => n.length)).toEqual([6, 405, 406]);
  });
});

describe("the cards of the days to come", () => {
  it("a deck to be known by a day is spread evenly, as it will be shown, and tomorrow is what “Next” says", () => {
    const { deck } = filled(100);
    deck.by = now.day + 9;
    const load = loadAhead([deck], now, LIMIT, 12);
    // Ten new ones a day for ten days, and from the second day on those of the day before once more.
    expect(load.map((d) => d.cards)).toEqual([10, 20, 20, 20, 20, 20, 20, 20, 20, 20, 10, 0]);
    expect(loadAhead([filled(5).deck], now, LIMIT, 3).map((d) => d.cards)).toEqual([5, 5, 0]);
  });
});
