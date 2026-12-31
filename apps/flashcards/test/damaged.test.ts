// What is stored but cannot be read is never written over: made-up damage in storage, and the real actions on top of it.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

const DAY = 86_400_000;
let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10).getTime() }); restore = host.clock.install(); });
afterEach(() => restore());
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => host.run<Actions[K]["output"]>(worker, action, input);
const pairs = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ front: `front ${i + from}`, back: `back ${i + from}` }));
/** Whole parts of 50 cards first: `add` takes 200 at a time. */
const deckOf = async (n: number) => (await run("flashcards.cards.add.v1", { deck: "Spanish", cards: pairs(n) })).deck.id;
const PART = "Some cards of Spanish could not be read. Nothing was changed, and what was kept is still there. An update of Flashcards, or a backup, may bring them back.";

describe("cards that cannot be read", () => {
  it.each([["cut short", "{\"v\":1,\"cards\":[{\"id\":\"1-1\""], ["from a newer version", { v: 2, byId: { "1-1": { front: "front 1" } } }], ["a list of its own", [{ id: "1-1" }]]])("are left as they are when %s, and the person is told", async (_what, kept) => {
    const deck = await deckOf(3), key = `cards:${deck}:1`;
    host.kv.set(key, structuredClone(kept));
    const record = structuredClone(host.kv.get(`deck:${deck}`));
    await expect(run("flashcards.cards.add.v1", { deck: "Spanish", cards: pairs(1, 9) })).rejects.toThrow(PART);
    await expect(run("flashcards.import.v1", { deck: "Spanish", cards: pairs(1, 9) })).rejects.toThrow(PART);
    await expect(run("flashcards.review.answer.v1", { deck, card: "1-1", answer: "good", reps: 0 })).rejects.toThrow(PART);
    await expect(run("flashcards.cards.delete.v1", { deck, cards: ["1-1"] })).rejects.toThrow(PART);
    expect(host.kv.get(key)).toEqual(kept);
    expect(host.kv.get(`deck:${deck}`)).toEqual(record);
  });

  it("do not stand in the way of the rest of the deck", async () => {
    const deck = await deckOf(120), kept = { v: 2, byId: {} };
    host.kv.set(`cards:${deck}:2`, kept);
    expect((await run("flashcards.deck.get.v1", { deck })).cards).toHaveLength(70);
    await run("flashcards.review.answer.v1", { deck, card: "1-1", answer: "good", reps: 0 });
    expect((await run("flashcards.cards.add.v1", { deck, cards: pairs(5, 300) })).added).toBe(5);
    await run("flashcards.deck.rename.v1", { deck, name: "Spanish words" });
    expect(host.kv.get(`cards:${deck}:2`)).toBe(kept);
  });

  it("go along untouched when it is one card among good ones, also when it is the last one there", async () => {
    const deck = await deckOf(3), key = `cards:${deck}:1`, odd = { id: "1-2", front: { rich: "front 2" }, back: "back 2", plan: { k: "review", ivl: 90 } };
    const was = host.kv.get(key) as { cards: unknown[] };
    host.kv.set(key, { v: 1, cards: [was.cards[0], odd, was.cards[2]] });
    const cards = () => (host.kv.get(key) as { cards: unknown[] } | undefined)?.cards;
    await run("flashcards.review.answer.v1", { deck, card: "1-1", answer: "good", reps: 0 });
    expect(cards()).toContainEqual(odd);
    await run("flashcards.cards.delete.v1", { deck, cards: ["1-1", "1-3"] });
    expect(cards()).toEqual([odd]);
    await run("flashcards.cards.add.v1", { deck, cards: pairs(60, 100) });
    expect(cards()).toContainEqual(odd);
    expect((await run("flashcards.deck.get.v1", { deck })).cards).toHaveLength(60);
  });
});

it("a deck that no longer says where its cards are is left as it is", async () => {
  const deck = await deckOf(3), key = `deck:${deck}`, cards = structuredClone(host.kv.get(`cards:${deck}:1`));
  const kept = { ...(host.kv.get(key) as object), chunks: { 1: 3 } };
  host.kv.set(key, kept);
  await expect(run("flashcards.cards.add.v1", { deck, cards: pairs(1, 9) })).rejects.toThrow(PART);
  await expect(run("flashcards.deck.rename.v1", { deck, name: "Words" })).rejects.toThrow(PART);
  expect(host.kv.get(`cards:${deck}:1`)).toEqual(cards);
  expect(host.kv.get(key)).toEqual(kept);
});

it("a deleted deck that cannot be read is not thrown away early", async () => {
  const deck = await deckOf(3);
  await run("flashcards.deck.delete.v1", { deck });
  host.kv.set(`gone:${deck}`, "{\"v\":1,");
  const other = (await run("flashcards.cards.add.v1", { deck: "Other", cards: pairs(1) })).deck.id;
  await run("flashcards.deck.delete.v1", { deck: other });
  expect(host.kv.get(`gone:${deck}`)).toBe("{\"v\":1,");
  host.clock.advance(31 * DAY);
  const last = (await run("flashcards.cards.add.v1", { deck: "Last", cards: pairs(1) })).deck.id;
  await run("flashcards.deck.delete.v1", { deck: last });
  expect(host.kv.has(`gone:${other}`)).toBe(false);
});

it("what a newer version wrote in a deck or a card stays when you practise, add, rename, delete and bring back", async () => {
  const deck = await deckOf(3), key = `cards:${deck}:1`, picture = { kind: "photo", key: "p1" };
  const was = host.kv.get(key) as { cards: { id: string }[] };
  host.kv.set(key, { v: 1, cards: was.cards.map((c) => (c.id === "1-2" ? { ...c, picture } : c)) });
  host.kv.set(`deck:${deck}`, { ...(host.kv.get(`deck:${deck}`) as object), folder: "Languages", how: "listen" });
  const card = () => (host.kv.get(key) as typeof was).cards.find((c) => c.id === "1-2");
  await run("flashcards.review.answer.v1", { deck, card: "1-1", answer: "good", reps: 0 });
  expect(card()).toMatchObject({ picture });
  await run("flashcards.review.answer.v1", { deck, card: "1-2", answer: "good", reps: 0 });
  await run("flashcards.cards.add.v1", { deck, cards: pairs(2, 9) });
  await run("flashcards.deck.rename.v1", { deck, name: "Words" });
  await run("flashcards.deck.delete.v1", { deck });
  await run("flashcards.deck.restore.v1", { deck });
  expect(card()).toMatchObject({ picture, plan: { reps: 1 } });
  expect(host.kv.get(`deck:${deck}`)).toMatchObject({ name: "Words", folder: "Languages", how: "listen" });
  expect(host.kv.get(`deck:${deck}`)).not.toHaveProperty("goneAt");
  // Another deck has a card of the same id, and none of this.
  const other = (await run("flashcards.cards.move.v1", { deck, cards: ["1-1"], to: "Other", create: true })).deck.id;
  expect(JSON.stringify(host.kv.get(`cards:${other}:1`))).not.toContain("photo");
});
