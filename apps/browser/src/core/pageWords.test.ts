import { describe, expect, it } from "vitest";
import { fold, listHolds, marksIn, pagesHolding, passageFor, readQuery, sentencesOf, wordList, type Listed } from "./pageWords";

const q = (s: string) => { const r = readQuery(s); if (!r) throw new Error(`nothing to look for in ${s}`); return r; };
const found = (text: string, typed: string, title = "") => listHolds(wordList(title, text), q(typed)) && passageFor(text, q(typed)) !== null;
const marked = (text: string, typed: string) => { const p = passageFor(text, q(typed)); return p?.marks.map(([a, b]) => p.text.slice(a, b)); };

const BREAD = "Sourdough needs patience.\n\nAfter two hours the dough should have grown by half. Fold it four times, then leave the loaves in a cold room overnight. Bake them hot.\n\nThe crust will crackle.";
const STRASSE = "Die Bäckerei an der Königstraße öffnet um sechs.\n\nIhr Käsekuchen war früher im ganzen Viertel berühmt.";
const JA = "猫は窓辺で眠っていた。雨の日の図書館は静かで、古い本の匂いがした。\n\n帰り道に傘を忘れた。";
const TA = "மழை நாளில் நூலகம் அமைதியாக இருந்தது. பழைய புத்தகங்களின் வாசம் வந்தது.";

describe("what counts as the same word", () => {
  it("capitals, accents, German sharp s and full-width letters don't count", () => {
    expect(fold("Königstraße CAFÉ Ｍｉｎｉ")).toBe("konigstrasse cafe mini");
    expect(fold("Ёлка")).toBe("елка");
  });
  it("keeps the vowels of scripts where they are letters of their own", () => {
    expect(fold("மழை")).toBe("மழை");
    expect(fold("が")).toBe("が");
  });
  it("finds words in any order, by their start, and a plural by its singular and back", () => {
    for (const s of ["overnight loaves cold", "cold room", "loaf dough", "crackl", "HOUR", "crusts", "patience hours"]) {
      expect(found(BREAD, s), s).toBe(s !== "loaf dough");
    }
    expect(found("Two stories about boxes and a city.", "story box cities")).toBe(true);
    // A plural finds its singular, not every longer word that starts like it.
    expect(found("A category of its own.", "cats")).toBe(false);
  });
  it("works in German, Japanese and Tamil", () => {
    expect(found(STRASSE, "konigstrasse kasekuchen")).toBe(true);
    expect(found(JA, "図書館")).toBe(true);
    expect(found(JA, "図書館 傘")).toBe(true);
    expect(found(JA, "書図")).toBe(false);
    expect(found(JA, "た")).toBe(true);
    expect(found(TA, "நூலகம் பழைய")).toBe(true);
    expect(found(TA, "நூலகம் இல்லை")).toBe(false);
  });
  it("words in quotes stand in that order, whatever signs and capitals are between them", () => {
    expect(found(BREAD, '"cold room overnight"')).toBe(true);
    expect(found(BREAD, "“Fold it, four times”")).toBe(true);
    expect(found(BREAD, '"room cold"')).toBe(false);
    expect(found(BREAD, '"cold roo"')).toBe(false);
    expect(found(STRASSE, "„der konigstrasse“ kuchen")).toBe(false);
    expect(found(STRASSE, "„der konigstrasse“ viertel")).toBe(true);
    expect(found(JA, "「古い本」")).toBe(true);
    // A quote does not run from one paragraph into the next.
    expect(found(BREAD, '"needs patience after"')).toBe(false);
  });
  it("the first and the last word of a page are found like any other, and nothing beside them", () => {
    const list = wordList("", "zebra apple mango");
    for (const w of ["apple", "app", "mango", "zebra", "zeb"]) expect(listHolds(list, q(w)), w).toBe(true);
    for (const w of ["aardvark", "banana", "nectarine", "zebrafish", "zz"]) expect(listHolds(list, q(w)), w).toBe(false);
    expect(listHolds(wordList("", ""), q("a1"))).toBe(false);
  });
  it("has nothing to look for in signs, or in one letter just begun", () => {
    for (const s of ["", "  ", "?!", '""', "a"]) expect(readQuery(s)).toBeNull();
    expect(readQuery("cold r")?.terms).toHaveLength(1);
  });
  it("text that looks like a pattern is only text", () => {
    expect(found("Use a.*b (or c+d) [here].", '"a.*b"')).toBe(true);
    expect(found(BREAD, "crust ((( .* [")).toBe(true);
    expect(readQuery("(((( .* [")).toBeNull();
  });
});

describe("the sentence shown", () => {
  it("is the one with the words, with each match marked as it is written", () => {
    const p = passageFor(BREAD, q("LOAF loaves cold"));
    expect(p?.quote).toBe("Fold it four times, then leave the loaves in a cold room overnight.");
    expect(marked(BREAD, "loaves cold")).toEqual(["loaves", "cold"]);
    expect(marked(STRASSE, "konigstrasse")).toEqual(["Königstraße"]);
    expect(marked(JA, "図書館")).toEqual(["図書館"]);
    expect(passageFor(JA, q("図書館"))?.quote).toBe("雨の日の図書館は静かで、古い本の匂いがした。");
  });
  it("marks a letter written with a loose accent as a whole", () => {
    const text = "Un café noir.";
    expect(marksIn(text, q("cafe")).map(([a, b]) => text.slice(a, b))).toEqual(["café"]);
  });
  it("a long sentence is cut around the match, between words", () => {
    const text = `${"Some words that say very little here ".repeat(20)}until the heron lands ${"and then many more words follow it ".repeat(20)}.`;
    const p = passageFor(text, q("heron"));
    expect(p?.text.startsWith("…") && p.text.endsWith("…")).toBe(true);
    expect(p?.text.length).toBeLessThan(230);
    expect(p?.text.slice(...(p.marks[0] ?? [0, 0]))).toBe("heron");
    expect(p?.quote.length).toBeLessThanOrEqual(300);
    expect(text).toContain(p?.quote ?? "?");
  });
  it("prefers the paragraph that holds most of the words", () => {
    const text = "The heron is a bird.\n\nA river runs by.\n\nThe heron stands in the river at dawn.";
    expect(passageFor(text, q("river heron"))).toMatchObject({ quote: "The heron stands in the river at dawn.", at: 2, here: 2 });
  });
  it("among equals prefers what the title doesn't say already", () => {
    const text = "The heron came back.\n\nNobody saw the miller.";
    expect(passageFor(text, q("miller heron"))?.at).toBe(0);
    expect(passageFor(text, q("miller heron"), "A heron in town")).toMatchObject({ at: 1, here: 1, near: 1 });
  });
  it("does not end a sentence at a short name or an initial", () => {
    expect(sentencesOf("Dr. Rao met J. Smith at 5.30 today. They spoke, e.g. at noon. Then they left him. He sat.").map((s) => s.trim())).toEqual(["Dr. Rao met J. Smith at 5.30 today.", "They spoke, e.g. at noon.", "Then they left him.", "He sat."]);
  });
  it("answers nothing when the quoted words are not there in that order", () => {
    expect(passageFor(BREAD, q('"overnight room"'))).toBeNull();
  });
});

describe("5,000 pages", () => {
  // Words as a language has them: a few very common, most of them rare.
  const syll = ["ba", "ker", "lo", "min", "ta", "ri", "sol", "ven", "du", "pra", "chi", "nor", "el", "gu", "fy"];
  const vocab = Array.from({ length: 12_000 }, (_, i) => { let s = "", n = i + 20; while (n > 0) { s += syll[n % 15]; n = Math.floor(n / 15); } return s; });
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const word = () => vocab[Math.floor(rnd() ** 3 * vocab.length)] ?? "x";
  const pages: (Listed & { text: string })[] = [];
  for (let i = 0; i < 5000; i++) {
    const text = Array.from({ length: 12 }, () => `${Array.from({ length: 75 }, word).join(" ")}.`).join("\n\n") + (i === 4321 ? "\n\nThe harbour master kept a brass telescope by the window." : "");
    pages.push({ k: String(i), url: `https://site${i % 300}.example/p${i}`, title: `Page ${i}`, seen: i, words: wordList(`Page ${i}`, text), text });
  }
  const run = (typed: string) => {
    // The time this takes of one processor: a busy machine makes everything slower, and says nothing about the search.
    const at = process.cpuUsage().user, query = q(typed);
    const hits = pagesHolding(pages, query).slice(0, 60).flatMap((p) => { const x = passageFor(p.text, query); return x ? [p] : []; });
    return { hits, ms: (process.cpuUsage().user - at) / 1000 };
  };
  it("are searched in under 100 ms, the sentences of the first 60 included", () => {
    run("warm up");
    for (const s of ["harbour telescope", '"brass telescope"', "ba", vocab[3] ?? "", `${vocab[1]} ${vocab[2]} ${vocab[900]}`]) {
      const best = Math.min(...Array.from({ length: 5 }, () => run(s).ms));
      expect(best, `${s}: ${best.toFixed(0)} ms`).toBeLessThan(100);
    }
    expect(run("telescop harbours").hits.map((p) => p.k)).toEqual(["4321"]);
  });
});
