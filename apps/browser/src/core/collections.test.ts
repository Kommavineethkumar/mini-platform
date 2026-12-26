// Collections, the pure rules: what a stored one may hold, what a change does, how the cards are ordered and written down.
import { describe, expect, it } from "vitest";
import {
  addCard, CARDS_MAX, cardMatches, cardPages, cleanName, cleanNote, cleanPrice, cleanWords, collectionText, coverPictures, fitsStore, newCollection, NOTE_MAX, orderCards, orderCollections, pageCardOf, pickFor, pickOrder, picturesSize, placeCard, PICTURE_SIZE_MAX, priceWords, readCollection, readPictureData, removeCard, restoreCard, searchWords, setDeleted, setNote, stepCard, WORDS_MAX,
  type Collection, type CollectionCard,
} from "./collections";

const card = (n: number, extra: Partial<CollectionCard> = {}): CollectionCard => ({ id: `k_card${n}`, kind: "page", url: `https://shop.example/${n}`, title: `Card ${n}`, addedAt: 1000 + n, ...extra });
const board = (...cards: CollectionCard[]): Collection => ({ ...newCollection("c_kitchen", "Kitchen", 1000), cards });
const ids = (c: Collection) => c.cards.map((x) => x.id.slice(-1)).join("");

describe("reading a stored collection back", () => {
  it("takes back what it wrote", () => {
    const c: Collection = { ...board(card(1, { price: { amount: 249, currency: "EUR" }, note: "For the hall", pic: { id: "p_pict1", w: 560, h: 420, size: 900 } }), card(2, { kind: "words", words: "Solid oak" })), order: "site" };
    expect(readCollection(JSON.parse(JSON.stringify(c)), "c_kitchen")).toEqual(c);
  });

  it("is null for anything that is not one, so it is never written over", () => {
    for (const raw of [undefined, null, [], "x", {}, { ...board(), v: 2 }, { ...board(), id: "c_other1" }, { ...board(), cards: {} }]) expect(readCollection(raw, "c_kitchen")).toBeNull();
  });

  it("leaves out cards that cannot be one, and parts of a card that cannot be kept", () => {
    const bad = [null, card(1, { url: "javascript:alert(1)" }), card(2, { kind: "words" }), { ...card(3), kind: "video" }, card(4, { id: "__proto__" }), card(5), card(5)];
    const read = readCollection({ ...board(), cards: [...bad, { ...card(6), price: { amount: "9", currency: "EUR" }, pic: { id: "../x", w: 1, h: 1, size: 1 }, profile: "nonsense", html: "<b>" }] }, "c_kitchen");
    expect(read?.cards).toEqual([card(5), card(6)]);
  });

  it("holds a collection to its number of cards", () => {
    const cards = Array.from({ length: CARDS_MAX + 5 }, (_, n) => card(n, { id: `k_many${n}` }));
    expect(readCollection({ ...board(), cards }, "c_kitchen")?.cards).toHaveLength(CARDS_MAX);
    expect(addCard(board(...cards.slice(0, CARDS_MAX)), card(9999)).cards).toHaveLength(CARDS_MAX);
  });

  it("draws only a JPEG of this app's own size", () => {
    expect(readPictureData("data:image/jpeg;base64,/9j/4AAQ")).toBe("data:image/jpeg;base64,/9j/4AAQ");
    for (const raw of [null, "https://shop.example/a.jpg", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/jpeg;base64,/9j\" onerror=\"x", `data:image/jpeg;base64,${"A".repeat(PICTURE_SIZE_MAX)}`]) expect(readPictureData(raw)).toBeNull();
  });
});

describe("text off a page", () => {
  it("is plain: no control characters, no marks that turn it around, and bounded", () => {
    expect(cleanName("  Trip\u202e to\n Rome ")).toBe("Trip to Rome");
    expect(cleanNote(`a\r\n\r\n\r\n\r\nb\u0000`)).toBe("a\n\nb");
    expect(cleanNote("x".repeat(NOTE_MAX + 50))).toHaveLength(NOTE_MAX);
    expect(cleanWords(`${"x".repeat(WORDS_MAX - 1)}😀`)).toHaveLength(WORDS_MAX - 1);
  });

  it("keeps a price only with a sound amount and currency", () => {
    expect(cleanPrice({ amount: 249.999, currency: "EUR" })).toEqual({ amount: 250, currency: "EUR" });
    for (const p of [null, { amount: 0, currency: "EUR" }, { amount: Number.NaN, currency: "EUR" }, { amount: 5, currency: "eur" }, { amount: 5 }]) expect(cleanPrice(p)).toBeUndefined();
    expect(priceWords({ amount: 1299, currency: "USD" })).toContain("1,299");
    expect(priceWords(undefined)).toBe("");
  });
});

describe("changing one", () => {
  const abc = board(card(1), card(2), card(3));
  it("puts a new card first and takes one off and back to its place", () => {
    expect(ids(addCard(abc, card(4)))).toBe("4123");
    const less = removeCard(abc, "k_card2");
    expect(ids(less)).toBe("13");
    expect(ids(restoreCard(less, card(2), 1))).toBe("123");
    expect(restoreCard(abc, card(2), 1)).toBe(abc);
  });

  it("moves a card in the person's own order, by dropping it and one step at a time", () => {
    expect(ids(placeCard(abc, "k_card3", "k_card1"))).toBe("312");
    expect(ids(placeCard(abc, "k_card1", null))).toBe("231");
    expect(placeCard(abc, "k_card1", "k_card2")).toBe(abc);
    expect(placeCard(abc, "k_card1", "k_gone1")).toBe(abc);
    expect(ids(stepCard(abc, "k_card1", 1))).toBe("213");
    expect(ids(stepCard(abc, "k_card2", 1))).toBe("132");
    expect(ids(stepCard(abc, "k_card3", -1))).toBe("132");
    expect(stepCard(abc, "k_card1", -1)).toBe(abc);
    expect(stepCard(abc, "k_card3", 1)).toBe(abc);
  });

  it("writes, changes and clears a note", () => {
    const with1 = setNote(abc, "k_card1", " Ask about the depth ");
    expect(with1.cards[0]?.note).toBe("Ask about the depth");
    expect(setNote(with1, "k_card1", "Ask about the depth")).toBe(with1);
    expect(setNote(with1, "k_card1", "  ").cards[0]).not.toHaveProperty("note");
  });

  it("knows a page is there already, wherever in it the address points", () => {
    expect(pageCardOf(abc, "https://shop.example/2#reviews")?.id).toBe("k_card2");
    expect(pageCardOf(board(card(1, { kind: "picture" })), "https://shop.example/1")).toBeUndefined();
  });

  it("counts the pictures of deleted collections until they are gone, and measures what the host can take", () => {
    const pic = (id: string) => ({ id, w: 10, h: 10, size: 100 });
    const a = board(card(1, { pic: pic("p_aaaa") })), b = setDeleted({ ...board(card(2, { pic: pic("p_bbbb") })), id: "c_other1" }, 5);
    expect(picturesSize([a, b])).toBe(200);
    expect(setDeleted(b, null)).not.toHaveProperty("deletedAt");
    expect(fitsStore(board(...Array.from({ length: CARDS_MAX }, (_, n) => card(n))))).toBe(true);
    expect(fitsStore(board(...Array.from({ length: CARDS_MAX }, (_, n) => card(n, { kind: "words", words: "漢".repeat(WORDS_MAX) }))))).toBe(false);
  });
});

describe("showing them", () => {
  const cards = [card(1, { url: "https://www.oak.example/a", addedAt: 5 }), card(2, { url: "https://birch.example/b", addedAt: 9 }), card(3, { url: "https://oak.example/c", addedAt: 7, note: "Too tall" })];
  it("orders cards by the person, by time and by site", () => {
    const say = (o: "own" | "newest" | "site") => orderCards(cards, o).map((c) => c.id.slice(-1)).join("");
    expect([say("own"), say("newest"), say("site")]).toEqual(["123", "231", "231"]);
  });
  it("finds a card by its title, site, words or note", () => {
    const found = (q: string) => cards.filter((c) => cardMatches(c, searchWords(q))).map((c) => c.id.slice(-1)).join("");
    expect([found("TALL"), found("oak"), found("card birch"), found("elm")]).toEqual(["3", "13", "2", ""]);
  });
  it("covers a collection with its first pictures and opens each page once", () => {
    const pic = (n: number) => ({ id: `p_pic${n}`, w: 1, h: 1, size: 1 });
    expect(coverPictures(board(card(1), ...[2, 3, 4, 5].map((n) => card(n, { pic: pic(n) })))).map((p) => p.id)).toEqual(["p_pic2", "p_pic3", "p_pic4"]);
    expect(cardPages([card(1), card(1, { id: "k_again", kind: "words", words: "x", url: "https://shop.example/1#b" }), card(2)])).toEqual(["https://shop.example/1", "https://shop.example/2"]);
  });
  it("offers the one used last first, matches as it is typed, and a new one only for a new name", () => {
    const all = [{ ...board(card(9)), id: "c_kitchen" }, { ...newCollection("c_trip1", "Trip to Rome", 5), cards: [] }, { ...newCollection("c_gift1", "Gifts", 9), cards: [] }];
    expect(orderCollections(all).map((c) => c.name)).toEqual(["Kitchen", "Gifts", "Trip to Rome"]);
    expect(pickOrder(all, "c_trip1").map((c) => c.name)).toEqual(["Trip to Rome", "Kitchen", "Gifts"]);
    expect(pickFor(all, "rome")).toMatchObject({ rows: [{ id: "c_trip1" }], create: "rome" });
    expect(pickFor(all, " gifts ")).toMatchObject({ exact: { id: "c_gift1" } });
    expect(pickFor(all, "gifts")).not.toHaveProperty("create");
    expect(pickFor(all, "").rows).toHaveLength(3);
  });
});

describe("as text", () => {
  it("writes each card with its link, and escapes a page's words in the rich text", () => {
    const { text, html } = collectionText("Kitchen", [
      card(1, { title: "<img src=x onerror=alert(1)>", price: { amount: 20, currency: "EUR" }, note: "Blue & white", url: "https://shop.example/1?sessionid=abc&size=2" }),
      card(2, { kind: "words", words: "Solid oak" }),
    ]);
    expect(text.split("\n\n")[0]).toBe("Kitchen");
    expect(text).toContain("https://shop.example/1?size=2\nNote: Blue & white");
    expect(text).toContain("“Solid oak”\nCard 2\nhttps://shop.example/2#:~:text=Solid%20oak");
    expect(html).not.toContain("<img");
    expect(html).toContain("Blue &amp; white");
  });
});
