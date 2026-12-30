// Many of the longest cards at once: more than storage takes in one write, so they go in steps, and the one id brings them all back.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker, { type Actions } from "../src/worker";

let host: TestHost, restore: () => void, fails = 0;
beforeEach(async () => {
  fails = 0;
  const store = createTestHost({ manifest, now: new Date(2026, 11, 24, 10) });
  // The same storage, but one write that can be made to fail.
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: { "storage.kv": (op, args) => {
    if (op === "compareExchangeMany" && fails && !--fails) throw Object.assign(new Error("The disk is full."), { code: "internal" });
    return store.ctx.cap("storage.kv", op, args);
  } } });
  restore = host.clock.install();
  let id: string | undefined;
  for (let i = 0; i < 1000; i += 200) id = (await run("flashcards.import.v1", { ...(id ? { import: id } : {}), name: "f", deck: "Long", cards: Array.from({ length: 200 }, (_x, n) => ({ front: `${i + n} ${"字".repeat(990)}`, back: "字".repeat(1000) })) })).import;
});
afterEach(() => restore());
const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"]) => host.run<Actions[K]["output"]>(worker, action, input);
const cards = async (deck = "Long") => (await run("flashcards.deck.get.v1", { deck })).cards;
const bring = (undo: { input: Record<string, unknown> } | undefined) => run("flashcards.cards.restore.v1", undo?.input as never);
/** Some of every chunk. */
const scattered = (all: { id: string }[]) => all.filter((_c, i) => i % 5 < 2).map((c) => c.id);

it("are deleted, brought back as they were, and deleted again", async () => {
  const before = await cards(), ids = scattered(before);
  expect(ids).toHaveLength(400);
  const gone = await run("flashcards.cards.delete.v1", { deck: "Long", cards: ids });
  expect(gone.removed.map((c) => c.id)).toEqual(ids);
  expect(gone.stopped).toBeUndefined();
  expect(await cards()).toHaveLength(600);
  const there = await bring(gone.undo);
  expect(there).toMatchObject({ restored: 400, undo: { title: "Delete 400 cards again" } });
  expect(await cards()).toEqual(before);
  const again = await bring(there.undo);
  expect(again).toMatchObject({ removed: 400 });
  expect(await cards()).toHaveLength(600);
  await bring(again.undo);
  expect(await cards()).toEqual(before);
  await run("flashcards.cards.update.v1", { deck: "Long", card: ids[399] ?? "", back: "mine" });
  await expect(bring(there.undo)).rejects.toThrow("all were left as they are");
  expect(await cards()).toHaveLength(1000);
});

it("that stop half way say so, keep the way back, and an Undo that stops half way goes on where it was", async () => {
  const before = await cards();
  fails = 3;
  const gone = await run("flashcards.cards.delete.v1", { deck: "Long", cards: scattered(before) }), n = gone.removed.length;
  expect(gone.stopped).toBe("The disk is full.");
  expect(n).toBeGreaterThan(0); expect(n).toBeLessThan(400);
  expect(await cards()).toHaveLength(1000 - n);
  fails = 2;
  await expect(bring(gone.undo)).rejects.toThrow("The disk is full.");
  expect((await cards()).length).toBeLessThan(1000);
  expect(await bring(gone.undo)).toMatchObject({ undo: { title: `Delete ${n} cards again` } });
  expect(await cards()).toEqual(before);
  await expect(bring(gone.undo)).rejects.toThrow("cannot be brought back any more");
  // The first step fails: nothing went, and it is a refusal as ever.
  fails = 1;
  await expect(run("flashcards.cards.delete.v1", { deck: "Long", cards: scattered(before) })).rejects.toThrow("The disk is full.");
  expect(await cards()).toEqual(before);
});

it("move to another deck and back", async () => {
  const before = await cards(), ids = scattered(before);
  const moved = await run("flashcards.cards.move.v1", { deck: "Long", cards: ids, to: "Other", create: true });
  expect(moved.cards).toHaveLength(400);
  expect((await cards("Other")).map((c) => c.front)).toEqual(before.filter((c) => ids.includes(c.id)).map((c) => c.front));
  await run("flashcards.cards.move.v1", moved.undo.input as never);
  expect((await cards()).map((c) => c.front).sort()).toEqual(before.map((c) => c.front).sort());
  expect((await run("flashcards.decks.list.v1", {})).decks.map((d) => d.name)).toEqual(["Long"]);
});
