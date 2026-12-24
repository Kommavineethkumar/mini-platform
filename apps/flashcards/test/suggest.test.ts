import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { readerOf } from "../src/source";
import worker, { type Actions } from "../src/worker";

const START = new Date(2026, 11, 24, 10).getTime();
const TEXT = "# Cell biology\nThe mitochondrion makes most of the cell's **ATP**.\nRibosomes build proteins.\nA human cell has 46 chromosomes, in twenty-three pairs.\nThe nucleus was described in 1831.";
let host: TestHost, restore: () => void, notes: Record<string, { text: string; title: string } | undefined>;
let pdf: () => unknown;
const AGENT = { actor: { kind: "agent" as const, id: "a" } } as unknown as Parameters<TestHost["run"]>[3];
const VIEW = { actor: { kind: "app" as const, appId: "dev.mini.flashcards" } } as unknown as Parameters<TestHost["run"]>[3];
beforeEach(() => {
  notes = { n1: { text: TEXT, title: "Cell biology" } };
  pdf = () => { throw new Error("No PDF is open."); };
  host = createTestHost({ manifest, now: START, actions: {
    "notes.get.v1": (i: unknown) => { const id = (i as { id: string }).id, n = notes[id]; if (!n) throw new Error(`No note with id ${id}`); return { note: { id, ...n } }; },
    "reader.text.v1": () => pdf(),
  } });
  restore = host.clock.install();
});
afterEach(() => restore());

const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"], as = VIEW) => host.run<Actions[K]["output"]>(worker, action, input, as);
const NOTE = { kind: "note" as const, id: "n1" };
const ATP = { front: "What makes most of the cell's ATP?", back: "The mitochondrion", quote: "The mitochondrion makes most of the cell's ATP." };
const PROTEIN = { front: "What builds proteins?", back: "Ribosomes", quote: "Ribosomes build proteins." };
const CHROM = { front: "How many chromosomes does a human cell have?", back: "46", quote: "A human cell has 46 chromosomes" };
const suggest = (cards: Actions["flashcards.cards.suggest.v1"]["input"]["cards"], more: object = {}) => run("flashcards.cards.suggest.v1", { source: NOTE, cards, ...more }, AGENT);
const look = (id = "") => run("flashcards.suggested.get.v1", { id });
const keepAll = async (id = "") => run("flashcards.suggested.keep.v1", { id, items: (await look(id)).rows.map(({ n }) => ({ n })) });
const cards = async (deck: string) => (await run("flashcards.deck.get.v1", { deck })).cards;

describe("cards made from a note", () => {
  it("wait for the person, and become cards with a way back to their words once they are kept", async () => {
    const r = await suggest([ATP, PROTEIN]);
    expect(r).toMatchObject({ deck: { name: "Cell biology" }, new: 2, changed: 0, gone: 0, same: 0, leftOut: [], checked: true });
    expect((await run("flashcards.decks.list.v1", {})).decks).toEqual([]);
    expect((await run("flashcards.suggested.list.v1", {})).waiting).toMatchObject([{ id: r.id, title: "Cell biology", new: 2 }]);
    expect(await run("flashcards.suggested.keep.v1", { id: r.id ?? "", items: [{ n: 1 }, { n: 2, back: "The ribosomes" }] })).toMatchObject({ deck: { name: "Cell biology", created: true }, added: 2 });
    expect(await cards("Cell biology")).toMatchObject([{ ...{ front: ATP.front, back: ATP.back }, source: { kind: "note", id: "n1", title: "Cell biology", quote: ATP.quote } }, { back: "The ribosomes" }]);
    expect((await run("flashcards.suggested.list.v1", {})).waiting).toEqual([]);
  });
  it("are kept by the person alone: not by the one who made them, and not twice", async () => {
    const { id = "" } = await suggest([ATP]);
    await expect(run("flashcards.suggested.keep.v1", { id, items: [{ n: 1 }] }, AGENT)).rejects.toThrow("Only the person");
    await keepAll(id);
    await expect(run("flashcards.suggested.keep.v1", { id, items: [{ n: 1 }] })).rejects.toThrow("no longer wait");
  });
  it("say only what the note says: a passage that is not in it leaves the card out, and a number that is not is pointed out", async () => {
    const r = await suggest([ATP, { front: "Who found it?", back: "Robert Brown", quote: "Robert Brown found the nucleus." }, { ...CHROM, back: "48" }, { front: "x", back: "y", quote: "" }]);
    expect(r.leftOut.map((l) => l.front)).toEqual(["Who found it?", "x"]);
    expect(r.leftOut[0]?.why).toContain("do not stand in the note");
    expect((await look(r.id)).rows.map((x) => x.odd)).toEqual([undefined, ["48"]]);
  });
  it("refuses a note that is not there, and a source that names no place", async () => {
    await expect(suggest([ATP], { source: { kind: "note", id: "gone" } })).rejects.toThrow("not there");
    await expect(suggest([ATP], { source: { kind: "chat", id: "c" } })).rejects.toThrow("Say where the cards are from");
    await expect(suggest([])).rejects.toThrow("1 to 100");
  });
});

describe("cards made again from the same note", () => {
  const first = async () => { await keepAll((await suggest([ATP, PROTEIN, CHROM])).id); return cards("Cell biology"); };
  it("change what is there and add what is new, and never double a card", async () => {
    const was = await first();
    expect(await suggest([ATP, PROTEIN, CHROM])).toMatchObject({ new: 0, changed: 0, gone: 0, same: 3 });
    expect((await run("flashcards.suggested.list.v1", {})).waiting).toEqual([]);
    notes.n1 = { title: "Cell biology", text: TEXT.replace("46 chromosomes", "46 or 47 chromosomes").replace("Ribosomes build proteins.", "") };
    const r = await suggest([ATP, { ...CHROM, back: "46 or 47", quote: "A human cell has 46 or 47 chromosomes" }, { front: "When was the nucleus described?", back: "1831", quote: "The nucleus was described in 1831." }]);
    expect(r).toMatchObject({ new: 1, changed: 1, gone: 1, same: 1 });
    const { rows } = await look(r.id);
    expect(rows.map((x) => [x.kind, x.front, x.was?.back])).toEqual([["change", CHROM.front, "46"], ["new", "When was the nucleus described?", undefined], ["gone", PROTEIN.front, "Ribosomes"]]);
    expect(await keepAll(r.id)).toMatchObject({ added: 1, changed: 1, removed: 1 });
    const now = await cards("Cell biology");
    expect(now.map((c) => c.back)).toEqual(["The mitochondrion", "46 or 47", "1831"]);
    expect(now[1]?.id).toBe(was[2]?.id);
  });
  it("keep how well a card is known, and all of it comes back with Undo", async () => {
    const was = await first(), card = was[2];
    await run("flashcards.review.answer.v1", { deck: (await run("flashcards.decks.list.v1", {})).decks[0]?.id ?? "", card: card?.id ?? "", answer: "easy", reps: 0 });
    notes.n1 = { title: "Cell biology", text: TEXT.replace("46", "47").replace("Ribosomes build proteins.", "") };
    const { id = "" } = await suggest([ATP, { ...CHROM, back: "47", quote: "A human cell has 47 chromosomes" }]);
    await keepAll(id);
    expect((await cards("Cell biology")).find((c) => c.id === card?.id)).toMatchObject({ back: "47", plan: { k: "review", reps: 1 } });
    expect(await run("flashcards.suggested.undo.v1", { id })).toEqual({ id, stayed: 0 });
    expect((await cards("Cell biology")).map((c) => c.back).sort()).toEqual(["46", "Ribosomes", "The mitochondrion"]);
    expect((await run("flashcards.suggested.list.v1", {})).waiting).toMatchObject([{ id, changed: 1, gone: 1 }]);
  });
  it("replace the ones that still wait", async () => {
    await suggest([ATP, PROTEIN]);
    await suggest([CHROM]);
    expect((await run("flashcards.suggested.list.v1", {})).waiting).toMatchObject([{ new: 1 }]);
  });
  it("find the old card by its passage when the question is put another way, or by the card it names", async () => {
    const was = await first();
    const a = await suggest([ATP, CHROM, { ...PROTEIN, front: "Which part of a cell builds proteins?" }]);
    expect(a).toMatchObject({ new: 0, changed: 1, gone: 0, same: 2 });
    const deck = (await run("flashcards.decks.list.v1", {})).decks[0]?.id ?? "";
    const b = await suggest([ATP, CHROM, { front: "Name what builds proteins", back: "Ribosomes", quote: "build proteins", replaces: { deck, card: was[1]?.id ?? "" } }]);
    expect((await look(b.id)).rows).toMatchObject([{ kind: "change", was: { front: PROTEIN.front } }]);
  });
  it("point out a card the person changed or wrote themselves", async () => {
    const was = await first();
    await run("flashcards.cards.update.v1", { deck: "Cell biology", card: was[1]?.id ?? "", back: "My own words" });
    await run("flashcards.cards.add.v1", { deck: "Cell biology", front: "When was the nucleus described?", back: "In the 19th century" });
    const r = await suggest([ATP, CHROM, PROTEIN, { front: "When was the nucleus described?", back: "1831", quote: "The nucleus was described in 1831." }]);
    expect((await look(r.id)).rows).toMatchObject([{ kind: "change", was: { back: "My own words", yours: true } }, { kind: "change", was: { back: "In the 19th century", yours: true } }]);
  });
  it("leaves a card the person did not tick as it is, and does not ask about it again", async () => {
    await first();
    notes.n1 = { title: "Cell biology", text: TEXT.replace("Ribosomes build proteins.", "") };
    expect((await run("flashcards.sources.check.v1", { deck: "Cell biology" })).sources).toMatchObject([{ cards: 3, stale: [(await cards("Cell biology"))[1]?.id] }]);
    const { id = "" } = await suggest([ATP, CHROM]);
    expect(await run("flashcards.suggested.keep.v1", { id, items: [] })).toMatchObject({ added: 0, changed: 0, removed: 0 });
    expect((await cards("Cell biology"))[1]).toMatchObject({ front: PROTEIN.front, source: { id: "n1" } });
    expect((await run("flashcards.sources.check.v1", { deck: "Cell biology" })).sources[0]?.stale).toEqual([]);
    expect(await suggest([ATP, CHROM])).toMatchObject({ gone: 0 });
  });
  it("mends the way back when only the words around a card changed", async () => {
    await first();
    notes.n1 = { title: "Cell biology", text: TEXT.replace("Ribosomes build proteins.", "Ribosomes, small grains, build all proteins.") };
    expect(await suggest([ATP, CHROM, { ...PROTEIN, quote: "Ribosomes, small grains, build all proteins." }])).toMatchObject({ same: 3, changed: 0 });
    expect((await run("flashcards.sources.check.v1", { deck: "Cell biology" })).sources[0]?.stale).toEqual([]);
  });
});

describe("other sources", () => {
  it("reads a PDF's pages again, and says so when it cannot", async () => {
    const source = { kind: "document" as const, path: "papers/a.pdf" };
    expect(await suggest([{ ...PROTEIN, page: 3 }], { source })).toMatchObject({ checked: false, new: 1, deck: { name: "a" } });
    pdf = () => ({ title: "On cells", truncated: false, pages: [{ page: 3, text: "Ribo-\nsomes build proteins." }] });
    const r = await suggest([{ ...PROTEIN, page: 3 }, ATP], { source });
    expect(r).toMatchObject({ checked: true, new: 1, deck: { name: "On cells" }, leftOut: [{ front: ATP.front }] });
    await keepAll(r.id);
    expect((await cards("On cells"))[0]?.source).toMatchObject({ kind: "document", path: "papers/a.pdf", page: 3 });
  });
  it("holds a card from a web page against the words it quotes, and keeps no session in its address", async () => {
    const r = await suggest([{ front: "When?", back: "1999", quote: "It was built long ago." }], { source: { kind: "page", url: "https://a.example/x?token=s&id=2", title: "Towers" } });
    expect(r).toMatchObject({ checked: false, new: 1, deck: { name: "Towers" } });
    expect(await look(r.id)).toMatchObject({ source: { url: "https://a.example/x?id=2" }, rows: [{ odd: ["1999"] }] });
  });
  it("lists the cards from one source", async () => {
    await keepAll((await suggest([ATP])).id);
    await run("flashcards.cards.add.v1", { deck: "Cell biology", front: "a", back: "b" });
    expect(await run("flashcards.cards.search.v1", { source: NOTE }, AGENT)).toMatchObject({ total: 1, cards: [{ front: ATP.front, source: { quote: ATP.quote } }] });
  });
});

describe("a deck shared with others", () => {
  const share = async (name: string) => {
    const { deck } = await run("flashcards.cards.add.v1", { deck: name, front: "a", back: "b" });
    await run("flashcards.team.link.v1", { deck: deck.id, name, place: "w:1", where: "Studio", id: "abc123" });
    return deck.id;
  };
  it("is not taken by the chance of its name, and never sends where a card is from", async () => {
    const shared = await share("Cell biology");
    const r = await suggest([ATP]);
    expect(r.deck.name).not.toBe("Cell biology");
    await run("flashcards.suggested.keep.v1", { id: r.id ?? "", deck: shared, items: [{ n: 1 }] });
    const out = await run("flashcards.team.sync.v1", { deck: shared, id: "abc123", cards: [], all: { ids: [], name: "Cell biology" }, write: true });
    expect(out.set.map((c) => Object.keys(c).sort())).toEqual([["back", "front", "id"], ["back", "front", "id"]]);
  });
});

describe("the days ahead", () => {
  it("say how many cards there are and about how long they take", async () => {
    await run("flashcards.cards.add.v1", { deck: "Many", cards: Array.from({ length: 25 }, (_, i) => ({ front: `f${i}`, back: `b${i}` })) });
    const { days } = await run("flashcards.review.days.v1", { days: 4 }, AGENT);
    expect(days).toEqual([{ date: "2026-12-24", cards: 10, minutes: 10 }, { date: "2026-12-25", cards: 20, minutes: 10 }, { date: "2026-12-26", cards: 15, minutes: 10 }, { date: "2026-12-27", cards: 5, minutes: 5 }]);
    expect((await run("flashcards.review.days.v1", { deck: "Many" })).days).toHaveLength(7);
  });
});

it("knows a number however it is written", () => {
  const r = readerOf("It cost 1,200 euros over three years, or 3.50 a day.");
  expect(r.lacks({ front: "", back: "1200 euros, 3 years, 3,5 a day" })).toEqual([]);
  expect(r.lacks({ front: "", back: "1,300 euros in 2020" })).toEqual(["1,300", "2020"]);
});
