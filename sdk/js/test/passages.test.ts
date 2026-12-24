import { describe, expect, it } from "vitest";
import { marksIn, mayHold, pairsOf, passagesIn, sentenceAt, termsOf, wordsToFind } from "../src/passages";

const best = (sentence: string, text: string) => passagesIn(text, termsOf(wordsToFind(sentence)))[0];
const marked = (words: string, text: string) => marksIn(text, termsOf(words)).map(([a, b]) => text.slice(a, b));

describe("the words of a sentence", () => {
  it("leaves out small words, keeps numbers and names, each word once and in order", () => {
    expect(wordsToFind("The spring tide in March was the highest of the year, at 6.4 metres above the harbour datum.")).toBe("spring tide March highest year 6.4 metres harbour datum");
    expect(wordsToFind("Harbours differ, but a harbour isn't a port.")).toBe("harbours differ port");
    expect(wordsToFind("NASA said that the EU can't use it.")).toBe("NASA EU");
  });
  it("goes by the language of the sentence", () => {
    expect(wordsToFind("La marea de marzo fue la más alta del año en el puerto de Vigo")).toBe("marea marzo alta año puerto Vigo");
    expect(wordsToFind("L’eau du port monte deux fois par jour dans les bassins")).toBe("eau port monte jour bassins");
    expect(wordsToFind("Die Hafenmauer wurde nach der Sturmflut um einen Meter erhöht")).toBe("Hafenmauer Sturmflut Meter erhöht");
    // Small in German, a word in English.
    expect(wordsToFind("Many fish die in the war zone")).toBe("fish die war zone");
  });
  it("keeps the ones that say most of a long selection, and all of them when none says anything", () => {
    const long = wordsToFind(`${Array.from({ length: 40 }, (_, i) => `word${String.fromCharCode(97 + (i % 26))}${i > 25 ? "x" : ""}`).join(" ")} Lisbon 1755`);
    expect(long.split(" ")).toHaveLength(12);
    expect(long).toMatch(/1755$/);
    expect(wordsToFind("To be or not to be")).toBe("to be or not");
    expect(wordsToFind(" … ")).toBe("");
    expect(termsOf("")).toEqual([]);
  });
  it("asks again for the same words it gave", () => {
    for (const s of ["The quay wall was raised by one metre in 1961.", "Die Kosten der Mauer stiegen auf 2,3 Millionen", "港口的潮汐每天涨落两次"]) expect(wordsToFind(wordsToFind(s)).toLowerCase()).toBe(wordsToFind(s).toLowerCase());
  });
});

describe("one word in its forms", () => {
  it.each([
    ["raise", "raised raising raises"], ["cities", "city"], ["running", "run runs"], ["recommend", "recommendation recommendations recommended"], ["estimate", "estimated estimation"],
    ["study", "studies studied"], ["mareas", "marea"], ["ciudad", "ciudades"], ["italiano", "italiana italiani italiane"], ["bateau", "bateaux"], ["journal", "journaux"], ["Mauer", "Mauern"], ["Gezeiten", "Gezeit"], ["école", "Ecoles"],
    ["harbour", "harbour's Harbours"], ["прилив", "приливы приливов"], ["항구", "항구는"], ["1,000", "1000 1.000"], ["6.4", "6,4 6.40"],
  ])("%s is also %s", (word, forms) => { expect(marked(word, forms).length).toBe(forms.split(" ").length); });
  it.each([["port", "report airport"], ["plan", "planes planet"], ["list", "listen"], ["state", "station"], ["even", "evening"], ["car", "cares"], ["number", "numb"], ["64", "6.4"], ["12", "1200"]])("%s is not %s", (word, others) => { expect(marked(word, others)).toEqual([]); });
  it("a text that holds another form is not passed over", () => {
    for (const [a, b] of [["raise wall", "raising walls"], ["city journal", "cities journaux"], ["study run", "studies running"]] as const) expect(mayHold(b, termsOf(a))).toBe(true);
  });
});

describe("a passage", () => {
  const PAGE = "Tides\nThis paper looks at three harbours over one winter. The spring tide in March was the highest of the year, at 6.4 metres above the harbour datum. Storm surge added a further 0.9 metres on the evening of 12 March.";
  it("is the whole sentence, with the words that match marked", () => {
    const p = best("In March the spring tide reached 6.4 metres.", PAGE);
    expect(p).toMatchObject({ text: "The spring tide in March was the highest of the year, at 6.4 metres above the harbour datum.", before: false, after: false });
    expect(p?.marks.map(([a, b]) => p.text.slice(a, b))).toEqual(["spring", "tide", "March", "6.4", "metres"]);
    expect(PAGE.slice(p?.from, p?.to)).toBe(p?.text);
  });
  it("is found when it says another number: it may speak against the sentence", () => {
    expect(best("The spring tide in March reached 5.1 metres above datum", PAGE)?.text).toContain("6.4 metres");
  });
  it("is not found for one word in common, or two of many", () => {
    expect(best("The winter was mild and the ferry sailed to Dover every single morning", PAGE)).toBeUndefined();
    expect(passagesIn("A harbour is a place.", termsOf("harbour tide"))).toEqual([]);
    expect(passagesIn("A harbour is a place.", termsOf("harbour"))).toHaveLength(1);
  });
  it("counts more with the words close together, and with a name or a number", () => {
    const terms = termsOf("quay wall Lisbon 1755"), score = (t: string) => passagesIn(t, terms)[0]?.score ?? 0;
    expect(score("The quay wall stood.")).toBeGreaterThan(score(`The quay was long${" and so on".repeat(15)} up to the wall.`));
    expect(score("In 1755, in Lisbon.")).toBeGreaterThan(score("The quay wall stood."));
  });
  it("never goes across a line break, and gives the best of several first", () => {
    expect(passagesIn("the quay\nthe wall", termsOf("quay wall"))).toEqual([]);
    const two = passagesIn("The quay wall fell. Nobody was hurt that day in town. In Lisbon the quay wall fell in 1755.", termsOf("quay wall Lisbon 1755"), 3);
    expect(two[0]?.text).toBe("In Lisbon the quay wall fell in 1755.");
    expect(two.map((p) => p.from)).toEqual([...new Set(two.map((p) => p.from))]);
  });
  it("cuts a sentence without end between words and says so", () => {
    const p = passagesIn(`${"lorem ipsum ".repeat(60)}quay wall ${"dolor sit ".repeat(60)}`, termsOf("quay wall"))[0];
    expect(p).toMatchObject({ before: true, after: true });
    expect((p?.text ?? "").length).toBeLessThan(200);
    expect(p?.text).toMatch(/^(lorem|ipsum) .* (dolor|sit)$/);
  });
  it("is found in scripts without spaces", () => {
    expect(best("港口的潮汐每天涨落两次", "潮汐在港口每天涨落两次。船要系好。")?.text).toBe("潮汐在港口每天涨落两次。");
    expect(best("港の潮位は三月に最高になった", "この港では三月の潮位が最高だった。")).toBeDefined();
  });
  it("does not break on strange text", () => {
    for (const t of ["", "\n\n", "(((", "\ud800", "a".repeat(50_000), "İİİ quay wall"]) expect(() => passagesIn(t, termsOf("quay wall"))).not.toThrow();
    expect(termsOf("( [ .* \\")).toEqual([]);
  });
  it("looks through a long page quickly", () => {
    const page = "The committee met and agreed on the harbour budget for the quay. ".repeat(900), t = performance.now();
    passagesIn(page, termsOf("quay wall Lisbon 1755 harbour budget"));
    expect(performance.now() - t).toBeLessThan(500);
  });
});

describe("what an app that needs every word is asked", () => {
  it("two words at a time, the ones that weigh most first, with one number at most", () => {
    const asked = pairsOf(termsOf("spring tide March 2024 6.4 metres"));
    expect(asked).toHaveLength(6);
    expect(asked[0]).toBe("2024 marc");
    expect(asked.some((q) => q.includes("6.4"))).toBe(false);
    expect(pairsOf(termsOf("raising"))).toEqual(["rai"]);
    expect(pairsOf([])).toEqual([]);
  });
});

describe("the sentence at the caret", () => {
  const T = "Title\n\nOne is here. Two costs 2.5 million, e.g. more. Three!\n\n- a list item";
  const at = (words: string, off = 1) => { const s = sentenceAt(T, T.indexOf(words) + off); return s && T.slice(s.from, s.to); };
  it("is the one it stands in, or right behind", () => {
    expect(at("One")).toBe("One is here.");
    expect(at("costs")).toBe("Two costs 2.5 million, e.g. more.");
    expect(at("Three!", 6)).toBe("Three!");
    expect(at("a list")).toBe("- a list item");
    expect(sentenceAt(T, 6)).toBeNull();
    expect(sentenceAt("", 0)).toBeNull();
  });
});
