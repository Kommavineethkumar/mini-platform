// "Where does this come from?": the match itself (core/whereFrom.ts), on text as pages, PDFs and notes have it.
import { describe, expect, it } from "vitest";
import { checkAnswer, claimsIn, indexReads, isFound, sentencesOf, whereFrom, type ReadText } from "../src/core/whereFrom";

const read = (name: string, text: string, o: Partial<ReadText> = {}): ReadText => ({ name, text, whole: true, ...o });
const TIDES = read("Tides", "A harbour keeps time by the moon. The water rises and falls twice a day, and every boat is tied with that in mind.\n\nThe spring tide in March was the highest of the year, at 6.4 metres above the harbour datum. Storm surge added a further 0.9 metres on the evening of 12 March.\n\nWe recommend raising the quay wall by one metre before the next equinox. The cost is estimated at 2.3 million over two years.");
const QUAY = read("Quay walls", "A quay wall holds back the ground and gives ships somewhere to lie alongside. Most walls built before 1960 were designed for a tide of 5.5 metres. Raising an old wall by one metre costs less than half of a new one, if the footings are sound. Engineers at Delft tested the footings in Rotterdam.");
const at = async (claim: string, reads = [TIDES, QUAY]) => whereFrom(claim, await indexReads(reads));
const shown = (p: { text: string; marks: readonly (readonly [number, number])[] } | undefined) => p?.marks.map(([a, b]) => p.text.slice(a, b));

describe("one claim", () => {
  it("finds the sentence it was put together from, and marks the words they share", async () => {
    const { passages } = await at("In March the spring tide reached 6.4 metres, the highest of the year.");
    expect(passages.map((p) => [p.from.name, p.strength, p.missing])).toEqual([["Tides", "strong", []]]);
    expect(passages[0]?.text).toBe("The spring tide in March was the highest of the year, at 6.4 metres above the harbour datum.");
    expect(shown(passages[0])).toEqual(["spring tide in March", "highest of the year", "6.4 metres"]);
  });
  it("never calls a match good when its figure is another one", async () => {
    const { passages } = await at("In March the spring tide reached 6.9 metres, the highest of the year.");
    expect(passages[0]?.strength).toBe("partly");
    expect(passages[0]?.missing).toEqual(["6.9"]);
    expect(shown(passages[0])?.join()).not.toContain("6.4");
  });
  it("knows a rounded figure for the exact one, and a year for a figure", async () => {
    const costs = read("Bill", "The reports service cost $48,213 in June 2024.");
    expect((await at("Reports cost about $48.2k in June 2024", [costs])).passages[0]?.strength).toBe("strong");
    expect((await at("Reports cost about $48.2k in June 2023", [costs])).passages[0]).toMatchObject({ strength: "partly", missing: ["2023"] });
  });
  it("does not call it good when the names are others", async () => {
    expect((await at("The footings were tested by engineers at Delft in Rotterdam.")).passages[0]?.strength).toBe("strong");
    const other = (await at("The footings were tested by engineers at Zurich in Geneva.")).passages[0];
    expect([other?.strength, other?.missing]).toEqual(["partly", ["Zurich", "Geneva"]]);
  });
  it("says nothing rather than show the least bad line", async () => {
    expect((await at("Cats sleep for most of the afternoon.")).passages).toEqual([]);
    expect((await at("The committee approved the wall in a public vote after long talks with residents.")).passages).toEqual([]);
    expect((await at("of the and")).passages).toEqual([]);
    expect((await at("   ")).passages).toEqual([]);
    expect((await at("the spring tide", [])).passages).toEqual([]);
  });
  it("takes a few selected words, a figure alone and an exact phrase", async () => {
    expect((await at("storm surge")).passages.map((p) => [p.strength, shown(p)])).toEqual([["strong", ["Storm surge"]]]);
    expect((await at("5.5")).passages.map((p) => p.from.name)).toEqual(["Quay walls"]);
    expect((await at("7.7")).passages).toEqual([]);
  });
  it("puts two sentences side by side together when each holds half", async () => {
    const { passages } = await at("The March spring tide of 6.4 metres came with a storm surge of a further 0.9 metres.");
    expect(passages[0]).toMatchObject({ strength: "strong", missing: [] });
    expect(passages[0]?.text).toContain("Storm surge added");
  });
  it("gives one passage for each of several sentences, and says for how many", async () => {
    const r = await at("Storm surge added 0.9 metres on 12 March. Nobody was hurt in the flood. Walls built before 1960 were designed for 5.5 metres.");
    expect([r.sentences, r.found, r.passages.map((p) => p.from.name)]).toEqual([3, 2, ["Tides", "Quay walls"]]);
  });
  it("shows a passage read twice once, at most three", async () => {
    expect((await at("Storm surge added a further 0.9 metres", [TIDES, { ...TIDES }])).passages).toHaveLength(1);
    const many = Array.from({ length: 6 }, (_, i) => read(`p${i}`, `The spring tide was high at gauge number ${i + 20}.`));
    expect((await at("The spring tide was high at the gauge", many)).passages).toHaveLength(3);
  });
});

describe("other languages", () => {
  it("matches Chinese and Japanese, which have no spaces", async () => {
    const zh = read("潮汐", "港口随月亮计时。三月的大潮是全年最高的，比港口基准高6.4米。我们建议在下一个春分之前把码头墙加高一米。");
    const r = await at("三月的大潮达到6.4米，是全年最高", [zh]);
    expect(r.passages[0]).toMatchObject({ strength: "strong", text: "三月的大潮是全年最高的，比港口基准高6.4米。" });
    expect((await at("猫整个下午都在睡觉", [zh])).passages).toEqual([]);
    const ja = read("港", "岸壁は地面を支えます。古い岸壁のかさ上げは新設の半分以下の費用で済みます。");
    expect((await at("古い岸壁のかさ上げは費用が半分以下", [ja])).passages[0]?.strength).toBe("strong");
  });
  it("reads past accents, and Thai, Hindi and Russian words", async () => {
    expect((await at("La marea mas alta fue en marzo", [read("Mareas", "La marea más alta del año fue en marzo.")])).passages[0]?.strength).toBe("strong");
    expect((await at("Самый высокий прилив был в марте", [read("Приливы", "В марте был самый высокий прилив года.")])).passages[0]?.strength).toBe("strong");
    expect((await at("मार्च का ज्वार सबसे ऊँचा", [read("ज्वार", "मार्च का ज्वार साल में सबसे ऊँचा था। नाव बँधी थी।")])).passages[0]?.strength).toBe("strong");
    expect((await at("น้ำขึ้นสูงสุดในเดือนมีนาคม", [read("น้ำ", "น้ำขึ้นสูงสุดของปีอยู่ในเดือนมีนาคม")])).passages[0]?.strength).toBe("strong");
  });
});

describe("sentences", () => {
  const cut = (t: string) => sentencesOf(t).map(([a, b]) => t.slice(a, b));
  it("keeps short forms, decimals and lines a PDF broke", () => {
    expect(cut("Dr. Vos met J. Smith at 6.4 m, e.g. in\nthe harbour. It rained.")).toEqual(["Dr. Vos met J. Smith at 6.4 m, e.g. in\nthe harbour.", "It rained."]);
    expect(cut("Tides\nThe moon")).toEqual(["Tides", "The moon"]);
  });
  it("cuts text that never ends, and loses none of it", () => {
    const long = "word ".repeat(1000).trim();
    expect(cut(long).every((s) => s.length <= 420)).toBe(true);
    expect(cut(long).join("").replace(/\s/g, "")).toBe(long.replace(/\s/g, ""));
    expect(cut("字".repeat(1000)).join("")).toHaveLength(1000);
  });
});

describe("a whole answer", () => {
  const ANSWER = "## What the papers say\n\nThe **spring tide** in March was the highest of the year, at `6.4` metres.[1] Storm surge added 1.4 metres on 12 March.\n\n- Raising an old wall by one metre costs [less than half](https://a.example) of a new one.\n- The mayor of Oslo opened the works.\n\nNext steps:\n\n```\nThe wall is 9 metres tall today.\n```\n\nShall I draw it for you now?\n\n## Sources\n\n- Tides and harbours, a paper about the moon";
  it("takes its sentences as a person reads them", () => {
    expect(claimsIn(ANSWER)).toEqual(["The spring tide in March was the highest of the year, at 6.4 metres.", "Storm surge added 1.4 metres on 12 March.", "Raising an old wall by one metre costs less than half of a new one.", "The mayor of Oslo opened the works."]);
    expect(claimsIn("| Port | Highest tide |\n| --- | --- |\n| Delft | 6.4 metres |")).toEqual(["Port · Highest tide", "Delft · 6.4 metres"]);
    expect(claimsIn("")).toEqual([]);
  });
  it("says which sentences, figures and names it did not find", async () => {
    const all = await checkAnswer(ANSWER, await indexReads([TIDES, QUAY]));
    expect(all.map((s) => [isFound(s), s.exact, s.missing])).toEqual([[true, true, []], [false, true, ["1.4"]], [true, false, []], [false, true, []]]);
  });
});

describe("a lot of text", () => {
  it("looks through a million characters in slices, quickly", async () => {
    const filler = Array.from({ length: 14_000 }, (_, i) => `Entry ${i} notes that station ${i % 97} logged a level of ${(i % 71) + 100} units near the ${["north", "south", "east", "west"][i % 4]} gate.`).join(" ");
    expect(filler.length).toBeGreaterThan(1_000_000);
    let pauses = 0, longest = 0, from = performance.now();
    const began = from;
    const index = await indexReads([read("Log", filler), TIDES], async () => { pauses++; longest = Math.max(longest, performance.now() - from); await new Promise((r) => setTimeout(r)); from = performance.now(); });
    const built = performance.now() - began;
    const t = performance.now();
    const r = whereFrom("The spring tide in March was the highest of the year, at 6.4 metres", index);
    const asked = performance.now() - t;
    expect(r.passages[0]?.from.name).toBe("Tides");
    expect(pauses).toBeGreaterThan(20);
    // Generous for a busy machine; on its own it is about a tenth of this.
    expect(built).toBeLessThan(8_000);
    expect(longest).toBeLessThan(800);
    expect(asked).toBeLessThan(1_000);
    console.info(`1 MB: ready in ${Math.round(built)} ms, longest slice ${Math.round(longest)} ms, one look ${Math.round(asked)} ms`);
  });
  it("says it is not whole when a read is not, or there is too much", async () => {
    expect((await indexReads([TIDES])).whole).toBe(true);
    expect((await indexReads([TIDES, { ...QUAY, whole: false }])).whole).toBe(false);
  });
});
