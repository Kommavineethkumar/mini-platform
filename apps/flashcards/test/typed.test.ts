// What a person typed beside the answer of the card, and the answers a card is picked from.
import { describe, expect, it } from "vitest";
import { pickFrom } from "../src/picks";
import { apart, hinted, hintsFor, judge, suggested } from "../src/typed";

const v = (typed: string, back: string, others: { front: string; back: string }[] = [], front = "q") => { const j = judge(typed, { front, back }, others); return j.note ? `${j.verdict} ${j.note}` : j.verdict; };
const text = (bits: { text: string }[]) => bits.map((b) => b.text).join("");

describe("what was typed", () => {
  it("is right whatever its capitals, spaces and marks, and says so when only accents are off", () => {
    for (const [typed, back] of [["tokyo", "Tokyo"], ["  new   york ", "New York"], ["icecream", "ice cream"], ["dont do it", "Don’t do it!"], ["well known", "well-known"], ["dog", "the dog"], ["to run", "run"], ["1000", "1,000"], ["3,14", "3.14"], ["東京 都", "東京都"], ["perro", "perro (m.)"], ["perro m", "perro (m.)"], ["strasse", "Straße"]] as const) expect(`${typed}: ${v(typed, back)}`).toMatch(/: right/);
    expect(v("cafe", "café")).toBe("right accents");
    expect(v("CAFÉ", "café")).toBe("right");
  });
  it("forgives a slip in a long word, and none in a number, a short word or a sign that is a word", () => {
    for (const [typed, back] of [["Cannbera", "Canberra"], ["mitochondira", "mitochondria"], ["Ribosome", "Ribosomes"]] as const) expect(v(typed, back)).toBe("near");
    for (const [typed, back] of [["1945", "1944"], ["he", "she"], ["cat", "car"], ["C#", "C++"], ["5", "-5"], ["は", "ば"], ["कि", "की"]] as const) expect(`${typed} ${v(typed, back)}`).not.toMatch(/right|near/);
    expect(v("casa", "cosa")).toBe("near");
    // The answer of another card is no slip.
    const j = judge("casa", { front: "thing", back: "cosa" }, [{ front: "house", back: "casa" }]);
    expect([j.verdict, j.mixed]).toEqual(["wrong", "house"]);
  });
  it("takes one of several, a list in any order, and the answer of a card that asks the same", () => {
    expect(v("automobile", "car / automobile")).toBe("right"); expect(v("car", "car; automobile")).toBe("right"); expect(v("km", "km/h")).not.toBe("right");
    expect(v("gas, solid, liquid", "solid, liquid, gas")).toBe("near order");
    expect(v("gas\nsolid\nliquid", "solid\nliquid\ngas")).toBe("near order");
    expect(v("banco", "orilla", [{ front: "bank", back: "banco" }], "Bank")).toBe("right also");
  });
  it("is partly right with what is missing marked, and both texts stay whole", () => {
    const back = "Water boils at 100 degrees,\nand freezes at 0.", j = judge("water boils at 100 and freezes", { front: "q", back });
    expect(j.verdict).toBe("part"); expect(j.missed).toEqual(["degrees", "at", "0"]);
    expect(text(j.answer)).toBe(back); expect(text(j.typed)).toBe("water boils at 100 and freezes");
    expect(v("Delhi", "New York")).toBe("wrong"); expect(v("Tokyo or Kyoto", "Tokyo")).not.toMatch(/right|near/);
    expect(judge("nothing", { front: "q", back: "Tokyo" }).answer).toEqual([{ text: "Tokyo", is: "same" }]);
  });
  it("reads answers of marks only, long ones, and an empty one, without a fault", () => {
    expect(v("?!", "?!")).toBe("right"); expect(v("?", "!")).toBe("wrong"); expect(v("", "a")).toBe("wrong");
    const long = "lorem ipsum dolor sit ".repeat(45).trim();
    const start = performance.now(); expect(v(long.replace("dolor", "dollor"), long)).toBe("near"); expect(performance.now() - start).toBeLessThan(400);
  });
  it("suggests an answer, lower after a hint", () => {
    expect((["right", "near", "part", "wrong"] as const).map((x) => suggested(x, false))).toEqual(["good", "good", "hard", "again"]);
    expect(suggested("right", true)).toBe("hard"); expect(suggested("wrong", true)).toBe("again");
  });
  it("gives a letter more with each hint, and never the whole word", () => {
    expect(hintsFor("New York")).toBe(2); expect(hinted("New York", 1)).toBe("N·· Y···"); expect(hinted("New York", 9)).toBe("Ne· Yo··"); expect(hintsFor("a\nb")).toBe(0);
    expect(apart("abcd", "abdc", 2)).toBe(1);
  });
});

describe("the answers to pick from", () => {
  const cards = (pairs: [string, string][]) => pairs.map(([front, back], i) => ({ id: `1-${i + 1}`, front, back }));
  const pick = (all: ReturnType<typeof cards>, n = 0, seed = "s") => pickFrom(all[n] as (typeof all)[number], all, seed);
  it("are the right one and three like it, the same each time for one place in a sitting", () => {
    const all = cards([["Moon landing", "1969"], ["Wall falls", "1989"], ["Magna Carta", "1215"], ["Hastings", "1066"], ["Who wrote Hamlet?", "William Shakespeare"], ["Capital of Peru", "Lima"]]);
    const q = pick(all);
    expect(q?.choices[q.right]).toBe("1969"); expect([...(q?.choices ?? [])].sort()).toEqual(["1066", "1215", "1969", "1989"]);
    expect(new Set(q?.choices).size).toBe(4); expect(pick(all)).toEqual(q);
    expect(new Set(Array.from({ length: 20 }, (_, i) => pick(all, 0, `s${i}`)?.right)).size).toBeGreaterThan(2);
  });
  it("never hold a second right one, nor the front", () => {
    const all = cards([["bank", "banco"], ["Bank", "orilla"], ["coffee", "café"], ["cafe", "Cafe"], ["dog", "perro"], ["cat", "gato"], ["bird", "coffee"]]);
    for (let i = 0; i < 20; i++) { expect(pick(all, 0, `${i}`)?.choices).not.toContain("orilla"); const c = pick(all, 2, `${i}`)?.choices; expect(c).not.toContain("Cafe"); expect(c).not.toContain("coffee"); }
  });
  it("are of the language that is asked for, in a deck that was added both ways", () => {
    const words = [["dog", "perro"], ["cat", "gato"], ["bird", "pajaro"], ["fish", "pez"], ["horse", "caballo"]] as const;
    const all = cards(words.flatMap(([a, b]): [string, string][] => [[a, b], [b, a]]));
    for (let i = 0; i < 10; i++) for (const c of pick(all, 0, `${i}`)?.choices ?? []) expect(words.map(([, b]) => b)).toContain(c);
  });
  it("are none when the deck is too small, or the answer is a page long", () => {
    expect(pick(cards([["a", "x1"], ["b", "y1"]]))).toBeNull();
    expect(pick(cards([["a", "x".repeat(300)], ["b", "yy"], ["c", "zz"], ["d", "ww"]]))).toBeNull();
    expect(pick(cards([["a", "red"], ["b", "blue"], ["c", "green"]]))?.choices).toHaveLength(3);
  });
});
