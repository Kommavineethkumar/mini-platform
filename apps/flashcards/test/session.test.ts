import { describe, expect, it } from "vitest";
import type { Card } from "../src/decks";
import { type Answer, answered, NEW_PLAN, type Plan } from "../src/schedule";
import { back, begin, beginAll, change, type Item, progress, shuffled, type Sitting, step, stepOn, summary } from "../src/session";

const now = { ms: 1_750_000_000_000, day: 20_000 };
const card = (id: string, front: string, answer: string, plan: Partial<Plan> = {}): Card => ({ id, front, back: answer, plan: { ...NEW_PLAN, ...plan } });
const item = (c: Card, deck = "d"): Item => ({ deck, deckName: deck, card: c });
const due = (id: string, day: number) => item(card(id, id, `${id} back`, { k: "review", ivl: 5, due: day, reps: 2 }));
const fresh = (n: number) => Array.from({ length: n }, (_, i) => item(card(`1-${i + 1}`, `f${i + 1}`, `b${i + 1}`)));
const shown = (s: Sitting) => s.queue[0]?.card.front;
const answer = (s: Sitting, a: Answer, ms = now.ms): Sitting => { const c = s.queue[0]?.card; return c ? step(s, a, { ...c, plan: answered(c.plan, a, c.id, { ...now, ms }) }, ms) : s; };

describe("the order of a sitting", () => {
  it("cards being learned first, then the longest waiting, then new ones as they were added", () => {
    const learning = item(card("1-9", "learning", "x", { k: "learn", due: now.ms - 5 }));
    expect(begin([...fresh(2), due("2-1", 19_999), due("2-2", 19_970), learning]).queue.map((i) => i.card.front)).toEqual(["learning", "2-2", "2-1", "f1", "f2"]);
  });
  it("a card and its other way round are kept apart", () => {
    const both = [item(card("1-1", "cat", "gato")), item(card("1-2", "gato", "cat")), item(card("1-3", "dog", "perro")), item(card("1-4", "perro", "dog"))];
    expect(begin(both).queue.map((i) => i.card.front)).toEqual(["cat", "dog", "gato", "perro"]);
  });
});

describe("going through all cards", () => {
  it("shows each once in the order given, and one that was not known again, without touching a plan", () => {
    const items = [due("9-9", 30_000), ...fresh(2)];
    let s = stepOn(beginAll(items), false);
    expect(s.queue.map((i) => i.card.front)).toEqual(["f1", "f2", "9-9"]);
    s = stepOn(stepOn(stepOn(s, true), true), true);
    expect(s.queue).toEqual([]);
    expect(summary(s)).toMatchObject({ reviewed: 3, hard: [items[0]] });
    expect(back(s).queue).toEqual([items[0]]);
  });
  it("mixes them, and loses none", () => {
    const list = Array.from({ length: 50 }, (_, i) => i), mixed = shuffled(list, () => 0.3);
    expect(mixed).not.toEqual(list);
    expect([...mixed].sort((a, b) => a - b)).toEqual(list);
  });
});

describe("answering", () => {
  it("a card answered Again comes back after the others, in the same sitting, until it is known", () => {
    let s = begin([due("1-1", 19_990), due("1-2", 19_991), due("1-3", 19_992)]);
    s = answer(s, "again");
    expect(s.queue.map((i) => i.card.front)).toEqual(["1-2", "1-3", "1-1"]);
    s = answer(answer(s, "good"), "easy");
    expect(shown(s)).toBe("1-1");
    s = answer(s, "good");
    expect(s.queue).toEqual([]);
    expect(summary(s)).toMatchObject({ reviewed: 3, hard: [{ card: { id: "1-1" } }] });
  });
  it("one whose minutes are over comes before the cards that wait", () => {
    let s = answer(begin([due("1-1", 19_990), due("1-2", 19_991), due("1-3", 19_992), due("1-4", 19_993)]), "again");
    s = answer(s, "good", now.ms + 11 * 60_000);
    expect(shown(s)).toBe("1-1");
  });
  it("counts the cards seen, and those to see again", () => {
    let s = begin(fresh(3));
    expect(progress(s)).toEqual({ at: 1, total: 3, again: 0, part: 0 });
    s = answer(s, "good");
    expect(progress(s)).toMatchObject({ at: 2, total: 3, again: 1 });
    s = answer(answer(s, "easy"), "easy");
    expect(progress(s)).toMatchObject({ at: 3, total: 3, again: 1 });
    expect(progress(answer(s, "good"))).toEqual({ at: 3, total: 3, again: 0, part: 1 });
  });
  it("the bar never goes back", () => {
    let s = begin(fresh(6)), before = 0, n = 0;
    while (s.queue.length && n++ < 60) { s = answer(s, n % 3 === 0 ? "again" : "good"); const { part } = progress(s); expect(part).toBeGreaterThanOrEqual(before); before = part; }
    expect(before).toBe(1);
  });
});

describe("undo", () => {
  it("goes back answer by answer to the start", () => {
    const start = begin([due("1-1", 19_990), ...fresh(2)]);
    let s = start;
    for (const a of ["again", "good", "easy", "good"] as const) s = answer(s, a);
    for (let i = 0; i < 4; i++) s = back(s);
    expect(s).toEqual(start);
    expect(back(s)).toBe(s);
  });
  it("brings an edited card back with its new words, and a paused one not at all", () => {
    let s = answer(begin(fresh(3)), "easy");
    const two = s.queue[0]?.card;
    s = change(s, two ? { ...two, back: "better" } : null);
    expect(back(s).queue.map((i) => i.card.back)).toEqual(["b1", "better", "b3"]);
    s = change(s, null);
    expect(shown(s)).toBe("f3");
    expect(progress(s)).toMatchObject({ at: 2, total: 2 });
    expect(back(s).queue.map((i) => i.card.front)).toEqual(["f1", "f3"]);
  });
});
