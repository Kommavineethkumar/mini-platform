import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { openCards, readCards } from "../src/cardFile";
import { cardsFromNote } from "../src/noteCards";
import { answerOf, asAsked, gapWords, readWritten, toggleGap } from "../src/gaps";
import { parseList } from "../src/paste";
import { pickFrom } from "../src/picks";
import { judge } from "../src/typed";
import worker, { type Actions } from "../src/worker";

const PARIS = "The capital of {{c1::France}} is {{c2::Paris::city}}";
const TWO = [{ front: "The capital of [...] is Paris", back: "The capital of France is Paris", gap: true }, { front: "The capital of France is [city]", back: "The capital of France is Paris", gap: true }];

describe("a sentence with gaps", () => {
  it("is one card for each number, with the whole sentence on the back and the rest under it", () => {
    expect(readWritten({ front: PARIS, back: "" })).toEqual({ cards: TWO, gaps: true, problem: null, side: "front" });
    expect(readWritten({ front: "{{c1::Lima}} and {{c1::Quito}}", back: "Two capitals" }).cards).toEqual([{ front: "[...] and [...]", back: "Lima and Quito\nTwo capitals", gap: true }]);
  });
  it("does not say twice what the back already said", () => {
    for (const back of ["France", "The capital of France is Paris"]) expect(readWritten({ front: PARIS, back }).cards).toEqual(TWO);
    expect(readWritten({ front: PARIS, back: "The capital of France is Paris\nsince 508" }).cards[0]?.back).toBe("The capital of France is Paris\nsince 508");
  });
  it("says what is wrong, and leaves an ordinary card as it is", () => {
    expect(readWritten({ front: "A {{c1:: }} b", back: "x" })).toMatchObject({ problem: "One gap is empty. Write the words to hide in it.", side: "front", cards: [] });
    expect(readWritten({ front: Array.from({ length: 21 }, (_, i) => `{{c${i + 1}::w${i}}}`).join(" "), back: "" }).problem).toContain("20 gaps");
    expect(readWritten({ front: `{{c1::a}} ${"b".repeat(1000)}`, back: "" })).toMatchObject({ problem: "Keep each side to 1,000 characters.", side: "front" });
    expect(readWritten({ front: " uno ", back: "one" })).toEqual({ cards: [{ front: "uno", back: "one" }], gaps: false, problem: null, side: "back" });
    expect(readWritten({ front: "uno", back: "" })).toMatchObject({ problem: "Write the back of the card.", side: "back" });
    expect(readWritten({ front: "Use {{c1}} here", back: "a template" }).gaps).toBe(false);
  });
});

describe("hiding a word while writing", () => {
  const press = (text: string, from: number, to = from) => { const e = toggleGap(text, from, to); return typeof e === "string" ? e : text.slice(0, e.from) + e.text + text.slice(e.to); };
  it("takes the chosen words, or the word at the cursor, with the next number", () => {
    expect(press("The capital of France is Paris", 14, 22)).toBe("The capital of {{c1::France}} is Paris");
    expect(press("The capital of {{c1::France}} is Paris", 38)).toBe("The capital of {{c1::France}} is {{c2::Paris}}");
    expect(press("Über Käse", 7)).toBe("Über {{c1::Käse}}");
    expect(press("a 👩‍🔬 b", 2, 7)).toBe("a {{c1::👩‍🔬}} b");
  });
  it("shows a hidden word again on the same press, and says when there is nothing to hide", () => {
    expect(press("The capital of {{c1::France}} is Paris", 22)).toBe("The capital of France is Paris");
    expect(press("{{c1::Lima::city}} is big", 0, 18)).toBe("Lima is big");
    expect(press("a  b", 2)).toBe("Select the word to hide first.");
    expect(press("x {{c1::France}} is Paris", 0, 24)).toContain("already");
  });
});

describe("answering a gap card", () => {
  const [france, city] = TWO as [(typeof TWO)[0], (typeof TWO)[0]];
  it("asks for the hidden words, and the whole sentence does too", () => {
    expect([answerOf(france), answerOf(city)]).toEqual(["France", "Paris"]);
    for (const said of ["France", "france", "The capital of France is Paris"]) expect(judge(said, france).verdict).toBe("right");
    expect(judge("Italy", france).verdict).toBe("wrong");
    expect(judge("Paris", france).verdict).not.toBe("right");
  });
  it("asks for a second word in a card that has a gap already, with the sentence whole on the back", () => {
    const back = "The capital of France is Paris\nSince 987";
    expect(readWritten({ front: "The capital of [...] is {{c1::Paris}}", back }).cards).toEqual([{ front: "The capital of [...] is [...]", back, gap: true }]);
    expect(readWritten({ front: "x[0] is the {{c1::first}} one", back: "It counts from 0" }).cards[0]?.back).toBe("x[0] is the first one\nIt counts from 0");
  });
  it("finds every place, also with a line under the sentence, and takes no other card for one", () => {
    expect(gapWords({ front: "[...] and [...]", back: "Lima and Quito\nTwo and more" })).toEqual([[0, 4], [9, 14]]);
    expect(answerOf({ front: "x[0] is the [...] one", back: "x[0] is the first one" })).toBe("first");
    for (const c of [{ front: "What is [x]?", back: "42" }, { front: "[hello]", back: "hallo" }, { front: "uno", back: "one" }, { front: "a [b] c", back: "a [b] c" }]) expect(answerOf(c)).toBe(c.back);
  });
  it("offers words to choose from, not sentences of which one repeats the front", () => {
    const rows = ["France Paris", "Italy Rome", "Spain Madrid", "Peru Lima"].map((x, i) => { const [a, b] = x.split(" "); return { id: `1-${i + 1}`, front: `The capital of [...] is ${b}`, back: `The capital of ${a} is ${b}` }; });
    const q = pickFrom(rows[0] as (typeof rows)[0], rows, "s");
    expect([...(q?.choices ?? [])].sort()).toEqual(["France", "Italy", "Peru", "Spain"]);
    expect(q?.choices[q.right]).toBe("France");
    expect(asAsked([{ front: "uno", back: "one" }])).toEqual([{ front: "uno", back: "one" }]);
  });
});

describe("a pasted list, a note and a file", () => {
  it("read a sentence with gaps as it stands, whatever marks are in it", () => {
    const list = parseList(`uno - one\nParis - {{c1::capital: of}} France - is {{c2::old}}\ndos - two\n{{c1::Lima}} is where?\nQuito is higher\tand cold\n{{c1::Bern}} it is\tSwiss`);
    expect(list.bad).toEqual([]);
    expect(list.rows.map(({ front, back }) => [front, back])).toEqual([
      ["uno", "one"], ["Paris - [...] France - is old", "Paris - capital: of France - is old"], ["Paris - capital: of France - is [...]", "Paris - capital: of France - is old"], ["dos", "two"],
      ["[...] is where?", "Lima is where?"], ["Quito is higher", "and cold"], ["[...] it is", "Bern it is\nSwiss"]]);
    expect(parseList("{{c1:: }} x").bad).toMatchObject([{ line: 1, why: "One gap is empty. Write the words to hide in it." }]);
  });
  it("find the cards in a page of prose", () => {
    const text = `Some prose here.\nAnd more of it, quite long.\nThe capital of {{c1::Peru}} is Lima.\nThe end`;
    expect(cardsFromNote(text, "", 200)).toEqual({ cards: [{ front: "The capital of [...] is Lima.", back: "The capital of Peru is Lima." }], count: 1, left: 3 });
  });
  it("come out of a table as well, and Mini's own file keeps its cards as they are", () => {
    const read = (name: string, text: string) => { const t = openCards(name, text); return "help" in t ? t.help : readCards(t).cards.map(({ front, back }) => [front, back]); };
    expect(read("a.csv", `front,back\n{{c1::Lima}} is in Peru,big\nuno,one\n`)).toEqual([["[...] is in Peru", "Lima is in Peru\nbig"], ["uno", "one"]]);
    expect(read("a.csv", `Deck,Front,Back,Paused,Stage,Due,Days between,Ease,Answers,Forgotten\nx,{{c1::Lima}} it is,b,,New,,0,2.5,0,0\n`)).toEqual([["{{c1::Lima}} it is", "b"]]);
  });
  it("take no longer over a line that opens gaps without end", () => {
    const start = Date.now();
    parseList("{{c1::".repeat(20_000));
    expect(Date.now() - start).toBeLessThan(1500);
  });
});

describe("the actions", () => {
  let host: TestHost, restore: () => void;
  beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10).getTime() }); restore = host.clock.install(); });
  afterEach(() => restore());
  const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => host.run<Actions[K]["output"]>(worker, action, input);
  const cards = async (deck: string) => (await run("flashcards.deck.get.v1", { deck })).cards.map(({ front, back }) => [front, back]);

  it("add one card for each gap, never turned over, and Undo takes them all out", async () => {
    const r = await run("flashcards.cards.add.v1", { deck: "Capitals", cards: [{ front: PARIS }, { front: "uno", back: "one" }], bothWays: true });
    expect(r.added).toBe(4);
    expect(await cards("Capitals")).toEqual([...TWO.map((c) => [c.front, c.back]), ["uno", "one"], ["one", "uno"]]);
    expect(JSON.stringify([...host.kv.values()])).not.toContain('"gap"');
    expect((await run("flashcards.cards.add.v1", { deck: "Capitals", front: PARIS })).skipped).toEqual(TWO.map(({ front, back }) => ({ front, back })));
    await host.run(worker, r.undo?.action ?? "", r.undo?.input);
    expect((await run("flashcards.decks.list.v1", {})).decks).toEqual([]);
  });
  it("say what is wrong with a gap, or with too many of them", async () => {
    await expect(run("flashcards.cards.add.v1", { cards: [{ front: "a", back: "b" }, { front: "a {{c1::}} b" }] })).rejects.toMatchObject({ code: "invalid_input", message: "Card 2: One gap is empty. Write the words to hide in it." });
    await expect(run("flashcards.cards.add.v1", { front: "a" })).rejects.toMatchObject({ code: "invalid_input", message: "Write the back of the card." });
    const many = Array.from({ length: 150 }, (_, i) => ({ front: `{{c1::a${i}}} and {{c2::b${i}}}` }));
    await expect(run("flashcards.cards.add.v1", { cards: many })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("300 cards") });
  });
  it("change a card to a gap card and back, and leave one alone that was kept with its marks", async () => {
    const { deck } = await run("flashcards.cards.add.v1", { deck: "Capitals", front: "Capital of France", back: "Paris" });
    const id = (await run("flashcards.deck.get.v1", { deck: deck.id })).cards[0]?.id ?? "";
    await expect(run("flashcards.cards.update.v1", { deck: deck.id, card: id, front: PARIS })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringMatching(/^front: /) });
    const { undo } = await run("flashcards.cards.update.v1", { deck: deck.id, card: id, front: "The capital of France is {{c1::Paris}}" });
    expect(await cards(deck.id)).toEqual([["The capital of France is [...]", "The capital of France is Paris"]]);
    await host.run(worker, undo?.action ?? "", undo?.input);
    expect(await cards(deck.id)).toEqual([["Capital of France", "Paris"]]);
    // As it was typed before gaps were read: another change does not touch its front, and an undo puts the marks back.
    const key = [...host.kv.keys()].find((k) => k.startsWith("cards:")) ?? "", kept = structuredClone(host.kv.get(key)) as { cards: { front: string }[] };
    if (kept.cards[0]) kept.cards[0].front = "{{c1::Lima}} it is";
    host.kv.set(key, kept);
    await run("flashcards.cards.update.v1", { deck: deck.id, card: id, back: "Peru" });
    expect(await cards(deck.id)).toEqual([["{{c1::Lima}} it is", "Peru"]]);
    const plain = await run("flashcards.cards.update.v1", { deck: deck.id, card: id, front: "Lima" });
    await host.run(worker, plain.undo?.action ?? "", plain.undo?.input);
    expect(await cards(deck.id)).toEqual([["{{c1::Lima}} it is", "Peru"]]);
  });
});
