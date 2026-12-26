// What is kept of each day, and what the Progress page makes of it.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { dayOf } from "../src/days";
import { at, cleanDeck, type Deck, newDeck } from "../src/decks";
import { dayAnswered, HISTORY_DAYS, readHistory, record, runOf, standing, together, writeHistory } from "../src/progress";
import { answered, ANSWERS, NEW_PLAN, type Plan } from "../src/schedule";
import worker, { type Actions } from "../src/worker";

const START = new Date(2026, 11, 24, 10).getTime(), DAY = 86_400_000, TODAY = dayOf(START);
const known = (over: Partial<Plan> = {}): Plan => ({ k: "review", step: 0, due: TODAY, ivl: 10, ease: 2.5, reps: 4, lapses: 0, ...over });
const day = (answers: number, begun = 0, came = 0, kept = 0) => ({ answers, begun, came, kept });

describe("what is kept", () => {
  it("is read as it was written, a few characters a day", () => {
    const h = { since: TODAY, days: new Map([[TODAY - 3, day(12)], [TODAY, day(40, 5, 9, 8)]]) }, text = writeHistory(h);
    expect(readHistory(text)).toEqual(h); expect(text.length).toBeLessThan(30);
  });
  it("holds the newest days and no more, however far the clock went", () => {
    const text = writeHistory({ since: 1, days: new Map(Array.from({ length: 500 }, (_, i) => [20_000 + i, day(99, 9, 60, 50)])) }), back = readHistory(text);
    expect(back?.days.size).toBe(HISTORY_DAYS); expect(back?.days.has(20_499)).toBe(true); expect(back?.days.has(20_000)).toBe(false); expect(text.length).toBeLessThan(6000);
  });
  it("leaves out what cannot be read, and an old or damaged record opens as before", () => {
    for (const odd of [undefined, null, 5, {}, "", "!!", "a b;c"]) expect(readHistory(odd)).toBeNull();
    expect([...(readHistory("fs6;??;fs1:c;fs2:0;x:;fs6:2.0.1.9")?.days ?? [])]).toEqual([[Number.parseInt("fs1", 36), day(12)], [Number.parseInt("fs6", 36), day(2, 0, 1, 1)]]);
    const old = JSON.parse(JSON.stringify(newDeck("d_1", "Old", START)));
    expect(cleanDeck(old)).toEqual(old); expect(cleanDeck({ ...old, history: { a: 1 } })).toEqual(old); expect(cleanDeck({ ...old, history: "fs6;fs6:1" })?.history).toBe("fs6;fs6:1");
  });
  it("begins with the last week, and says that only its answers are known", () => {
    const deck: Deck = { ...newDeck("d_1", "Spanish", START), answers: { [TODAY - 2]: 7, [TODAY]: 3 } };
    record(deck, TODAY, known(), false, 1);
    expect(readHistory(deck.history)).toEqual({ since: TODAY, days: new Map([[TODAY - 2, day(7)], [TODAY, day(4, 0, 1, 1)]]) });
  });
  it("is one again for several decks", () => {
    const one = { since: 10, days: new Map([[10, day(2, 1, 1, 0)]]) }, two = { since: 8, days: new Map([[9, day(1)], [10, day(3, 0, 2, 2)]]) };
    expect(together([one, null, two])).toEqual({ since: 8, days: new Map([[10, day(5, 1, 3, 2)], [9, day(1)]]) }); expect(together([null])).toBeNull();
    expect(one.days.get(10)).toEqual(day(2, 1, 1, 0));
  });
});

describe("a run of days", () => {
  const run = (...days: number[]) => runOf(new Set(days), 100);
  it("goes on until the day is over", () => {
    expect(run(98, 99, 100)).toEqual({ now: 3, longest: 3, today: true });
    expect(run(98, 99)).toEqual({ now: 2, longest: 2, today: false });
    expect(run(97, 98)).toEqual({ now: 0, longest: 2, today: false });
  });
  it("keeps the longest one, and takes no day that is still to come", () => {
    expect(run(80, 81, 82, 83, 99, 100, 101, 102)).toEqual({ now: 2, longest: 4, today: true }); expect(run()).toEqual({ now: 0, longest: 0, today: false });
  });
});

it("cards are new, being learned, known or well known, and a paused one is none of them", () => {
  const cards = [{ plan: NEW_PLAN }, { plan: known({ k: "learn" }) }, { plan: known({ ivl: 20 }) }, { plan: known({ ivl: 21 }) }, { plan: known({ ivl: 90 }), paused: true as const }];
  expect(standing(cards)).toEqual({ total: 5, fresh: 1, learning: 1, known: 1, wellKnown: 1, paused: 1 });
});

it("the day of an answer is known from the card, also just after midnight", () => {
  const late = at(new Date(2026, 11, 24, 23, 59, 30).getTime()), after = at(late.ms + 60_000);
  expect(after.day).toBe(late.day + 1);
  for (const before of [NEW_PLAN, known(), known({ k: "learn", step: 1, due: late.ms }), known({ k: "learn", step: 0, due: late.ms })]) for (const a of ANSWERS) {
    const plan = answered(before, a, "1-1", late);
    expect([before.k, a, dayAnswered(plan, late)]).toEqual([before.k, a, late.day]);
    expect([before.k, a, dayAnswered(plan, after)]).toEqual([before.k, a, late.day]);
  }
});

describe("flashcards.progress.get.v1", () => {
  let host: TestHost, restore: () => void;
  beforeEach(() => { host = createTestHost({ manifest, now: START }); restore = host.clock.install(); });
  afterEach(() => restore());
  const run = <K extends keyof Actions & string>(action: K, input: Actions[K]["input"], caller?: Parameters<TestHost["run"]>[3]) => host.run<Actions[K]["output"]>(worker, action, input, caller);
  const get = (deck?: string) => run("flashcards.progress.get.v1", deck ? { deck } : {});
  const add = async (deck: string, n: number) => (await run("flashcards.cards.add.v1", { deck, cards: Array.from({ length: n }, (_, i) => ({ front: `${deck} ${i}`, back: "back" })) })).deck.id;
  const answer = async (deck: string, how: Actions["flashcards.review.answer.v1"]["input"]["answer"]) => {
    const [item] = (await run("flashcards.review.list.v1", { deck })).cards;
    if (!item) throw new Error("no card is ready");
    const { card } = await run("flashcards.review.answer.v1", { deck: item.deck, card: item.card.id, answer: how, reps: item.card.plan.reps });
    return { deck: item.deck, card: card.id, before: item.card.plan, after: card.plan };
  };
  const stored = () => structuredClone([...host.kv].flatMap(([key, value]) => (key.startsWith("deck:") ? [value as Deck] : [])));

  it("has nothing to say of decks nobody studied, and says what comes", async () => {
    expect(await get()).toMatchObject({ days: [], run: { days: 0, longest: 0, today: false }, text: "There are no cards yet." });
    await add("Spanish", 3);
    const r = await get("Spanish");
    expect(r).toMatchObject({ deck: { name: "Spanish" }, today: "2026-12-24", ready: 3, cards: { total: 3, new: 3 }, days: [] }); expect(r).not.toHaveProperty("since");
    expect(r.ahead).toHaveLength(21); expect(r.ahead[0]).toMatchObject({ date: "2026-12-24", cards: 3 });
  });

  it("counts an answer with the card, and an undo takes back all of it", async () => {
    await add("Spanish", 3);
    const first = await answer("Spanish", "easy"), [once] = stored();
    const second = await answer("Spanish", "good");
    expect((await get()).days).toEqual([{ date: "2026-12-24", answers: 2, begun: 2, cameBack: 0, remembered: 0 }]);
    await run("flashcards.review.undo.v1", second);
    expect(stored()[0]).toMatchObject({ history: once?.history, answers: once?.answers, begun: once?.begun });
    await run("flashcards.review.undo.v1", first);
    expect(stored()[0]).not.toHaveProperty("history"); expect((await get()).days).toEqual([]);
  });

  it("tells how often known cards were remembered, and an undo takes a forgotten one back too", async () => {
    await add("Spanish", 2); await answer("Spanish", "easy"); await answer("Spanish", "easy");
    host.clock.advance(5 * DAY);
    await answer("Spanish", "good"); const forgot = await answer("Spanish", "again");
    expect(await get()).toMatchObject({ remembered: { cameBack: 2, remembered: 1, since: "2026-12-24" }, run: { days: 1, longest: 1 } });
    await run("flashcards.review.undo.v1", forgot);
    expect((await get()).remembered).toMatchObject({ cameBack: 1, remembered: 1 });
  });

  it("takes an answer from before midnight back from its own day, and leaves the new day as it is", async () => {
    await add("Spanish", 5);
    host.clock.advance(new Date(2026, 11, 24, 23, 59, 30).getTime() - START);
    const late = await answer("Spanish", "good");
    host.clock.advance(60_000);
    await answer("Spanish", "easy");
    expect((await get()).run).toEqual({ days: 2, longest: 2, today: true });
    await run("flashcards.review.undo.v1", late);
    expect(await get()).toMatchObject({ days: [{ date: "2026-12-25", answers: 1, begun: 1 }], run: { days: 1 } });
    expect((await run("flashcards.answered.v1", {})).days.slice(0, 2).map((d) => d.answers)).toEqual([1, 0]);
    expect(stored()[0]?.begun).toMatchObject({ count: 1 });
  });

  it("keeps the days of a deck that is deleted, also when it is gone for good, and gives them back with it", async () => {
    const spanish = await add("Spanish", 1); await add("Rivers", 2);
    await answer("Spanish", "easy");
    host.clock.advance(DAY); await answer("Rivers", "easy");
    expect((await get()).run.days).toBe(2);
    await run("flashcards.deck.delete.v1", { deck: spanish });
    expect(await get()).toMatchObject({ run: { days: 2 }, cards: { total: 2 } }); expect((await get("Rivers")).run.days).toBe(1);
    await run("flashcards.deck.restore.v1", { deck: spanish });
    expect(await get()).toMatchObject({ run: { days: 2 }, cards: { total: 3 } }); expect((await get("Spanish")).days).toHaveLength(1);
    await run("flashcards.deck.delete.v1", { deck: spanish });
    host.clock.advance(31 * DAY);
    // Deleting another deck clears away what is too old to be restored.
    await run("flashcards.deck.delete.v1", { deck: await add("Other", 1) });
    await expect(run("flashcards.deck.restore.v1", { deck: spanish })).rejects.toThrow("cannot be brought back");
    expect((await get()).days.map((d) => [d.date, d.answers])).toEqual([["2026-12-24", 1], ["2026-12-25", 1]]);
  });

  it("stays with a deck that is shared and then is not, and nothing of it is sent", async () => {
    const deck = await add("Spanish", 2); await answer("Spanish", "easy");
    await run("flashcards.team.link.v1", { deck, name: "Spanish", place: "w:1", where: "Studio", id: "abc123" });
    const sent = await run("flashcards.team.sync.v1", { deck, id: "abc123", cards: [], all: { ids: [], name: "Spanish" }, write: true });
    expect(sent.set).toHaveLength(2); expect(JSON.stringify(sent)).not.toMatch(/history|answers/);
    await answer("Spanish", "easy"); await run("flashcards.team.unlink.v1", { deck });
    expect((await get("Spanish")).days).toMatchObject([{ answers: 2, begun: 2 }]);
    expect(JSON.stringify(await run("flashcards.decks.list.v1", {}))).not.toContain("history");
  });

  it("names the cards that keep being forgotten, the worst first, and not the paused ones", async () => {
    const cards = [2, 3, 7, 5].map((lapses, i) => ({ front: `card ${i}`, back: "back", plan: known({ lapses }), ...(i === 3 ? { paused: true } : {}) }));
    await run("flashcards.import.v1", { deck: "Spanish", cards });
    expect((await get()).forgotten).toMatchObject({ total: 2, cards: [{ front: "card 2", times: 7, deckName: "Spanish" }, { front: "card 1", times: 3 }] });
  });

  it("may be asked by an agent, and only reads", async () => {
    await add("Spanish", 2); await answer("Spanish", "easy"); host.calls.length = 0;
    const r = await run("flashcards.progress.get.v1", {}, { actor: { kind: "agent" } } as Parameters<TestHost["run"]>[3]);
    expect(r.text).toBe("1 day in a row, longest 1. 2 cards: 1 new, 0 being learned, 1 known, 0 well known.");
    expect(host.calls.every((c) => c.op.startsWith("get"))).toBe(true);
    const action = manifest.actions.find((a) => a.id === "flashcards.progress.get.v1");
    expect(action?.sideEffect).toBe("none"); expect(Object.keys(r).filter((k) => !(k in (action?.output.properties ?? {})))).toEqual([]);
    expect(manifest.launcher.commands.find((c) => c.id === "progress")).toMatchObject({ mode: "open", view: "main", input: { progress: true } });
  });
});
