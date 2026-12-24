// A team's own words: whose they are, how they are found, and how a list from somewhere else is read.
import { describe, expect, it } from "vitest";
import { MEANS_MAX, WORD_MAX, already, askedWords, explained, findWords, parseWord, readPasted, sameWord, sortPasted, waiting, wordValue, type TeamWord } from "./teamWords";

const entry = (id: string, value: unknown, over: object = {}) => ({ id: `word:${id}`, value, by: "u_ben", at: 5, seq: 2, ...over });
const cal = { id: "u_cal", name: "Cal" };
const word = (w: string, means?: string, at = 1): TeamWord => parseWord(entry(w.replace(/\W/g, "_"), wordValue({ word: w, means, asked: means ? undefined : cal }, "Ben"), { at })) as TeamWord;

describe("an entry", () => {
  it("is a word with its meaning, or a question somebody asked", () => {
    expect(parseWord(entry("a", wordValue({ word: " NPI\n", means: "New product\r\nintroduction" }, "Ben")))).toMatchObject({ id: "word:a", word: "NPI", means: "New product\nintroduction", by: { id: "u_ben", name: "Ben" }, at: 5, seq: 2 });
    expect(parseWord(entry("a", wordValue({ word: "NPI", asked: cal }, "Cal")))).toMatchObject({ word: "NPI", asked: cal });
    for (const e of [entry("a", null), entry("a", { v: 2, word: "x", means: "y" }), entry("a", { v: 1, word: " ", means: "y" }), entry("a", { v: 1, word: "x" }), entry("a", { v: 1, word: "x", asked: { id: "no id" } }), { ...entry("a", { v: 1, word: "x", means: "y" }), id: "who-to-ask" }]) expect(parseWord(e)).toBeNull();
    const long = parseWord(entry("a", { v: 1, word: "w".repeat(99), means: "m".repeat(999) }));
    expect([long?.word.length, long?.means?.length]).toEqual([WORD_MAX, MEANS_MAX]);
  });
});

describe("finding one", () => {
  const all = [word("NPI", "New product introduction"), word("API", "How programs talk to each other"), word("npi review", "Every Monday"), word("C#", "A language"), word("C++", "Another language"), word("Zed", undefined, 9), word("Ark", undefined, 3)];
  it("puts the word itself first, then what begins so, then what is said about it", () => {
    expect(findWords(all, " npi ").map((w) => w.word)).toEqual(["NPI", "npi review"]);
    expect(findWords(all, "prod intro").map((w) => w.word)).toEqual(["NPI"]);
    expect(findWords(all, "language").map((w) => w.word)).toEqual(["C#", "C++"]);
    expect(findWords(all, "xyz")).toEqual([]);
    expect(findWords(all, "  ")).toHaveLength(all.length);
  });
  it("reads as a dictionary, and those who wait longest come first", () => {
    expect(explained(all).map((w) => w.word)).toEqual(["API", "C#", "C++", "NPI", "npi review"].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })));
    expect(waiting(all).map((w) => w.word)).toEqual(["Ark", "Zed"]);
    expect(askedWords(waiting(all)[0])).toBe("Cal asks what “Ark” means");
  });
  it("knows a word however it is written, and does not take C# for C++", () => {
    expect([sameWord("Éclair ", "eclair"), sameWord("C#", "C++")]).toEqual([true, false]);
    expect(already(all, "npi")?.word).toBe("NPI");
    expect(already(all, "npi", "word:NPI")).toBeUndefined();
  });
});

describe("a list from somewhere else", () => {
  it("takes a word to a line, out of bullets, bold and tables", () => {
    const got = readPasted("# Glossary\n\nNPI: New product introduction\r\n- **GTM** - Go to market\n2. QBR = Quarterly review: numbers first\n| Word | Meaning |\n|---|:--|\n| SOW | Statement of work | legal |\nARR\tAnnual recurring revenue\nSee https://mini.test\nnpi: Newer\nhand-off – When work changes hands");
    expect(got.words).toEqual([
      { word: "NPI", means: "New product introduction" }, { word: "GTM", means: "Go to market" }, { word: "QBR", means: "Quarterly review: numbers first" }, { word: "Word", means: "Meaning" },
      { word: "SOW", means: "Statement of work, legal" }, { word: "ARR", means: "Annual recurring revenue" }, { word: "hand-off", means: "When work changes hands" },
    ].map((w) => (w.word === "NPI" ? { word: "npi", means: "Newer" } : w)));
    expect(got.odd).toEqual(["See https://mini.test"]);
    expect(readPasted("")).toEqual({ words: [], odd: [] });
  });
  it("leaves what the team has as it is, and answers what was asked", () => {
    const all = [word("NPI", "Ours"), word("Zed")];
    expect(sortPasted(readPasted("npi: Theirs\nzed: The last letter\nGTM: Go to market"), all)).toEqual({ add: [{ word: "GTM", means: "Go to market" }], answer: [{ to: all[1], means: "The last letter" }], have: ["NPI"] });
  });
});
