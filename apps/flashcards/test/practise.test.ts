// @vitest-environment happy-dom
// Practice, without a screen: which cards lie on a Match board and what a press on it comes to, which questions a test has and what
// the answers come to.
import { describe, expect, it } from "vitest";
import { clockWords, deal, finished, noMatch, pairsFor, pairsLeft, type Play, press, start, timeWords } from "../src/match";
import { readMarks } from "../src/practiceMarks";
import { answeredIn, cardsFor, countsFor, kindsIn, mark, readHalfway, testOf } from "../src/quiz";

const cards = (rows: [string, string][]) => rows.map(([front, back], i) => ({ id: `0-${i}`, front, back }));
const many = (n: number) => cards(Array.from({ length: n }, (_, i) => [`word ${i} ${"abcdefgh"[i % 8]}`, `meaning ${"stuvwxyz"[i % 8]} ${i * 7}`]));
const dice = (seed = 1) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const DER = cards([["Hund", "der"], ["Katze", "die"], ["Haus", "das"], ["Baum", "der"], ["Blume", "die"], ["Auto", "das"], ["Tisch", "der"]]);

describe("a Match board", () => {
  it("has six pairs, fewer in a small deck, and none when nothing can be told apart", () => {
    expect(deal(many(30)).tiles).toHaveLength(12);
    expect(deal(cards([["uno", "one"], ["dos", "two"], ["tres", "three"]])).tiles).toHaveLength(6);
    expect(noMatch(cards([["uno", "one"]]))).toBe("Match needs two cards or more.");
    expect(pairsFor(cards([["a", "yes"], ["b", "yes"], ["c", "Yes "]]))).toEqual([]);
    expect(pairsFor(cards([["a", "x".repeat(400)], ["b", "y\n".repeat(9)]]))).toEqual([]);
    expect(noMatch(cards([["a", "x".repeat(400)], ["b", "y\n".repeat(9)]]))).toContain("do not fit on a tile");
  });
  it("never has two right backs for one front", () => {
    // "bank" is both, "car" and "car / automobile" are one answer, and a card stands there the other way round too.
    const deck = cards([["banco", "bank"], ["banco", "bench"], ["coche", "car"], ["auto", "car / automobile"], ["perro", "dog"], ["dog", "perro"], ["caffè", "cafe"], ["bar", "café"]]);
    for (let n = 1; n < 60; n++) {
      const on = deal(deck, new Set(), dice(n)).cards, fronts = on.map((c) => c.front), backs = on.map((c) => c.back);
      expect(on.length).toBeGreaterThanOrEqual(4);
      expect(new Set(fronts).size).toBe(fronts.length);
      expect(backs.includes("bank") && backs.includes("bench")).toBe(false);
      expect(backs.includes("car") && backs.includes("car / automobile")).toBe(false);
      expect(backs.includes("cafe") && backs.includes("café")).toBe(false);
      expect(fronts.some((f) => backs.includes(f))).toBe(false);
    }
  });
  it("takes either of two backs that say the same, and can be finished whichever was pressed", () => {
    for (let n = 1; n < 60; n++) {
      const random = dice(n), board = deal(DER, new Set(), random);
      expect(board.cards).toHaveLength(6);
      let play: Play = start(board);
      while (!finished(play)) {
        const left = board.tiles.filter((t) => !play.gone.has(t.id)), front = left.find((t) => t.side === "front");
        const want = DER.find((c) => c.front === front?.text)?.back, fit = left.filter((t) => t.side === "back" && t.text === want), back = fit[Math.floor(random() * fit.length)];
        expect(back).toBeTruthy();
        play = press(press(play, back?.id ?? ""), front?.id ?? "");
      }
      expect(play.wrong).toBe(0);
    }
  });
  it("shows other cards on the next board, as far as there are any", () => {
    const deck = many(12), one = deal(deck), ids = new Set(one.cards.map((c) => c.id));
    expect(deal(deck, ids).cards.some((c) => ids.has(c.id))).toBe(false);
    expect(deal(deck, new Set(deck.map((c) => c.id))).cards).toHaveLength(6);
  });
  it("says a wrong pair, moves the pick to another tile of the same side, and leaves paired tiles alone", () => {
    const board = deal(cards([["uno", "one"], ["dos", "two"]])), id = (text: string) => board.tiles.find((t) => t.text === text)?.id ?? "";
    let p = press(start(board), id("uno"));
    p = press(p, id("dos")); expect([p.pick, p.wrong]).toEqual([id("dos"), 0]);
    p = press(p, id("dos")); expect(p.pick).toBeNull();
    p = press(press(p, id("one")), id("dos"));
    expect([p.wrong, p.off, p.last?.right]).toEqual([1, [id("one"), id("dos")], false]); expect([...p.mixed].sort()).toEqual(["0-0", "0-1"]);
    p = press(press(p, id("uno")), id("one"));
    expect([pairsLeft(p), p.off, finished(p)]).toEqual([1, null, false]);
    expect(press(p, id("uno"))).toBe(p);
    expect(finished(press(press(p, id("two")), id("dos")))).toBe(true);
  });
  it("says a time as a person would", () => {
    expect([timeWords(12_430), timeWords(1000), timeWords(9_960, true), timeWords(65_300), timeWords(59_960)]).toEqual(["12.4 seconds", "1.0 second", "10.0 s", "1:05.3", "1:00.0"]);
    expect([clockWords(0), clockWords(65_900)]).toEqual(["0:00", "1:05"]);
  });
  it("finds a board in a deck of thousands at once", () => {
    const t = performance.now();
    expect(deal(many(5000)).cards).toHaveLength(6);
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("a test", () => {
  const deck = cards([["el pan", "bread"], ["la sal", "salt"], ["la leche", "milk"], ["el queso", "cheese"], ["el huevo", "egg"], ["el arroz", "rice"]]);
  it("asks only what the deck has cards for", () => {
    expect(kindsIn(deck)).toEqual(["pick", "type", "tf"]);
    expect(kindsIn(deck.slice(0, 2))).toEqual(["type", "tf"]);
    expect(kindsIn(deck.slice(0, 1))).toEqual(["type"]);
    expect(kindsIn(cards([["a", "x".repeat(300)], ["b", "y".repeat(300)], ["c", "z".repeat(300)]]))).toEqual(["type"]);
    // Two cards that ask the same are both right: neither is a wrong answer for the other.
    expect(kindsIn(cards([["banco", "bank"], ["banco", "bench"]]))).toEqual(["type"]);
  });
  it("offers 10, 20, 50 and all, as far as there are cards", () => {
    expect([countsFor(4), countsFor(10), countsFor(12), countsFor(340)]).toEqual([[4], [10], [10, 12], [10, 20, 50, 200]]);
    const some = [...deck, { id: "0-9", front: "long", back: "x".repeat(300) }];
    expect([cardsFor(some, ["pick"]), cardsFor(some, ["type", "pick"]), cardsFor(some, [])]).toEqual([6, 7, 0]);
  });
  it("mixes the ways evenly, is the same for one seed, and has the right answer among the choices once", () => {
    const test = testOf(many(30), many(30), ["pick", "type", "tf"], 12, "s");
    expect(["pick", "type", "tf"].map((k) => test.filter((q) => q.kind === k).length)).toEqual([4, 4, 4]);
    expect(testOf(many(30), many(30), ["pick", "type", "tf"], 12, "s")).toEqual(test);
    for (const q of test) if (q.kind === "pick") expect(q.choices?.filter((c) => c === q.back)).toHaveLength(1);
    const said = Array.from({ length: 40 }, (_, i) => testOf(many(30), many(30), ["tf"], 1, `s${i}`)[0]).map((q) => q?.claim === q?.back);
    expect(said.filter(Boolean).length).toBeGreaterThan(8); expect(said.filter(Boolean).length).toBeLessThan(32);
  });
  it("types a long answer only when nothing else will do, and leaves out what cannot be asked", () => {
    const long = { id: "0-9", front: "Why?", back: "Because the light is bent by the water in the air, more for blue than for red." }, all = [...deck, long];
    expect(testOf([long], all, ["type", "tf"], 5, "s")[0]?.kind).toBe("tf");
    expect(testOf([long], all, ["type"], 5, "s")[0]?.kind).toBe("type");
    expect(testOf([{ ...long, back: "x".repeat(300) }], all, ["pick", "tf"], 5, "s")).toEqual([]);
  });
  it("never claims the answer of a card that asks the same", () => {
    const all = cards([["banco", "bank"], ["banco", "bench"], ["silla", "chair"], ["mesa", "table"]]);
    for (let i = 0; i < 40; i++) expect(testOf(all.slice(0, 1), all, ["tf"], 1, `s${i}`)[0]?.claim).not.toBe("bench");
  });
  it("counts a slip as right, half an answer and none as missed", () => {
    const q = { id: "0-3", front: "el queso", back: "cheese", kind: "type" as const };
    expect(mark(q, "chese", deck).ok).toBe(true);
    expect(mark(q, "milk", deck)).toMatchObject({ ok: false, judged: { mixed: "la leche" } });
    expect(mark(q, "  ", deck)).toEqual({ ok: false, blank: true });
    const tf = { ...q, kind: "tf" as const, claim: "milk" };
    expect([mark(tf, "false", deck).ok, mark(tf, "true", deck).ok, mark({ ...tf, claim: "cheese" }, "true", deck).ok]).toEqual([true, false, true]);
    expect(mark({ ...q, kind: "pick", choices: ["milk", "cheese"] }, "cheese", deck).ok).toBe(true);
  });
  it("comes back from storage whole, or not at all", () => {
    const asked = testOf(deck, deck, ["pick", "type", "tf"], 3, "s"), kept = { asked, said: ["bread", "", "true"], at: 2 };
    expect(readHalfway(JSON.parse(JSON.stringify(kept)))).toEqual(kept); expect(answeredIn(kept.said)).toBe(2);
    for (const bad of [null, {}, { ...kept, said: ["x"] }, { ...kept, asked: [{ id: "1" }, ...asked.slice(1)] }, { ...kept, asked: [], said: [] }]) expect(readHalfway(bad)).toBeNull();
    expect(readHalfway({ ...kept, at: 99 })?.at).toBe(2);
  });
  it("is made of a deck of thousands without a wait", () => {
    const all = many(5000), t = performance.now();
    expect(testOf(all.slice(2000), all, ["pick", "tf"], 200, "s")).toHaveLength(200);
    expect(performance.now() - t).toBeLessThan(2500);
  });
});

it("leaves out what is malformed in the marks", () => {
  expect(readMarks({ decks: { a: { best: { 6: 1200, 4: "x", 3: -1 }, test: { had: 3, of: 4 } }, b: 4 }, kinds: ["type", "x"], count: 20 })).toEqual({ decks: { a: { best: { 6: 1200 }, test: { had: 3, of: 4 } } }, kinds: ["type"], count: 20 });
  expect([readMarks(null), readMarks("x")]).toEqual([{ decks: {} }, { decks: {} }]);
});
