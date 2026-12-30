import { checkWidgetData } from "@mini/sdk";
import { parseKeptList } from "@mini/sdk/kept";
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { checkLauncherScreen, launcherActionAllowed, launcherSearchOf } from "@mini/types/launcher";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { SAMPLE, SAMPLE_NAME } from "../src/sample";
import worker, { type Actions } from "../src/worker";

const START = new Date(2026, 11, 24, 10).getTime(), DAY = 86_400_000;
let host: TestHost, restore: () => void;
beforeEach(() => { host = createTestHost({ manifest, now: START }); restore = host.clock.install(); });
afterEach(() => restore());

type Caller = Parameters<TestHost["run"]>[3];
type Schema = { type?: string | string[]; properties?: Record<string, Schema>; required?: string[]; items?: Schema; enum?: unknown[] };
/** What is wrong with a value for a schema: enough of JSON Schema for the manifest's own, and strict about undeclared fields. */
function wrong(s: Schema, v: unknown, at = "output"): string | null {
  const types = s.type === undefined ? [] : [s.type].flat();
  const is = v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;
  if (types.length && !types.includes(is) && !(is === "integer" && types.includes("number"))) return `${at} is ${is}, not ${types}`;
  if (s.enum && !s.enum.includes(v)) return `${at} is not one of ${s.enum}`;
  if (Array.isArray(v)) { for (const [i, x] of v.entries()) { const w = s.items ? wrong(s.items, x, `${at}[${i}]`) : null; if (w) return w; } return null; }
  if (is !== "object" || !s.properties) return null;
  for (const k of s.required ?? []) if (!(k in (v as object))) return `${at}.${k} is missing`;
  for (const [k, x] of Object.entries(v as object)) { const p = s.properties[k]; const w = p ? wrong(p, x, `${at}.${k}`) : `${at}.${k} is not declared`; if (w) return w; }
  return null;
}
async function run<K extends keyof Actions & string>(action: K, input: Actions[K]["input"], caller?: Caller): Promise<Actions[K]["output"]> {
  const out = await host.run<Actions[K]["output"]>(worker, action, input, caller);
  const def = manifest.actions.find((a) => a.id === action);
  if (!action.includes("widget") && !action.includes("launcher")) expect(wrong(def?.output as unknown as Schema, JSON.parse(JSON.stringify(out)))).toBeNull();
  return out;
}
const pairs = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ front: `front ${i + from}`, back: `back ${i + from}` }));
const add = (deck: string, n: number, from?: number) => run("flashcards.cards.add.v1", { deck, cards: pairs(n, from) });
const list = () => run("flashcards.decks.list.v1", {});
const review = (deck?: string) => run("flashcards.review.list.v1", deck ? { deck } : {}).then((r) => r.cards);
const kvWrites = () => host.calls.filter((c) => c.op === "compareExchangeMany").map((c) => Object.keys(c.args.entries));

describe("a deck shared with a workspace", () => {
  const to = { name: "Spanish", place: "w:1", where: "Studio", id: "abc123" };
  const sync = (deck: string, more: object = {}) => run("flashcards.team.sync.v1", { deck, id: to.id, cards: [], all: { ids: [], name: "Spanish" }, write: true, ...more });
  it("never gets a card that named no deck, however lately it was used", async () => {
    const own = await add("Mine", 1), shared = await add("Spanish", 1);
    await run("flashcards.team.link.v1", { ...to, deck: shared.deck.id });
    expect((await list()).latest).toBe(own.deck.id);
    expect(await run("flashcards.cards.add.v1", { front: "a", back: "b" })).toMatchObject({ deck: { name: "Mine" } });
    await run("flashcards.deck.delete.v1", { deck: "Mine" });
    expect(await run("flashcards.cards.add.v1", { front: "a", back: "b" })).toMatchObject({ deck: { created: true } });
  });
  it("is joined once, sends its cards, and ends without losing any", async () => {
    const { deck } = await add("Spanish", 2);
    await run("flashcards.team.link.v1", { ...to, deck: deck.id });
    await expect(run("flashcards.team.link.v1", { ...to, deck: deck.id })).rejects.toThrow("already shared");
    expect((await run("flashcards.team.link.v1", to)).deck.id).toBe(deck.id);
    const first = await sync(deck.id);
    expect(first.set.map(({ front }) => front)).toEqual(["front 1", "front 2"]);
    expect([...first.set].sort((a, b) => (a.id < b.id ? -1 : 1))).toEqual(first.set);
    // Asked again before the room has them, they are the same cards.
    expect(await sync(deck.id)).toEqual(first);
    expect(await sync(deck.id, { cards: first.set, all: { ids: first.set.map((c) => c.id), name: "Spanish" } })).toEqual({ set: [], del: [], here: 0 });
    await run("flashcards.team.unlink.v1", { deck: deck.id });
    await expect(sync(deck.id)).rejects.toThrow("not shared any more");
    expect((await list()).decks[0]).toMatchObject({ cards: 2 }); expect((await list()).decks[0]).not.toHaveProperty("team");
  });
  it("comes back with its link after Undo, and its cards say what they are", async () => {
    const { deck } = await add("Spanish", 2); await run("flashcards.team.link.v1", { ...to, deck: deck.id }); await sync(deck.id);
    await run("flashcards.deck.delete.v1", { deck: deck.id }); await run("flashcards.deck.restore.v1", { deck: deck.id });
    const { deck: row, cards } = await run("flashcards.deck.get.v1", { deck: deck.id });
    expect(row.team).toMatchObject({ id: to.id, where: "Studio" }); expect(cards.every((c) => c.shared)).toBe(true);
    const { removed } = await run("flashcards.cards.delete.v1", { deck: deck.id, cards: [cards[0]?.id ?? ""] });
    await run("flashcards.cards.restore.v1", { deck: deck.id, cards: removed });
    expect((await run("flashcards.deck.get.v1", { deck: deck.id })).cards.find((c) => c.front === removed[0]?.front)?.shared?.id).toBe(cards[0]?.shared?.id);
  });
  it("is joined and brought up to date only in Flashcards itself, not by the Agent", async () => {
    const { deck } = await add("Spanish", 1);
    await expect(run("flashcards.team.link.v1", { ...to, deck: deck.id }, { actor: { kind: "agent" } } as unknown as Caller)).rejects.toThrow();
  });
});

describe("the manifest and the worker", () => {
  it("name the same actions, and every action that changes something says so", () => {
    expect(Object.keys(worker).sort()).toEqual(manifest.actions.map((a) => a.id).sort());
    for (const a of manifest.actions) if (a.sideEffect !== "none") expect(["local", "destructive"]).toContain(a.sideEffect);
  });
  it("finds decks and cards for the launcher's search, and never shows a card's back on its row", async () => {
    await run("flashcards.cards.add.v1", { deck: "Spanish", cards: [{ front: "hola\namigo", back: "hello friend" }, { front: "adiós", back: "goodbye" }] });
    expect(launcherSearchOf(manifest)?.action).toBe("flashcards.launcher.find.v1");
    const find = async (query: string) => { const s = await run("flashcards.launcher.find.v1", { query }); expect(checkLauncherScreen(s)).toBeNull(); return "items" in s ? s.items : []; };
    expect(await find("friend")).toMatchObject([{ title: "hola amigo", subtitle: "Spanish", detail: { text: "hello friend" }, actions: [{ do: "open", title: "Open deck" }, { do: "copy", text: "hello friend" }] }]);
    expect(await find("spanish")).toMatchObject([{ title: "Spanish", subtitle: "2 cards", actions: [{ do: "open", view: "main" }, { title: "Review this deck" }] }]);
    expect(await find("")).toEqual([]);
    for (const a of (await find("a")).flatMap((i) => i.actions ?? [])) expect(launcherActionAllowed(manifest, a)).toBe(true);
  });
  it("the launcher opens the review, and adds a card with what was typed", async () => {
    const [open, addCard] = manifest.launcher.commands;
    expect(open).toMatchObject({ mode: "open", view: "main", input: { review: true } });
    expect(addCard?.mode).toBe("run");
    const r = await host.run<Actions["flashcards.cards.add.v1"]["output"]>(worker, addCard?.action ?? "", { front: "hola", back: "hello", deck: "Spanish" });
    expect(r).toMatchObject({ deck: { name: "Spanish", created: true }, added: 1 });
  });
});

describe("adding", () => {
  it("makes the deck when it does not exist, and finds it by name or id after", async () => {
    const a = await add("  Spanish ", 3);
    expect(a).toMatchObject({ deck: { name: "Spanish", created: true }, added: 3, skipped: [] });
    expect(await add("spanish", 4)).toMatchObject({ deck: { id: a.deck.id, created: false }, added: 1, skipped: pairs(3) });
    expect(await add(a.deck.id, 1, 9)).toMatchObject({ added: 1 });
    expect((await list()).decks).toEqual([{ id: a.deck.id, name: "Spanish", cards: 5, ready: 5, paused: 0, newWaiting: 0, next: null }]);
  });
  it("without a deck goes to the one changed last, or makes the first", async () => {
    expect((await run("flashcards.cards.add.v1", { front: "a", back: "b" })).deck).toMatchObject({ name: "My cards", created: true });
    host.clock.advance(1000);
    await add("Later", 1);
    expect((await run("flashcards.cards.add.v1", { front: "c", back: "d" })).deck.name).toBe("Later");
  });
  it("both ways makes the other card too", async () => {
    expect(await run("flashcards.cards.add.v1", { deck: "S", cards: pairs(3), bothWays: true })).toMatchObject({ added: 6 });
    expect(await run("flashcards.cards.add.v1", { deck: "S", cards: pairs(3), bothWays: true })).toMatchObject({ added: 0, skipped: pairs(3) });
  });
  it("adding nothing new writes nothing", async () => {
    await add("S", 2);
    const before = kvWrites().length;
    expect(await add("S", 2)).toEqual({ deck: expect.objectContaining({ created: false }), added: 0, skipped: pairs(2) });
    expect(kvWrites()).toHaveLength(before);
  });
  it.each([
    [{ deck: "S" }, "Write the front of the card."],
    [{ deck: "S", front: "a", back: "  " }, "Write the back of the card."],
    [{ deck: "S", cards: [] }, "Add 1 to 200 cards at a time."],
    [{ deck: "S", cards: pairs(201) }, "Add 1 to 200 cards at a time."],
    [{ deck: "S", cards: [...pairs(2), { front: "x", back: "" }] }, "Card 3: Write the back of the card."],
    [{ deck: "S", front: "x".repeat(1001), back: "b" }, "Keep each side to 1,000 characters."],
    [{ deck: "n".repeat(61), front: "a", back: "b" }, "Keep the deck's name to 60 characters."],
    [{ deck: "d_mgk3xgq0abcde", front: "a", back: "b" }, "That deck is no longer here."],
  ])("refuses %j in words", async (input, words) => {
    await expect(host.run(worker, "flashcards.cards.add.v1", input)).rejects.toThrow(words);
    expect(host.kv.size).toBe(0);
  });
  it("what it answers can take the cards back out, and the deck with them when it made it", async () => {
    const first = await add("S", 3), second = await add("S", 2, 10);
    expect(second.undo?.title).toBe("Take 2 cards back out of S");
    for (const r of [second, first]) await host.run(worker, r.undo?.action ?? "", r.undo?.input);
    expect((await list()).decks).toEqual([]);
  });
  it("fills a deck of 3,000 cards, and one answer in it reads and writes one chunk", async () => {
    for (let i = 0; i < 15; i++) await add("Big", 200, 1 + i * 200);
    const big = await run("flashcards.deck.get.v1", { deck: "Big" });
    expect(big.cards.map((c) => c.front)).toEqual(pairs(3000).map((p) => p.front));
    const [first] = await review("Big");
    host.calls.length = 0;
    await run("flashcards.review.answer.v1", { deck: big.deck.id, card: first?.card.id ?? "", answer: "good", reps: 0 });
    expect(kvWrites()).toEqual([[`deck:${big.deck.id}`, `cards:${big.deck.id}:1`]]);
    expect(host.calls.find((c) => c.op === "getMany")?.args.keys).toHaveLength(1);
    expect(JSON.stringify(host.calls.at(-1)?.args.entries).length).toBeLessThan(20_000);
    host.calls.length = 0;
    await run("flashcards.widget.due.v1", {});
    expect(host.calls).toHaveLength(1);
  });
});

describe("finding and changing cards", () => {
  beforeEach(async () => {
    await run("flashcards.cards.add.v1", { deck: "German", cards: [{ front: "der Käse", back: "cheese" }, { front: "das Brot", back: "bread" }] });
    await run("flashcards.cards.add.v1", { deck: "French", cards: [{ front: "le fromage", back: "cheese" }] });
  });
  const find = async (query: string, deck?: string) => run("flashcards.cards.search.v1", { query, ...(deck ? { deck } : {}) });
  it("finds in all decks or in one", async () => {
    expect(await find("cheese")).toMatchObject({ total: 2, cards: [{ deckName: "French", front: "le fromage", comesBack: "new" }, { deckName: "German" }] });
    expect(await find("kase", "german")).toMatchObject({ total: 1 });
    expect(await run("flashcards.cards.search.v1", { limit: 1 })).toMatchObject({ total: 3, cards: [{}] });
    await expect(find("x", "Greek")).rejects.toThrow("There is no deck called “Greek”. Your decks: ");
  });
  it("edits one side, and keeps when it comes back", async () => {
    const [c] = (await find("brot")).cards;
    const { card } = await run("flashcards.cards.update.v1", { deck: "German", card: c?.id ?? "", back: " bread,\na loaf " });
    expect(card).toMatchObject({ front: "das Brot", back: "bread,\na loaf" });
    await expect(run("flashcards.cards.update.v1", { deck: "German", card: c?.id ?? "", front: " " })).rejects.toThrow("Write the front of the card.");
    await expect(run("flashcards.cards.update.v1", { deck: "German", card: "9-9", front: "x" })).rejects.toThrow("That card is no longer in this deck.");
  });
  it("a paused card is kept and not reviewed", async () => {
    const [c] = (await find("brot")).cards;
    await run("flashcards.cards.update.v1", { deck: "German", card: c?.id ?? "", paused: true });
    expect((await list()).decks.find((d) => d.name === "German")).toMatchObject({ cards: 2, ready: 1, paused: 1 });
    expect(await review("German")).toHaveLength(1);
    await run("flashcards.cards.update.v1", { deck: "German", card: c?.id ?? "", front: "ein Brot" });
    expect((await find("ein brot")).cards[0]?.paused).toBe(true);
    await run("flashcards.cards.update.v1", { deck: "German", card: c?.id ?? "", paused: false });
    expect(await review("German")).toHaveLength(2);
  });
  it("moves a card with what was learned, and back", async () => {
    const [item] = await review("German");
    const card = item?.card.id ?? "";
    const { card: known } = await run("flashcards.review.answer.v1", { deck: item?.deck ?? "", card, answer: "easy", reps: 0 });
    const r = await run("flashcards.cards.move.v1", { deck: "German", cards: [card], to: "French" });
    const french = await run("flashcards.deck.get.v1", { deck: "French" });
    expect(french.cards.find((c) => c.id === r.cards[0])).toEqual({ ...known, id: r.cards[0] });
    expect((await list()).decks.map((d) => d.cards)).toEqual([2, 1]);
    await run("flashcards.cards.move.v1", { deck: "French", cards: r.cards, to: "German" });
    expect((await list()).decks.map((d) => d.cards)).toEqual([1, 2]);
    await expect(run("flashcards.cards.move.v1", { deck: "German", cards: [card], to: "german" })).rejects.toThrow("already in that deck");
  });
  it("deletes cards and brings them back as they were", async () => {
    const before = await run("flashcards.deck.get.v1", { deck: "German" });
    const { removed, deckRemoved } = await run("flashcards.cards.delete.v1", { deck: "German", cards: before.cards.map((c) => c.id) });
    expect(deckRemoved).toBe(false);
    expect((await list()).decks.find((d) => d.name === "German")?.cards).toBe(0);
    await expect(run("flashcards.cards.delete.v1", { deck: "German", cards: ["1-1"] })).rejects.toThrow("That card is no longer in this deck.");
    await run("flashcards.cards.restore.v1", { deck: "German", cards: removed });
    expect(await run("flashcards.deck.get.v1", { deck: "German" })).toEqual(before);
    await expect(run("flashcards.cards.delete.v1", { deck: "German", cards: [] })).rejects.toThrow("Name 1 to 400 cards by their ids.");
  });
  describe("say how to take a change back, to the Agent too", () => {
    const agent: Caller = { actor: { kind: "agent" }, task: "t1" } as Caller;
    const back = (u: { action: string; input: Record<string, unknown> } | null | undefined, caller?: Caller) => run(u?.action as "flashcards.cards.update.v1", u?.input as never, caller);
    const german = () => run("flashcards.deck.get.v1", { deck: "German" });
    it("changed words, only while nobody changed them again", async () => {
      const before = await german(), card = before.cards[0]!;
      const { undo } = await run("flashcards.cards.update.v1", { deck: "German", card: card.id, back: "a loaf" }, agent);
      expect(undo).toEqual({ action: "flashcards.cards.update.v1", input: { deck: before.deck.id, card: card.id, back: card.back, expected: { back: "a loaf" } }, title: "Change the card back" });
      await run("flashcards.cards.update.v1", { deck: "German", card: card.id, back: "my own words" });
      await expect(back(undo, agent)).rejects.toThrow("changed since");
      await run("flashcards.cards.update.v1", { deck: "German", card: card.id, back: "a loaf", paused: true });
      await back(undo, agent);
      expect((await german()).cards[0]).toEqual({ ...card, paused: true });
      expect((await run("flashcards.cards.update.v1", { deck: "German", card: card.id, back: card.back })).undo).toBeNull();
    });
    it("a paused card, a moved one and a new name for the deck", async () => {
      const before = await german(), card = before.cards[0]!;
      const paused = await run("flashcards.cards.update.v1", { deck: "German", card: card.id, paused: true });
      expect(paused.undo).toMatchObject({ input: { paused: false, expected: { paused: true } }, title: "Show the card again" });
      await back(paused.undo);
      const named = await run("flashcards.deck.rename.v1", { deck: "German", name: "Deutsch" }, agent);
      const moved = await run("flashcards.cards.move.v1", { deck: "Deutsch", cards: [card.id], to: "French" }, agent);
      expect(moved.undo.title).toBe("Move 1 card back to Deutsch");
      await back(moved.undo, agent); await back(named.undo, agent);
      const after = await german();
      expect(after.deck.name).toBe("German");
      expect(after.cards.map((c) => c.front).sort()).toEqual(before.cards.map((c) => c.front).sort());
      await run("flashcards.deck.rename.v1", { deck: "German", name: "Deutsch" });
      const again = await run("flashcards.deck.rename.v1", { deck: "Deutsch", name: "Words" });
      await expect(back(named.undo)).rejects.toThrow("renamed since");
      expect(again.undo?.title).toBe("Call it Deutsch again");
    });
    it("deleted cards by an id, once and for 30 days, with the deck that went with them", async () => {
      const before = await german(), cards = before.cards.map((c) => c.id);
      const gone = await run("flashcards.cards.delete.v1", { deck: "German", cards, emptyDeckToo: true }, agent);
      expect(gone.deckRemoved).toBe(true);
      expect(JSON.stringify(gone.undo)).not.toContain(before.cards[0]!.front);
      await back(gone.undo, agent);
      expect(await german()).toEqual(before);
      await expect(back(gone.undo, agent)).rejects.toThrow("cannot be brought back any more");
      await expect(run("flashcards.cards.restore.v1", { deck: "German", cards: gone.removed }, agent)).rejects.toThrow("Only the person");
      const late = await run("flashcards.cards.delete.v1", { deck: "German", cards });
      host.clock.advance(31 * DAY);
      await expect(back(late.undo)).rejects.toThrow("cannot be brought back any more");
    });
    it("and to make it again: cards that came back can go again, and come back again", async () => {
      const before = await german(), ids = before.cards.map((c) => c.id);
      let undo = (await run("flashcards.cards.delete.v1", { deck: "German", cards: ids, emptyDeckToo: true }, agent)).undo;
      for (let i = 0; i < 3; i++) {
        expect(undo?.title).toBe(`Put ${ids.length} cards back in German`);
        const there = await run("flashcards.cards.restore.v1", undo?.input as never, agent);
        expect(there).toMatchObject({ restored: ids.length, undo: { title: `Delete ${ids.length} cards again` } });
        expect(await german()).toEqual(before);
        const gone = await run("flashcards.cards.restore.v1", there.undo?.input as never, agent);
        expect(gone).toMatchObject({ restored: 0, removed: ids.length });
        await expect(german()).rejects.toThrow();
        await expect(back(there.undo, agent)).rejects.toThrow("cannot be deleted again this way any more");
        undo = gone.undo;
      }
    });
    it("an added card, taken back and added again, can be taken back once more", async () => {
      const added = await run("flashcards.cards.add.v1", { deck: "New one", cards: [{ front: "a", back: "b" }] }, agent), names = async () => (await list()).decks.map((d) => d.name);
      const out = await run("flashcards.cards.delete.v1", added.undo?.input as never), there = await run("flashcards.cards.restore.v1", out.undo?.input as never);
      expect(await names()).toContain("New one");
      const again = await run("flashcards.cards.restore.v1", there.undo?.input as never);
      expect(await names()).not.toContain("New one");
      await back(again.undo);
      expect((await run("flashcards.deck.get.v1", { deck: "New one" })).cards.map((c) => c.front)).toEqual(["a"]);
    });
    it("deletes nothing again that was changed or practised since, or that no undo names", async () => {
      const before = await german(), [one, two] = before.cards, ids = [one!.id, two!.id];
      const there = await run("flashcards.cards.restore.v1", (await run("flashcards.cards.delete.v1", { deck: "German", cards: ids })).undo?.input as never);
      const word = await run("flashcards.cards.update.v1", { deck: "German", card: one!.id, back: "my own words" });
      await expect(back(there.undo, agent)).rejects.toThrow("Some of these cards were changed since, so all were left as they are.");
      expect((await german()).cards).toHaveLength(before.cards.length);
      await back(word.undo);
      await run("flashcards.review.answer.v1", { deck: before.deck.id, card: two!.id, answer: "good", reps: two!.plan.reps });
      await expect(back(there.undo, agent)).rejects.toThrow("changed since");
      await expect(run("flashcards.cards.restore.v1", { deck: "German", again: true, cards: [one!] })).rejects.toThrow("nothing to delete again");
      await expect(run("flashcards.deck.restore.v1", { deck: before.deck.id, again: "guess" }, agent)).rejects.toThrow("cannot be deleted again this way");
      await expect(run("flashcards.deck.restore.v1", { deck: before.deck.id, again: "" }, agent)).rejects.toThrow("cannot be deleted again this way");
    });
    it("a deck, until it is used again", async () => {
      const before = await german(), id = before.deck.id, bring = (input: unknown) => run("flashcards.deck.restore.v1", input as never, agent);
      const gone = await run("flashcards.deck.delete.v1", { deck: "German" }, agent), there = await bring(gone.undo.input);
      expect(there.undo.title).toBe("Delete German again");
      host.clock.advance(1000);
      const again = await bring(there.undo.input);
      expect(again).toMatchObject({ deck: { id, name: "German" }, undo: { title: "Bring back German" } });
      expect((await list()).decks.map((d) => d.name)).not.toContain("German");
      const last = await bring(again.undo.input);
      expect(await german()).toEqual(before);
      await expect(bring(there.undo.input)).rejects.toThrow("cannot be deleted again this way any more");
      host.clock.advance(1000);
      // A change that was itself taken back leaves the deck as it came back.
      await back((await run("flashcards.deck.rename.v1", { deck: "German", name: "Deutsch" })).undo);
      const twice = await bring((await bring(last.undo.input)).undo.input);
      await run("flashcards.cards.add.v1", { deck: "German", cards: [{ front: "neu", back: "new" }] });
      await expect(bring(twice.undo.input)).rejects.toThrow("This deck was changed since, so it was left as it is.");
    });
    it("what came back takes no room from what is still deleted", async () => {
      await add("Many", 40);
      const cards = (await run("flashcards.deck.get.v1", { deck: "Many" })).cards, cut = async (i: number) => { host.clock.advance(1000); return (await run("flashcards.cards.delete.v1", { deck: "Many", cards: [cards[i]?.id ?? ""] })).undo; };
      const first = await cut(0);
      for (let i = 1; i < 19; i++) await back(await cut(i));
      for (let i = 19; i < 30; i++) await cut(i);
      await back(first);
    });
    it("keeps the newest 20 deletes", async () => {
      await add("Many", 22);
      const undo = [];
      for (const c of (await run("flashcards.deck.get.v1", { deck: "Many" })).cards) { undo.push((await run("flashcards.cards.delete.v1", { deck: "Many", cards: [c.id] })).undo); host.clock.advance(1000); }
      await expect(back(undo[0])).rejects.toThrow("cannot be brought back any more");
      await back(undo[21]); await back(undo[2]);
      expect((await run("flashcards.deck.get.v1", { deck: "Many" })).cards).toHaveLength(2);
    });
  });
});

describe("decks", () => {
  it("are renamed, not to a name that is taken", async () => {
    await add("One", 1); await add("Two", 1);
    expect(await run("flashcards.deck.rename.v1", { deck: "one", name: " Uno " })).toMatchObject({ deck: { name: "Uno" }, before: "One" });
    await expect(run("flashcards.deck.rename.v1", { deck: "Uno", name: "two" })).rejects.toThrow("You already have a deck called “two”.");
    await expect(run("flashcards.deck.rename.v1", { deck: "Uno", name: "" })).rejects.toThrow("Give the deck a name.");
    expect((await run("flashcards.deck.rename.v1", { deck: "Uno", name: "UNO" })).deck.name).toBe("UNO");
  });
  it("are deleted and brought back for 30 days, then gone with their cards", async () => {
    const { deck } = await add("Old", 60);
    const r = await run("flashcards.deck.delete.v1", { deck: "Old" });
    expect(r).toMatchObject({ cards: 60, undo: { title: "Bring back Old" } });
    expect((await list()).decks).toEqual([]);
    await expect(run("flashcards.deck.get.v1", { deck: deck.id })).rejects.toThrow("That deck is no longer here.");
    host.clock.advance(29 * DAY);
    await run("flashcards.deck.restore.v1", { deck: deck.id });
    expect((await run("flashcards.deck.get.v1", { deck: "Old" })).cards).toHaveLength(60);
    await run("flashcards.deck.delete.v1", { deck: "Old" });
    host.clock.advance(31 * DAY);
    await add("Other", 1);
    await run("flashcards.deck.delete.v1", { deck: "Other" });
    expect([...host.kv.keys()].filter((k) => k.includes(deck.id))).toEqual([]);
    await expect(run("flashcards.deck.restore.v1", { deck: deck.id })).rejects.toThrow("cannot be brought back any more");
  });
  it("the sample deck can be added and taken out", async () => {
    const r = await run("flashcards.cards.add.v1", { deck: SAMPLE_NAME, cards: [...SAMPLE] });
    expect(r.added).toBe(10);
    await run("flashcards.deck.delete.v1", { deck: SAMPLE_NAME });
    expect((await list()).decks).toEqual([]);
  });
});

describe("reviewing", () => {
  const answer = async (item: Awaited<ReturnType<typeof review>>[number], a: "again" | "hard" | "good" | "easy", caller?: Caller) =>
    run("flashcards.review.answer.v1", { deck: item.deck, card: item.card.id, answer: a, reps: item.card.plan.reps }, caller);
  const first = async () => { const [item] = await review(); if (!item) throw new Error("nothing to review"); return item; };

  it("shows 10 new cards a day from each deck, or what the setting says", async () => {
    await add("A", 25); await add("B", 4);
    expect(await list()).toMatchObject({ ready: 14, next: "10 cards tomorrow" });
    expect(await review()).toHaveLength(14);
    for (const item of await review("A")) await answer(item, "easy");
    expect(await list()).toMatchObject({ ready: 4 });
    expect((await list()).decks[0]).toMatchObject({ ready: 0, newWaiting: 15, next: "10 cards tomorrow" });
    const three = { settings: { newPerDay: 3 } };
    expect((await run("flashcards.review.list.v1", { deck: "B" }, three)).cards).toHaveLength(3);
    host.clock.advance(DAY);
    expect((await list()).decks[0]?.ready).toBe(10);
  });
  it("learns more on the day it is asked for", async () => {
    await add("A", 25);
    for (const item of await review()) await answer(item, "easy");
    expect((await run("flashcards.review.more.v1", { deck: "A" })).deck).toMatchObject({ ready: 10, newWaiting: 5 });
    for (const item of await review()) await answer(item, "easy");
    expect((await run("flashcards.review.more.v1", { deck: "A" })).deck).toMatchObject({ ready: 5, newWaiting: 0 });
    await expect(run("flashcards.review.more.v1", { deck: "A" })).rejects.toThrow("There are no more new cards in A.");
  });
  it("a card answered Again is back in a minute, a known one on its day", async () => {
    await add("A", 1);
    await answer(await first(), "again");
    expect(await list()).toMatchObject({ ready: 0, next: "1 card in 1 min", changesAt: START + 60_000 });
    host.clock.advance(61_000);
    await answer(await first(), "good");
    host.clock.advance(11 * 60_000);
    await answer(await first(), "good");
    expect(await list()).toMatchObject({ ready: 0, next: "1 card tomorrow", changesAt: new Date(2026, 11, 25).getTime() });
    host.clock.set(new Date(2026, 11, 25, 0, 1));
    expect(await list()).toMatchObject({ ready: 1 });
  });
  it("after a month away everything waits once", async () => {
    await add("A", 5);
    for (const item of await review()) await answer(item, "easy");
    host.clock.advance(31 * DAY);
    expect(await list()).toMatchObject({ ready: 5 });
    for (const item of await review()) await answer(item, "good");
    expect((await list()).ready).toBe(0);
  });
  it("undo puts the card and the day's count back", async () => {
    await add("A", 25);
    const item = await first();
    const { card } = await answer(item, "easy");
    expect((await list()).ready).toBe(9);
    const undo = { deck: item.deck, card: item.card.id, before: item.card.plan, after: card.plan };
    expect((await run("flashcards.review.undo.v1", undo)).card).toEqual(item.card);
    expect((await list()).ready).toBe(10);
    await expect(run("flashcards.review.undo.v1", undo)).rejects.toThrow("That card changed since, so it was left as it is.");
  });
  it("tells how much was answered on each of the last 7 days, and in which decks, but never how it went", async () => {
    const at0 = async () => (await run("flashcards.answered.v1", {})).days;
    expect((await at0()).map((d) => d.answers)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    await add("A", 3); await add("B", 1);
    const [item] = await review("A");
    if (!item) throw new Error("nothing to review in A");
    const { card } = await answer(item, "again");
    for (const other of (await review("B")).slice(0, 1)) await answer(other, "easy");
    expect((await at0())[0]).toMatchObject({ date: "2026-12-24", answers: 2, decks: [{ name: "A", answers: 1 }, { name: "B", answers: 1 }] });
    await run("flashcards.review.undo.v1", { deck: item.deck, card: item.card.id, before: item.card.plan, after: card.plan });
    expect((await at0())[0]).toMatchObject({ answers: 1, decks: [{ name: "B" }] });
    host.clock.advance(3 * DAY);
    expect((await at0()).map((d) => d.answers)).toEqual([0, 0, 0, 1, 0, 0, 0]);
    host.clock.advance(4 * DAY);
    expect((await at0()).every((d) => d.answers === 0)).toBe(true);
  });
  it("two windows do not answer the same card twice", async () => {
    await add("A", 1);
    const item = await first();
    await answer(item, "good");
    await expect(answer(item, "good")).rejects.toThrow("That card was answered somewhere else just now.");
  });
  it("only the person answers: agents, tasks and other apps are refused", async () => {
    await add("A", 2);
    const item = await first();
    const refused: Caller[] = [{ actor: { kind: "agent", appId: "dev.mini.agent", runId: "r1" } }, { actor: { kind: "external", agentId: "x", name: "X" } }, { actor: { kind: "app", appId: "dev.mini.agent" } }, { actor: { kind: "user" }, task: "r1" }] as Caller[];
    for (const caller of refused) {
      await expect(answer(item, "easy", caller)).rejects.toMatchObject({ code: "forbidden", message: "Only the person learning the cards can do this, in Flashcards." });
      await expect(run("flashcards.review.undo.v1", { deck: item.deck, card: item.card.id, before: item.card.plan, after: item.card.plan }, caller)).rejects.toThrow("Only the person");
      await expect(run("flashcards.cards.restore.v1", { deck: item.deck, cards: [item.card] }, caller)).rejects.toThrow("Only the person");
    }
    expect((await review())[0]).toEqual(item);
    await answer(item, "good", { actor: { kind: "app", appId: "dev.mini.flashcards" } });
  });
  it("refuses an answer that is none", async () => {
    await add("A", 1);
    const item = await first();
    await expect(host.run(worker, "flashcards.review.answer.v1", { deck: item.deck, card: item.card.id, answer: "perfect", reps: 0 })).rejects.toThrow("Answer with again, hard, good, easy.");
  });
});

describe("two changes at the same moment", () => {
  it("both count, and the tally stays right", async () => {
    await add("A", 30);
    const items = await review();
    await Promise.all([
      ...items.slice(0, 5).map((i) => run("flashcards.review.answer.v1", { deck: i.deck, card: i.card.id, answer: "easy", reps: 0 })),
      add("A", 1, 100), add("A", 1, 200),
    ]);
    const { deck, cards } = await run("flashcards.deck.get.v1", { deck: "A" });
    expect(deck).toMatchObject({ cards: 32, ready: 5 });
    expect(cards.filter((c) => c.plan.k === "review")).toHaveLength(5);
  });
});

describe("what is due, for the Agent and the widget", () => {
  it("in words", async () => {
    expect(await run("flashcards.due.v1", {})).toMatchObject({ ready: 0, text: "There are no decks yet." });
    await add("A", 2); await add("B", 12);
    expect((await run("flashcards.due.v1", {})).text).toBe("12 cards ready to review: B 10, A 2. Next: 2 cards tomorrow.");
    expect(await run("flashcards.due.v1", { deck: "a" })).toMatchObject({ ready: 2, next: null, text: "2 cards ready to review: A 2." });
  });
  it("as a widget that Mini can draw: empty, with cards, and when all is done", async () => {
    const widget = async () => { const w = await run("flashcards.widget.due.v1", {}); expect(checkWidgetData(w)).toBeNull(); expect(w.glance?.text?.length).toBeLessThanOrEqual(24); return w; };
    expect(await widget()).toMatchObject({ kind: "empty", empty: { text: "No cards yet. Make your first deck in Flashcards." } });
    await add("A", 2); await add("B", 12);
    expect(await widget()).toMatchObject({ kind: "list", glance: { text: "12 cards" }, footer: { text: "Review 12 cards", open: { params: { review: true } } }, items: [{ title: "B", badge: "10" }, { title: "A", badge: "2" }] });
    for (const i of await review()) await run("flashcards.review.answer.v1", { deck: i.deck, card: i.card.id, answer: "easy", reps: 0 });
    expect(await widget()).toMatchObject({ kind: "empty", empty: { text: "Nothing to review now. 2 cards tomorrow." } });
  });
  it("set to one deck, it counts and starts only that one, also when others are ready", async () => {
    await add("A", 2); await add("B", 12);
    const { choices } = await run("flashcards.widget.decks.v1", {});
    expect(choices.map((c) => [c.label, c.hint])).toEqual([["A", "2 to review"], ["B", "10 to review"]]);
    const deck = choices[0]?.value ?? "", one = async (id: string) => { const w = await run("flashcards.widget.due.v1", { deck: id }); expect(checkWidgetData(w)).toBeNull(); return w; };
    expect(await one(deck)).toMatchObject({ value: 2, chosen: { text: "A" }, items: [{ title: "A", subtitle: "2 cards in the deck" }], footer: { text: "Review 2 cards", open: { params: { review: true, deck } } } });
    for (const i of await review()) if (i.deck === deck) await run("flashcards.review.answer.v1", { deck, card: i.card.id, answer: "easy", reps: 0 });
    expect(await one(deck)).toMatchObject({ kind: "empty", chosen: { text: "A" }, glance: { text: "Nothing to review" } });
    expect(await one("nope")).toMatchObject({ value: 10, chosen: { gone: "deck" } });
  });
  it("the gallery's preview is one Mini can draw", () => { for (const w of manifest.widgets) expect(checkWidgetData(w.preview)).toBeNull(); });
  it("junk in storage is skipped", async () => {
    host.kv.set("deck:x", "?"); host.kv.set("deck:y", { id: "y", name: "Y", chunks: [[1, 3]], total: 3, fresh: 3 }); host.kv.set("cards:y:1", null);
    expect((await list()).decks).toHaveLength(1);
    expect((await run("flashcards.deck.get.v1", { deck: "Y" })).cards).toEqual([]);
    expect(await review()).toEqual([]);
  });
});

describe("on Notes' shelf", () => {
  const shelf = async (input = {}) => { const r = await run("flashcards.kept.list.v1", input); expect(parseKeptList(JSON.parse(JSON.stringify(r)))).toEqual(r); return r; };
  it("lists the decks, the one used last first, and never a card", async () => {
    expect(await shelf()).toEqual({ sources: [{ id: "decks", label: "Flashcard decks", icon: "layers", count: 0 }], items: [], total: 0 });
    await add("Spanish", 1); host.clock.advance(1000); await add("French", 12);
    const { items } = await shelf();
    expect(items).toMatchObject([{ title: "French", snippet: "12 cards, 10 to review" }, { title: "Spanish", snippet: "1 card, 1 to review" }]);
    expect(items[0]?.open).toEqual({ view: "main", params: { deck: items[0]?.id } });
    expect(JSON.stringify(items)).not.toContain("front 1");
    expect((await shelf({ query: "span" })).items.map((i) => i.title)).toEqual(["Spanish"]);
    expect(await shelf({ limit: 1 })).toMatchObject({ total: 2, nextCursor: "1" });
    expect((await shelf({ limit: 1, cursor: "1" })).items.map((i) => i.title)).toEqual(["Spanish"]);
    expect((await shelf({ source: "cards" })).items).toEqual([]);
    await expect(run("flashcards.kept.list.v1", { limit: 101 })).rejects.toThrow("limit must be");
  });
  it("says which deck was used last", async () => {
    expect((await list()).latest).toBeNull();
    const a = await add("B", 1); host.clock.advance(1000); const b = await add("A", 1);
    expect((await list()).latest).toBe(b.deck.id);
    host.clock.advance(1000); await add("B", 1, 5);
    expect((await list()).latest).toBe(a.deck.id);
  });
});

describe("cards read from a note", () => {
  const read = (text: string, title = "") => run("flashcards.cards.read.v1", { text, title });
  it("takes the lines with two sides, whatever marks the note puts before them, and adds nothing", async () => {
    const got = await read("Spanish words\n\n## Food\n- [ ] el pan - bread\n* la leche – milk\n1. el agua - water\n---\nAsk Ana about these.", "Spanish words");
    expect(got).toEqual({ deck: "Spanish words", count: 3, left: 1, cards: [{ front: "el pan", back: "bread" }, { front: "la leche", back: "milk" }, { front: "el agua", back: "water" }] });
    expect(kvWrites()).toEqual([]);
    expect((await read("Trip: Rome\nCapital: Rome\nRiver: Tiber", "Trip: Rome")).cards).toHaveLength(2);
  });
  it("finds no cards in a page of prose, and at most what one press adds", async () => {
    expect(await read("Notes\nWe met on Monday.\nTodo: call Ann.\nThe plan is fine.\nIt rained.", "Notes")).toMatchObject({ count: 0, left: 4 });
    expect(await read(pairs(230).map((p) => `${p.front} - ${p.back}`).join("\n"))).toMatchObject({ count: 200, left: 30, deck: "My cards" });
  });
  it("names a deck that fits, and never one that others would get", async () => {
    expect((await read("a - b", `${"word ".repeat(20)}`)).deck.length).toBeLessThanOrEqual(60);
    const shared = await add("Spanish", 1);
    await run("flashcards.team.link.v1", { name: "Spanish", place: "w:1", where: "Studio", id: "abc123", deck: shared.deck.id });
    expect((await read("a - b", "spanish")).deck).toBe("spanish (mine)");
  });
});

describe("flashcards.linked.items.v1", () => {
  const PERSON = { kind: "app", appId: "dev.mini.platform" } as const, AT = { account: "acc", org: "org", workspace: "w1" }, ROOM = "collab/v1/t/w:acc/org/w1/decks";
  const ask = (input: Actions["flashcards.linked.items.v1"]["input"], actor: object = PERSON, context: object = host.ctx.context) => worker["flashcards.linked.items.v1"](input, { ...host.ctx, actor, task: undefined, context } as never);
  const put = (id: string, value: unknown, more: object = {}) => { host.kv.set(`${ROOM}/meta`, { seq: 1 }); host.kv.set(`${ROOM}/e/${id}`, { value, seq: 1, by: "asha", at: 1, ...more }); };
  const FOOD = { name: "Spanish: food", from: "asha", who: "Asha", cards: 12 }, ROW = { key: "asha0001", title: "Spanish: food", kind: "Deck", detail: "12 cards, shared with the team" };

  it("names decks by their key or by words, and never what is on a card", async () => {
    const { deck: { id } } = await add("Spanish", 2);
    await add("Anatomy", 1);
    const row = { key: `mine:${id}`, title: "Spanish", kind: "Deck", detail: "2 cards" };
    expect(await ask({ keys: [`mine:${id}`, id, "mine:gone"] })).toEqual({ items: [row] });
    expect(await ask({ query: "spanish" }, { kind: "agent" })).toEqual({ items: [row] });
    expect(await ask({ query: "front" })).toEqual({ items: [] });
    await run("flashcards.deck.delete.v1", { deck: id });
    expect(await ask({ keys: [`mine:${id}`] })).toEqual({ items: [] });
  });
  it("names a deck that the team shares where it is asked, until the person's access is taken away", async () => {
    put("d:asha0001", FOOD); put("d:asha0002", { ...FOOD, name: "Spanish, old" }, { tomb: true }); put("r:asha0001", { name: "Spanish: food", from: "asha", who: "Asha", at: 1 });
    expect(await ask({ keys: ["asha0001", "asha0002", "mine:asha0001", "r:asha0001"] }, PERSON, AT)).toEqual({ items: [ROW] });
    expect(await ask({ query: "spanish" }, PERSON, AT)).toEqual({ items: [ROW] });
    for (const elsewhere of [{ workspace: "w1" }, { ...AT, workspace: "w2" }, { ...AT, project: "p1" }]) expect(await ask({ keys: ["asha0001"] }, PERSON, elsewhere)).toEqual({ items: [] });
    host.kv.set(`${ROOM}/access-removed`, true);
    expect(await ask({ keys: ["asha0001"] }, PERSON, AT)).toEqual({ items: [] });
  });
  it("tells an assistant of none that a team shares, by words or by its key", async () => {
    const { deck: { id } } = await add("Spanish", 1);
    put("d:asha0001", FOOD);
    for (const [actor, more] of [[{ kind: "agent" }, {}], [{ kind: "external", agentId: "a", name: "x" }, {}], [{ kind: "agent" }, { unattended: true }], [PERSON, { unattended: true }]] as const) {
      expect((await ask({ query: "spanish", ...more }, actor, AT)).items.map((i) => i.key)).toEqual([`mine:${id}`]);
      expect(await ask({ keys: ["asha0001"], ...more }, actor, AT)).toEqual({ items: [] });
    }
  });
  it("finds one that the person has too once, as theirs", async () => {
    put("d:asha0001", FOOD);
    const { deck } = await run("flashcards.team.link.v1", { name: "Spanish: food", place: "w:acc/org/w1", where: "Studio", id: "asha0001" });
    expect((await ask({ query: "food" }, PERSON, AT)).items.map((i) => i.key)).toEqual([`mine:${deck.id}`]);
    expect(await ask({ keys: ["asha0001"] }, PERSON, AT)).toEqual({ items: [ROW] });
  });
  it("refuses another app", async () => { await expect(ask({ query: "a" }, { kind: "app", appId: "dev.acme.spy" })).rejects.toMatchObject({ code: "forbidden" }); });
});

it("a day to know a deck by answers with a way back, and an agent cannot say where a card is from", async () => {
  await add("Exam", 40);
  const set = await run("flashcards.deck.day.v1", { deck: "exam", day: "2026-12-25" });
  expect(set).toMatchObject({ day: "2026-12-25", perDay: 20, undo: { input: { day: "", expected: "2026-12-25" } } });
  expect((await list()).decks[0]).toMatchObject({ ready: 20, own: { fresh: 40, begun: 0 } });
  await run("flashcards.deck.day.v1", { deck: "exam", day: "2026-12-31" });
  await expect(host.run(worker, "flashcards.deck.day.v1", set.undo?.input)).rejects.toThrow("changed since");
  expect((await run("flashcards.deck.day.v1", { deck: "exam", day: "" })).perDay).toBe(10);
  expect((await list()).decks[0]).not.toHaveProperty("own");
  await run("flashcards.cards.add.v1", { deck: "Cells", front: "a", back: "b", source: { kind: "note", id: "n1" } }, { actor: { kind: "agent", appId: "dev.mini.agent" } } as never);
  expect((await run("flashcards.deck.get.v1", { deck: "Cells" })).cards[0]).not.toHaveProperty("source");
});

it("cuts what is too long between two emoji, not through one", async () => {
  const half = /\p{Cs}/u, name = `${"a".repeat(54)}${"🎉".repeat(40)}.csv`;
  const r = await run("flashcards.import.v1", { name, deck: "D", cards: pairs(1) });
  expect(r.undo?.title).not.toMatch(half);
  expect((await run("flashcards.import.last.v1", {})).last?.name).not.toMatch(half);
  // A box that takes no more than 60 characters can hand over half of the last one.
  await run("flashcards.deck.rename.v1", { deck: "D", name: `${"a".repeat(59)}🎉`.slice(0, 60) });
  expect((await list()).decks[0]?.name).toBe("a".repeat(59));
});

describe("asking for something that is gone", () => {
  /** The code a caller gets: one that Mini does not know reads as a fault of the app (docs/dev/CONVENTIONS.md). */
  const code = (action: keyof Actions & string, input: object) => host.run(worker, action, input, { actor: { kind: "agent", runId: "r", appId: "dev.mini.agent" } }).then(() => "none", (e: { code?: string }) => e.code);
  it("says so for a deck, and makes none under its id", async () => {
    const { deck } = await add("German", 2);
    await run("flashcards.deck.delete.v1", { deck: deck.id });
    expect(await code("flashcards.deck.get.v1", { deck: deck.id })).toBe("not_found");
    expect(await code("flashcards.due.v1", { deck: deck.id })).toBe("not_found");
    expect(await code("flashcards.cards.add.v1", { deck: deck.id, front: "a", back: "b" })).toBe("not_found");
    expect((await list()).decks).toEqual([]);
  });
  it("says so for cards that waited to be checked", async () => {
    expect(await code("flashcards.suggested.get.v1", { id: "nothing" })).toBe("not_found");
    expect(await code("flashcards.suggested.dismiss.v1", { id: "nothing" })).toBe("not_found");
  });
});
