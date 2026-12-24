// The rules of a shared deck, on people's own decks and a room that is only a map.
import { describe, expect, it } from "vitest";
import { addCard, allCards, type Book, cleanCards, cleanDeck, newDeck, type Pair, removeCard, replaceCard, returnCard, Refusal, cardIn } from "../src/decks";
import { NEW_PLAN } from "../src/schedule";
import { bringTogether, cleanTeam, cleanWho, deckProblem, freeName, indexProblem, link, looked, NEWS_MAX, type Outgoing, PUSH_MAX, saying, TEAM_CARDS_MAX, touched } from "../src/team";

const T = "tag000";
let tags = 0;
const newId = () => `new${String(++tags).padStart(6, "0")}`;
class Room {
  name = "Spanish"; cards = new Map<string, Pair>();
  /** Two people never write at the same moment here; the last one stands, as in the real room. */
  take(o: Outgoing) { for (const c of o.set) this.cards.set(c.id, { front: c.front, back: c.back }); for (const id of o.del) this.cards.delete(id); if (o.name) this.name = o.name; }
}
class Person {
  book: Book; taken: string[] = [];
  constructor(name: string, words: string[] = [], public write = true) {
    this.book = { deck: newDeck(`d${name}`, "Spanish", 0), chunks: new Map(), touched: new Set() };
    for (const w of words) this.add(w);
    link(this.book, { place: "w1", id: T, where: "Studio", name: "Spanish" }, false);
  }
  add(w: string, back = `${w} back`) { return addCard(this.book, { front: w, back }); }
  card(front: string) { const c = allCards(this.book).find((x) => x.front === front); if (!c) throw new Error(`no ${front} in ${this.words()}`); return c; }
  words() { return allCards(this.book).map((c) => c.front).sort(); }
  edit(front: string, to: string) { replaceCard(this.book, { ...this.card(front), front: to }); }
  know(front: string, reps: number) { replaceCard(this.book, { ...this.card(front), plan: { ...NEW_PLAN, k: "review", reps, ivl: 9, due: 9 } }); }
  once(room: Room) { return bringTogether(this.book, { cards: [...room.cards].map(([id, c]) => ({ id, ...c })), all: { ids: [...room.cards.keys()], name: room.name }, write: this.write, taken: this.taken, newId }); }
  /** Until there is nothing left to send. */
  sync(room: Room) { let n = 0; for (;;) { const o = this.once(room); if (!o.set.length && !o.del.length && !o.name) return n; room.take(o); if (++n > 30) throw new Error("it never ends"); } }
}
const two = (words = ["uno", "dos"]) => { const room = new Room(), asha = new Person("a", words), ben = new Person("b"); asha.sync(room); ben.sync(room); return { room, asha, ben }; };

describe("a shared deck", () => {
  it("gives everyone the cards, and nobody else's reviews or pauses", () => {
    const room = new Room(), asha = new Person("a", ["uno", "dos"]), ben = new Person("b");
    asha.know("uno", 7); replaceCard(asha.book, { ...asha.card("dos"), paused: true });
    asha.sync(room); ben.sync(room);
    expect(ben.words()).toEqual(["dos", "uno"]);
    expect(ben.card("uno").plan).toEqual(NEW_PLAN); expect(ben.card("dos").paused).toBeUndefined();
    expect(JSON.stringify([...room.cards.values()])).not.toMatch(/plan|paused|reps/);
    expect(asha.card("uno").plan.reps).toBe(7);
    expect(asha.sync(room) + ben.sync(room)).toBe(0);
  });
  it("carries what one adds, changes and deletes to the other, who keeps how well they knew it", () => {
    const { room, asha, ben } = two();
    ben.know("uno", 4);
    asha.add("tres"); asha.edit("uno", "uno, una"); removeCard(asha.book, asha.card("dos").id);
    asha.sync(room); ben.sync(room);
    expect(ben.words()).toEqual(["tres", "uno, una"]); expect(ben.card("uno, una").plan.reps).toBe(4);
  });
  it("takes what the workspace has when both changed a card, and sends what only the person changed", () => {
    const { room, asha, ben } = two();
    asha.edit("uno", "uno A"); ben.edit("uno", "uno B"); ben.edit("dos", "dos B");
    asha.sync(room); ben.sync(room); asha.sync(room);
    expect(ben.words()).toEqual(["dos B", "uno A"]); expect(asha.words()).toEqual(ben.words());
  });
  it("says which words of the person's it did not take, and keeps a second change made while the first was on its way", () => {
    const room = new Room(), asha = new Person("asha", ["uno"]), ben = new Person("ben"); asha.sync(room); ben.sync(room);
    const id = ben.card("uno").shared?.id ?? "", part = (c: object) => bringTogether(ben.book, { cards: [{ id, front: "uno B", back: "uno back", mine: true, ...c }], write: true, taken: [], newId });
    ben.edit("uno", "uno B"); ben.edit("uno B", "uno C");
    expect(part({ sent: true }).lost).toBeUndefined(); expect(ben.words()).toEqual(["uno C"]);
    expect(part({ front: "uno A", mine: false }).lost).toEqual([{ id, front: "uno C", back: "uno back" }]); expect(ben.words()).toEqual(["uno A"]);
    expect(part({ front: "uno D", mine: false }).lost).toBeUndefined();
  });
  it("keeps a card that one deleted and the other changed meanwhile, for both", () => {
    const { room, asha, ben } = two();
    removeCard(asha.book, asha.card("uno").id); ben.edit("uno", "uno B");
    asha.sync(room); ben.sync(room); asha.sync(room);
    expect(asha.words()).toEqual(["dos", "uno B"]); expect(ben.words()).toEqual(asha.words()); expect(room.cards.size).toBe(2);
  });
  it("brings a deleted card back with Undo, before and after the others heard of it", () => {
    const { room, asha, ben } = two();
    asha.know("uno", 5); ben.know("uno", 3);
    const gone = removeCard(asha.book, asha.card("uno").id);
    returnCard(asha.book, gone);
    expect(asha.sync(room)).toBe(0);
    const again = removeCard(asha.book, asha.card("uno").id);
    asha.sync(room); ben.sync(room);
    expect(ben.words()).toEqual(["dos"]);
    returnCard(asha.book, again); asha.sync(room); ben.sync(room);
    expect(ben.words()).toEqual(["dos", "uno"]); expect(room.cards.size).toBe(2);
    // Each as well as they knew it before.
    expect(asha.card("uno").plan.reps).toBe(5); expect(ben.card("uno").plan.reps).toBe(3);
  });
  it("does not make two of a card that both wrote", () => {
    const { room, asha, ben } = two();
    asha.add("tres"); ben.add("tres"); ben.know("tres", 2);
    asha.sync(room); ben.sync(room); asha.sync(room);
    expect(ben.words()).toEqual(["dos", "tres", "uno"]); expect(room.cards.size).toBe(3); expect(ben.card("tres").plan.reps).toBe(2);
  });
  it("comes in parts, and removes nothing before the last one", () => {
    const { room, asha, ben } = two();
    asha.add("tres"); asha.sync(room);
    const [[id, c]] = [...room.cards].slice(-1) as [[string, Pair]];
    expect(bringTogether(ben.book, { cards: [{ id, ...c }], write: true, taken: [], newId })).toEqual({ set: [], del: [], here: 0 });
    expect(ben.words()).toEqual(["dos", "tres", "uno"]);
  });
  it("sends a long deck some cards at a time, and stops when there is no room", () => {
    const room = new Room(), asha = new Person("a", Array.from({ length: TEAM_CARDS_MAX }, (_, i) => `w${i}`));
    expect(asha.once(room).set).toHaveLength(PUSH_MAX);
    asha.sync(room);
    expect(room.cards.size).toBe(TEAM_CARDS_MAX);
    asha.add("one too many"); asha.edit("w0", "changed");
    asha.sync(room);
    expect(asha.once(room).here).toBe(1); expect(room.cards.size).toBe(TEAM_CARDS_MAX);
    expect([...room.cards.values()].some((c) => c.front === "changed")).toBe(true);
    // Room is made by deleting one.
    removeCard(asha.book, asha.card("w1").id); asha.sync(room);
    expect(asha.once(room).here).toBe(0);
  });
  it("sends nothing for someone who may only look, and still brings what is new", () => {
    const { room, asha } = two(), vic = new Person("v", [], false);
    vic.sync(room); vic.add("mine"); vic.edit("uno", "uno V"); removeCard(vic.book, vic.card("dos").id);
    asha.add("tres"); asha.sync(room);
    expect(vic.sync(room)).toBe(0); expect(vic.once(room).here).toBe(2);
    expect(vic.words()).toEqual(["mine", "tres", "uno V"]); expect(room.cards.size).toBe(3);
  });
  it("counts what is for everyone, not the person's own reviews and pauses, and not what came in", () => {
    const { room, asha, ben } = two(), was = asha.book.deck.team?.edits;
    asha.know("uno", 1); replaceCard(asha.book, { ...asha.card("dos"), paused: true });
    ben.add("tres"); ben.sync(room); asha.sync(room);
    expect(asha.book.deck.team?.edits).toBe(was);
    asha.edit("uno", "uno A");
    expect(asha.book.deck.team?.edits).toBe((was ?? 0) + 1);
  });
});

describe("its name", () => {
  const rename = (p: Person, name: string) => { p.book.deck.name = name; touched(p.book.deck); };
  it("goes both ways", () => {
    const { room, asha, ben } = two();
    rename(asha, "Spanish A1"); asha.sync(room); ben.sync(room);
    expect(ben.book.deck.name).toBe("Spanish A1");
    rename(ben, "Spanish A2"); ben.sync(room); asha.sync(room);
    expect(asha.book.deck.name).toBe("Spanish A2");
  });
  it("is told apart from a deck of the person's own, and that does not rename it for others", () => {
    const { room, asha, ben } = two();
    ben.taken = ["Italian"]; rename(asha, "italian"); asha.sync(room); ben.sync(room);
    expect(ben.book.deck.name).toBe("italian (Studio)"); expect(room.name).toBe("italian"); expect(ben.sync(room)).toBe(0);
    expect(freeName("a", "Studio", ["A", "a (studio)"])).toBe("a (2)");
    expect(freeName("x".repeat(60), "Studio", ["x".repeat(60)])).toHaveLength(60);
  });
});

describe("leaving and coming back", () => {
  it("keeps the cards, and the same ones are the same when the deck is joined again", () => {
    const { room, asha, ben } = two();
    ben.know("uno", 6); delete ben.book.deck.team;
    expect(() => ben.once(room)).toThrow(Refusal);
    ben.edit("dos", "dos B"); asha.add("tres"); asha.sync(room);
    link(ben.book, { place: "w1", id: T, where: "Studio", name: "Spanish" }, true);
    ben.sync(room); asha.sync(room);
    expect(asha.words()).toEqual(["dos B", "tres", "uno"]); expect(ben.words()).toEqual(asha.words()); expect(ben.card("uno").plan.reps).toBe(6);
  });
  it("shared anew, the cards forget which ones they were", () => {
    const { asha } = two();
    delete asha.book.deck.team;
    link(asha.book, { place: "w1", id: "other0", where: "Studio", name: "Spanish" }, false);
    expect(allCards(asha.book).every((c) => !c.shared)).toBe(true);
    const room = new Room(); asha.sync(room); expect(room.cards.size).toBe(2);
  });
  it("a card added from elsewhere never brings a mark with it", () => {
    const { asha } = two(), c = addCard(asha.book, { front: "x", back: "y", shared: { id: "abcdef", as: "1" } } as Pair);
    expect(cardIn(asha.book, c.id).shared).toBeUndefined();
  });
});

describe("what others did since the person last looked", () => {
  const news = (p: Person) => { const { added = [], changed = [] } = p.book.deck.team?.news ?? {}, say = (id: string) => allCards(p.book).find((c) => c.shared?.id === id)?.front; return { added: added.map(say).sort(), changed: changed.map(say).sort() }; };
  it("is nothing for the cards that were there from the start, nor for one's own", () => {
    const { room, asha, ben } = two();
    expect(news(ben)).toEqual({ added: [], changed: [] });
    ben.add("mine"); ben.edit("uno", "uno B"); ben.sync(room); ben.sync(room);
    expect(news(ben)).toEqual({ added: [], changed: [] });
    asha.sync(room); expect(news(asha)).toEqual({ added: ["mine"], changed: ["uno B"] });
  });
  it("stays until they look, and what comes in meanwhile stays after that", () => {
    const { room, asha, ben } = two();
    asha.add("tres"); asha.sync(room); ben.sync(room); const seen = new Set(ben.book.deck.team?.news?.added);
    asha.edit("tres", "tres, 3"); asha.edit("dos", "dos, 2"); asha.sync(room); ben.sync(room);
    expect(news(ben)).toEqual({ added: ["tres, 3"], changed: ["dos, 2"] });
    if (ben.book.deck.team) looked(ben.book.deck.team, seen);
    expect(news(ben)).toEqual({ added: [], changed: ["dos, 2"] });
    expect(cleanDeck(JSON.parse(JSON.stringify(ben.book.deck)))?.team).toEqual(ben.book.deck.team);
  });
  it("is not a card that was deleted since, or put back, or written on the person's other computer", () => {
    const { room, asha, ben } = two();
    asha.add("tres"); asha.sync(room); ben.sync(room); removeCard(asha.book, asha.card("tres").id); const gone = removeCard(asha.book, asha.card("dos").id); asha.sync(room); ben.sync(room);
    expect(news(ben)).toEqual({ added: [], changed: [] });
    returnCard(asha.book, gone); asha.sync(room); ben.sync(room); expect(ben.words()).toEqual(["dos", "uno"]); expect(news(ben).added).toEqual([]);
    room.cards.set("elsewhere1", { front: "x", back: "y" });
    bringTogether(ben.book, { cards: [{ id: "elsewhere1", front: "x", back: "y", mine: true }], all: { ids: [...room.cards.keys()], name: room.name }, write: true, taken: [], newId });
    expect(ben.words()).toContain("x"); expect(news(ben)).toEqual({ added: [], changed: [] });
  });
  it("is kept short, and read with care", () => {
    const { room, asha, ben } = two();
    for (let i = 0; i < NEWS_MAX + 5; i++) asha.add(`w${i}`);
    asha.sync(room); ben.sync(room); expect(ben.book.deck.team?.news?.added).toHaveLength(NEWS_MAX);
    expect(cleanTeam({ ...ben.book.deck.team, news: { added: ["../x", 3, "goodone1"], changed: "all" } })?.news).toEqual({ added: ["goodone1"], changed: [] });
  });
});

describe("what is read is checked", () => {
  it("in the rooms", () => {
    const head = { name: "Spanish", from: "u1", who: "Asha" };
    expect(deckProblem("deck", head)).toBeNull(); expect(indexProblem(`d:${T}`, { ...head, cards: 3 })).toBeNull();
    expect(deckProblem(`c:${T}`, { front: "a", back: "b", who: "Asha" })).toBeNull();
    for (const bad of [null, "x", { front: "a", who: "A" }, { front: " a", back: "b", who: "A" }, { front: "", back: "b", who: "A" }, { front: "a".repeat(1001), back: "b", who: "A" }, { front: "a", back: "b" }]) expect(deckProblem(`c:${T}`, bad)).not.toBeNull();
    for (const bad of [{ ...head, name: "" }, { ...head, name: "a".repeat(61) }, { ...head, who: 3 }, null]) expect(deckProblem("deck", bad)).not.toBeNull();
    for (const bad of [{ ...head }, { ...head, cards: -1 }, { ...head, cards: 1.5 }]) expect(indexProblem(`d:${T}`, bad)).not.toBeNull();
    expect(deckProblem("c:../x", { front: "a", back: "b", who: "A" })).not.toBeNull(); expect(indexProblem("x", { ...head, cards: 1 })).not.toBeNull();
    expect(cleanWho("  ")).toBe("Someone"); expect(cleanWho("a".repeat(200)).length).toBeLessThanOrEqual(80);
  });
  it("in the list, a time for a live round", () => {
    const plan = { name: "Spanish", from: "u1", who: "Asha", at: Date.UTC(2026, 11, 25) };
    expect(indexProblem(`t:${T}`, plan)).toBeNull();
    for (const bad of [{ ...plan, at: Number.NaN }, { ...plan, at: 9e15 }, { ...plan, at: "soon" }, { ...plan, who: "" }, null]) expect(indexProblem(`t:${T}`, bad)).not.toBeNull();
    expect(indexProblem("t:../x", plan)).not.toBeNull();
  });
  it("in the list, a round that people take in their own time", () => {
    const own = { name: "Spanish", from: "asha", who: "Asha", tag: "tag000001", day: 20_800, cards: 10 };
    expect(indexProblem(`o:${T}`, own)).toBeNull(); expect(indexProblem("o:../x", own)).not.toBeNull();
    for (const bad of [{ ...own, tag: "" }, { ...own, day: 1.5 }, { ...own, cards: 0 }, { ...own, who: "" }, null]) expect(indexProblem(`o:${T}`, bad)).not.toBeNull();
  });
  it("in the list, a day to know a deck by", () => {
    const by = { name: "Spanish", from: "u1", who: "Asha", day: 20_820 };
    expect(indexProblem(`b:${T}`, by)).toBeNull();
    for (const bad of [{ ...by, day: 1.5 }, { ...by, day: -1 }, { ...by, day: 1e9 }, { ...by, day: "Friday" }, { ...by, name: "" }, null]) expect(indexProblem(`b:${T}`, bad)).not.toBeNull();
  });
  it("in storage, where a deck without a link stays as it was", () => {
    const { asha } = two(), back = cleanDeck(JSON.parse(JSON.stringify(asha.book.deck)));
    expect(back?.team).toEqual(asha.book.deck.team);
    expect(cleanDeck({ ...asha.book.deck, team: { id: "../" } })).not.toHaveProperty("team"); expect(cleanTeam({ place: "p", id: T })).toBeUndefined();
    const [c] = cleanCards({ cards: allCards(asha.book) }); expect(c?.shared?.as).toBe(saying(c as Pair));
    expect(cleanCards({ cards: [{ ...c, shared: { id: 3 } }] })[0]).not.toHaveProperty("shared");
  });
  it("two cards that differ in a letter, or in which side it is on, say different things", () => {
    const all = [["a", "b"], ["b", "a"], ["ab", ""], ["a", "B"], ["a\n", "b"]].map(([front, back]) => saying({ front, back } as Pair));
    expect(new Set(all).size).toBe(all.length);
  });
});
