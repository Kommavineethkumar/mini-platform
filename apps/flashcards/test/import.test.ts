import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import type { Plan } from "../src/schedule";
import worker, { type Actions } from "../src/worker";

let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10).getTime() }); restore = host.clock.install(); });
afterEach(() => restore());
type Caller = Parameters<TestHost["run"]>[3];
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"], caller?: Caller) => host.run<Actions[K]["output"]>(worker, action, input, caller);
const pairs = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ front: `front ${i + from}`, back: `back ${i + from}` }));
const cards = async (deck: string) => (await run("flashcards.deck.get.v1", { deck })).cards;
const decks = async () => (await run("flashcards.decks.list.v1", {})).decks.map((d) => [d.name, d.cards]);
const keys = () => [...host.kv.keys()].filter((k) => k.startsWith("import:"));
const KNOWN: Plan = { k: "review", step: 0, due: 20900, ivl: 12, ease: 2.35, reps: 7, lapses: 1 };

describe("importing in parts", () => {
  it("adds to one import, over two decks, and takes all of it back with the decks it made", async () => {
    await run("flashcards.cards.add.v1", { deck: "Old", cards: pairs(2) });
    const a = await run("flashcards.import.v1", { name: "words.txt", deck: "New", cards: pairs(200) });
    expect(a).toMatchObject({ deck: { name: "New", created: true }, added: 200, alreadyHere: 0 });
    await run("flashcards.import.v1", { import: a.import, name: "words.txt", deck: "New", cards: pairs(100, 201) });
    const c = await run("flashcards.import.v1", { import: a.import, name: "words.txt", deck: "Old", cards: pairs(3) });
    expect(c).toMatchObject({ added: 1, alreadyHere: 2 });
    expect(await decks()).toEqual([["New", 300], ["Old", 3]]);
    expect((await run("flashcards.import.last.v1", {})).last).toMatchObject({ id: a.import, name: "words.txt", cards: 301 });
    expect(await run("flashcards.import.undo.v1", { import: a.import ?? "" })).toEqual({ removed: 301, message: "Took back 301 cards from words.txt." });
    expect(await decks()).toEqual([["Old", 2]]);
    expect([keys(), (await run("flashcards.import.last.v1", {})).last]).toEqual([[], null]);
    await expect(run("flashcards.import.undo.v1", { import: a.import ?? "" })).rejects.toThrow("can no longer be taken back");
  });
  it("goes by the front, but keeps two cards of one file that differ only in the back, also over two parts", async () => {
    const a = await run("flashcards.import.v1", { name: "x", deck: "D", cards: [{ front: "bank", back: "money" }] });
    expect(await run("flashcards.import.v1", { import: a.import, name: "x", deck: "D", cards: [{ front: "bank", back: "river" }, { front: "Bank", back: "money" }] })).toMatchObject({ added: 1, alreadyHere: 1 });
    expect(await run("flashcards.import.v1", { name: "x again", deck: "D", cards: [{ front: "bank", back: "third" }] })).toEqual({ deck: expect.objectContaining({ created: false }), added: 0, alreadyHere: 1 });
    expect(keys()).toHaveLength(1);
  });
  it("reads only where the next cards go, not the whole deck again for each part", async () => {
    let id: string | undefined;
    const read = () => host.calls.flatMap((c) => (c.op === "getMany" ? (c.args as { keys: string[] }).keys.filter((k) => k.startsWith("cards:")) : [])).length, reads: number[] = [];
    for (let i = 0; i < 8; i++) {
      const before = read();
      id = (await run("flashcards.import.v1", { ...(id ? { import: id } : {}), name: "f", deck: "D", cards: pairs(200, i * 200) })).import;
      reads.push(read() - before);
    }
    expect(Math.max(...reads)).toBeLessThanOrEqual(5);
    // The last part is not full: it leaves no note of what was found behind.
    expect(await run("flashcards.import.v1", { import: id, name: "f", deck: "D", cards: [...pairs(2, 10), ...pairs(3, 1600)] })).toMatchObject({ added: 3, alreadyHere: 2 });
    expect(host.kv.has("import-seen")).toBe(false);
    expect(await cards("D")).toHaveLength(1603);
  });
  it("sees what was added, changed and deleted in the deck between two parts", async () => {
    await run("flashcards.cards.add.v1", { deck: "D", front: "old", back: "o" });
    const a = await run("flashcards.import.v1", { name: "f", deck: "D", cards: pairs(200) }), [old, one] = await cards("D");
    await run("flashcards.cards.add.v1", { deck: "D", front: "front 300", back: "mine" });
    await run("flashcards.cards.update.v1", { deck: "D", card: old?.id ?? "", front: "front 301" });
    await run("flashcards.cards.delete.v1", { deck: "D", cards: [one?.id ?? ""] });
    const b = await run("flashcards.import.v1", { import: a.import, name: "f", deck: "D", cards: [...pairs(199, 201), { front: "old", back: "o" }] });
    expect(b).toMatchObject({ added: 198, alreadyHere: 2 });
    expect(await run("flashcards.import.v1", { import: a.import, name: "f", deck: "D", cards: pairs(1) })).toMatchObject({ added: 1 });
  });
  it("leaves what was changed, practised, moved or deleted since", async () => {
    const r = await run("flashcards.import.v1", { name: "f.csv", deck: "D", cards: pairs(6) }), [a, b, c, d] = await cards("D");
    if (!a || !b || !c || !d) throw new Error("no cards");
    await run("flashcards.cards.update.v1", { deck: "D", card: a.id, back: "better" });
    await run("flashcards.review.answer.v1", { deck: r.deck.id, card: b.id, answer: "good", reps: 0 });
    await run("flashcards.cards.add.v1", { deck: "Other", front: "x", back: "y" });
    await run("flashcards.cards.move.v1", { deck: "D", cards: [c.id], to: "Other" });
    await run("flashcards.cards.delete.v1", { deck: "D", cards: [d.id] });
    expect(await run("flashcards.import.undo.v1", { import: r.import ?? "" })).toEqual({ removed: 2, message: "Took back 2 cards from f.csv. 4 cards you changed, practised or deleted since were left as they are." });
    expect((await cards("D")).map((x) => x.front)).toEqual(["front 1", "front 2"]);
    expect(await decks()).toEqual([["D", 2], ["Other", 2]]);
  });
  it("takes back a full deck of the longest cards, though one in each part was practised", async () => {
    let id: string | undefined;
    for (let i = 0; i < 6; i++) id = (await run("flashcards.import.v1", { ...(id ? { import: id } : {}), name: "f", deck: "D", cards: pairs(200, i * 200).map((p) => ({ front: `${p.front} ${"字".repeat(980)}`, back: "字".repeat(1000) })) })).import;
    const all = await cards("D");
    for (let i = 0; i < all.length; i += 2) await run("flashcards.cards.update.v1", { deck: "D", card: all[i]?.id ?? "", back: "x".repeat(1000) });
    expect(await run("flashcards.import.undo.v1", { import: id ?? "" })).toMatchObject({ removed: 600 });
    expect([await decks(), keys()]).toEqual([[["D", 600]], []]);
  }, 30_000);
  it("works when the deck was deleted since", async () => {
    const r = await run("flashcards.import.v1", { name: "f.csv", deck: "D", cards: pairs(2) });
    await run("flashcards.deck.delete.v1", { deck: "D" });
    expect(await run("flashcards.import.undo.v1", { import: r.import ?? "" })).toMatchObject({ removed: 0 });
    expect(keys()).toEqual([]);
  });
  it("brings what was learned for the person, and for nobody else", async () => {
    const input = { name: "f", deck: "D", cards: [{ front: "a", back: "b", plan: KNOWN, paused: true }] };
    await expect(run("flashcards.import.v1", input, { actor: { kind: "agent" } } as Caller)).rejects.toThrow("Only the person");
    await run("flashcards.import.v1", input, { actor: { kind: "app", appId: "dev.mini.flashcards" } } as Caller);
    expect(await cards("D")).toMatchObject([{ plan: KNOWN, paused: true }]);
  });
  const ME = { actor: { kind: "app", appId: "dev.mini.flashcards" } } as Caller;
  const share = async (deck: string) => { await run("flashcards.team.link.v1", { deck, name: "Spanish", place: "w1", where: "Studio", id: "tag000" }, ME); };
  it("never goes into a shared deck, also when it was shared between two parts", async () => {
    const a = await run("flashcards.import.v1", { name: "f", deck: "Spanish", cards: pairs(2) });
    await share("Spanish");
    for (const more of [{}, { import: a.import }]) await expect(run("flashcards.import.v1", { ...more, name: "f", deck: "Spanish", cards: pairs(2, 9) })).rejects.toThrow("Spanish is shared with Studio. Import into a deck of your own instead.");
    expect(await decks()).toEqual([["Spanish", 2]]);
  });
  it("takes nothing out of a deck that was shared since, for it would go for everyone", async () => {
    const a = await run("flashcards.import.v1", { name: "f", deck: "Spanish", cards: pairs(2) });
    await run("flashcards.import.v1", { import: a.import, name: "f", deck: "French", cards: pairs(3) });
    await share("Spanish");
    expect(await run("flashcards.import.undo.v1", { import: a.import ?? "" })).toEqual({ removed: 3, message: "Took back 3 cards from f. 2 cards are in a deck you shared since, so they stay for everyone." });
    expect(await decks()).toEqual([["Spanish", 2]]);
    expect((await run("flashcards.deck.get.v1", { deck: "Spanish" })).deck.team?.edits).toBe(1);
  });
  it("remembers the last five", async () => {
    for (let i = 0; i < 7; i++) { host.clock.advance(1000); await run("flashcards.import.v1", { name: `f${i}`, deck: "D", cards: pairs(1, i) }); }
    expect(keys()).toHaveLength(5);
    expect((await run("flashcards.import.last.v1", {})).last?.name).toBe("f6");
  });
  it.each([
    [{ deck: "D", cards: [] }, "Add 1 to 200"], [{ deck: "D", cards: pairs(201) }, "Add 1 to 200"], [{ deck: "", cards: pairs(1) }, "Say which deck"],
    [{ deck: "D", cards: [{ front: "a", back: "b".repeat(1001) }] }, "1,000 characters"], [{ deck: "D", import: "__proto__", cards: pairs(1) }, "not known"],
    [{ deck: "D", import: "i_abcdefgh12", cards: pairs(1) }, "taken back meanwhile"], [{ deck: "D", front: "a", back: "b" }, "Add 1 to 200"],
  ])("refuses %j", async (input, words) => {
    await expect(host.run(worker, "flashcards.import.v1", input)).rejects.toThrow(words);
    expect(host.kv.size).toBe(0);
  });
});
