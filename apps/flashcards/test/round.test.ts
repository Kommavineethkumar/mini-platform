import { describe, expect, it } from "vitest";
import { answered, answerEntry, deckOfOwn, deckOfRound, type Entry, hadIt, leader, mine, nextFor, ownKey, type Question, questionEntry, questions, ROUND, ROUND_MAX, type Round, roundKey, roundProblem, tableOf } from "../src/round";

const pairs = (text: string) => text.split(",").map((p) => { const [front = "", back = ""] = p.split("="); return { front, back }; });
const TAG = "tag000001";
/** The same numbers every time. */
const dice = (seed: number) => () => { seed = (seed * 48271) % 2147483647; return seed / 2147483647; };

describe("the cards of a round", () => {
  it("each come with their own answer among three others of the deck", () => {
    const deck = Array.from({ length: 30 }, (_, i) => ({ front: `f${i}`, back: `b${i}` }));
    for (let seed = 1; seed < 40; seed++) {
      const list = questions(deck, TAG, dice(seed));
      expect(list).toHaveLength(ROUND_MAX); expect(new Set(list.map((q) => q.front)).size).toBe(ROUND_MAX);
      for (const [n, q] of list.entries()) {
        expect(new Set(q.choices).size).toBe(4); expect(q.choices[q.right]).toBe(q.front.replace("f", "b")); expect(roundProblem(questionEntry(n), q)).toBeNull();
      }
    }
  });
  it("never offer a second right answer as a wrong one, nor the question itself", () => {
    const deck = pairs("bank=la orilla,bank=el banco,Bank=la banca,uno=one,dos=two,one=uno,three=tres,four=cuatro");
    for (let seed = 1; seed < 60; seed++) for (const q of questions(deck, TAG, dice(seed))) {
      if (q.front.toLowerCase() === "bank") expect(q.choices.filter((c) => /orilla|banco|banca/.test(c))).toHaveLength(1);
      expect(q.choices).not.toContain(q.front);
    }
  });
  it("need four different answers, and leave out what is too long to choose from", () => {
    expect(questions(pairs("a=1,b=2,c=3"), TAG)).toEqual([]);
    expect(questions(pairs("a=yes,b=no,c=Yes,d=no,e=YES"), TAG)).toEqual([]);
    expect(questions([...pairs("a=1,b=2,c=3"), { front: "d", back: "x".repeat(400) }], TAG)).toEqual([]);
    expect(questions(pairs("a=1,b=2,c=3,d=4"), TAG)).toHaveLength(4);
  });
  it("offer answers of about the same length", () => {
    const long = Array.from({ length: 9 }, (_, i) => ({ front: `l${i}`, back: `${"word ".repeat(12)}${i}` })), short = Array.from({ length: 9 }, (_, i) => ({ front: `s${i}`, back: `w${i}` }));
    for (const q of questions([...long, ...short], TAG, dice(7))) expect(new Set(q.choices.map((c) => c.length > 20)).size).toBe(1);
  });
});

const round = (more: Partial<Round> = {}): Round => ({ tag: TAG, name: "Spanish", from: "asha", who: "Asha", cards: 2, n: 0, shown: false, over: false, ...more });
const q = (n: number): Question => ({ tag: TAG, front: `f${n}`, choices: ["a", "b", "c", "d"], right: n });
const base = (): Entry[] => [{ id: ROUND, value: round(), by: "asha" }, { id: questionEntry(0), value: q(0), by: "asha" }, { id: questionEntry(1), value: q(1), by: "asha" }];
const picked = (n: number, by: string, pick: number, tag = TAG): Entry => ({ id: answerEntry(n, by), value: { tag, pick }, by });

describe("a round in its room", () => {
  it("is there once all its cards are", () => {
    expect(tableOf([])).toBeUndefined(); expect(tableOf(base().slice(0, 2))).toBeUndefined(); expect(tableOf(base())?.questions).toHaveLength(2);
  });
  it("counts an answer only for who wrote it, and only for this round", () => {
    const t = tableOf([...base(), picked(0, "ben", 0), picked(0, "cy", 0, "older0001"), { ...picked(0, "dee", 1), by: "ben" }]);
    expect([...(t?.picks[0] ?? [])]).toEqual([["ben", 0]]);
  });
  it("tells how many had a card from three answers on, and nothing before", () => {
    const at = (...picks: number[]) => { const t = tableOf([...base(), ...picks.map((p, i) => picked(0, `p${i}`, p))]); return t && hadIt(t, 0); };
    expect(at(0)).toBe(""); expect(at(0, 1)).toBe(""); expect(at(0, 1, 0)).toBe("2 of 3 had it."); expect(at(0, 0, 0)).toBe("Everyone had it."); expect(at(1, 1, 2)).toBe("Nobody had it.");
  });
  it("tells a person their own, for the cards they answered", () => {
    const t = tableOf([...base(), picked(0, "ben", 0), picked(1, "ben", 0), picked(1, "cy", 1)]);
    if (!t) throw new Error("no round");
    expect(mine(t, "ben")).toEqual({ answered: 2, had: 1, missed: [{ front: "f1", back: "b" }], few: [] }); expect(mine(t, "cy")).toMatchObject({ answered: 1, had: 1 }); expect(mine(t, "dee").answered).toBe(0);
  });
  it("names the cards a person had and most others did not, from three answers on", () => {
    const few = (...picks: number[]) => { const t = tableOf([{ id: ROUND, value: round(), by: "asha" }, { id: questionEntry(0), value: { ...q(0), card: "card00" }, by: "asha" }, { id: questionEntry(1), value: q(1), by: "asha" }, ...picks.map((p, i) => picked(0, `p${i}`, p))]); return t && mine(t, "p0").few; };
    expect(few(0, 1)).toEqual([]); expect(few(0, 1, 1)).toEqual([{ front: "f0", back: "a", card: "card00" }]); expect(few(0, 0, 1, 1)).toEqual([]); expect(few(1, 1, 1)).toEqual([]);
  });
  it("in one's own time, goes on from the first card a person has not answered", () => {
    const t = tableOf([...base(), picked(0, "ben", 1), picked(1, "cy", 0), picked(0, "dee", 0), picked(1, "dee", 0)]);
    if (!t) throw new Error("no round");
    expect(nextFor(t, "asha")).toBe(0); expect(nextFor(t, "ben")).toBe(1); expect(nextFor(t, "cy")).toBe(0); expect(nextFor(t, "dee")).toBe(2); expect(answered(t)).toBe(3);
    expect(deckOfOwn(ownKey("abc123"))).toBe("abc123"); expect(deckOfOwn(roundKey("abc123"))).toBeUndefined(); expect(deckOfRound(ownKey("abc123"))).toBeUndefined();
  });
  it("carries which card of the shared deck each one is", () => {
    const shared = pairs("a=1,b=2,c=3,d=4").map((c, i) => ({ ...c, shared: { id: `card0${i}` } }));
    for (const x of questions(shared, TAG)) { expect(shared.find((c) => c.shared.id === x.card)?.front).toBe(x.front); expect(roundProblem("q:0", x)).toBeNull(); }
    expect(roundProblem("q:0", { ...q(0), card: "No!" })).not.toBeNull();
  });
  it("is led by who started it, and by one who is there when they left", () => {
    expect(leader(round(), ["ben", "asha"])).toBe("asha"); expect(leader(round(), ["cy", "ben"])).toBe("ben"); expect(leader(round(), [])).toBeUndefined();
  });
  it("lets in only what belongs to it", () => {
    for (const [id, v] of [[ROUND, round({ n: 2 })], [ROUND, round({ cards: 11 })], [ROUND, round({ who: "" })], ["q:10", q(0)], ["q:0", { ...q(0), right: 4 }], ["q:0", { ...q(0), choices: ["a"] }], ["a:0:ben", { tag: TAG, pick: 4 }], ["x", { tag: TAG }], ["a:0:ben", { pick: 1 }]] as const) expect(roundProblem(id, v), id).not.toBeNull();
    expect(roundProblem(ROUND, round({ n: -1 }))).toBeNull(); expect(roundProblem("a:0:ben", { tag: TAG, pick: 3 })).toBeNull();
  });
});
