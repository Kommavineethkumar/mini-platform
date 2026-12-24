// Where a team's words are found in a text (sdk/types/wordMarks.ts).
import { describe, expect, it } from "vitest";
import { wordParts } from "@mini/types/wordMarks";

const words = (...of: string[]) => of.map((w, i) => ({ id: `${i}`, word: w, means: `what ${w} is` }));
/** The words found, as they are written in the text. */
const found = (text: string, ...of: string[]) => wordParts(text, words(...of)).flatMap((p) => (typeof p === "string" ? [] : [p.text]));

describe("wordParts", () => {
  it("splits a text around the words in it and loses nothing", () => {
    const parts = wordParts("The NPI slips to next QBR.", words("NPI", "QBR"));
    expect(parts.map((p) => (typeof p === "string" ? p : `[${p.text}=${p.word.means}]`))).toEqual(["The ", "[NPI=what NPI is]", " slips to next ", "[QBR=what QBR is]", "."]);
    expect(wordParts("Nothing here", words("NPI"))).toEqual(["Nothing here"]);
    expect([wordParts("", words("NPI")), wordParts("NPI", [])]).toEqual([[], ["NPI"]]);
  });
  it("finds whole words only, also several of them and somebody's", () => {
    expect(found("SNPI NPIX NPI2 my_NPI", "NPI")).toEqual([]);
    expect(found("NPI/QBR, (GTM)", "NPI", "QBR", "GTM")).toEqual(["NPI", "QBR", "GTM"]);
    expect(found("two NPIs", "NPI")).toEqual(["NPI"]);
    expect(found("the QBR’s date, the NPI's notes", "NPI", "QBR")).toEqual(["QBR", "NPI"]);
    expect(found("see NPI.pdf and me@NPI", "NPI")).toEqual([]);
    expect(found("Übung und Überbau", "Über")).toEqual([]);
    expect(found("ஆய்வு நாளை", "ஆய்வு")).toEqual(["ஆய்வு"]);
  });
  it("takes an abbreviation as it is written, and other words in any case", () => {
    expect(found("ask it, or IT", "IT")).toEqual(["IT"]);
    expect(found("vitamin C, c and C++", "C", "C++")).toEqual(["C", "C++"]);
    expect(found("the ship  room, a STANDUP", "Ship room", "Standup")).toEqual(["ship  room", "STANDUP"]);
    expect(found("Go live on Monday", "Go Live")).toEqual(["Go live"]);
  });
  it("prefers the longer word", () => {
    expect(found("the NPI review, then the NPI", "NPI", "NPI review")).toEqual(["NPI review", "NPI"]);
  });
  it("marks each word once, also over several pieces of a text", () => {
    expect(found("NPI, NPI and NPI", "NPI")).toEqual(["NPI"]);
    const seen = new Set<string>(), all = words("NPI");
    expect([wordParts("NPI a", all, seen).length, wordParts("b NPI", all, seen)]).toEqual([2, ["b NPI"]]);
  });
  it("leaves out what nobody has explained, and what is odd in a word stands for itself", () => {
    expect(wordParts("NPI", [{ id: "a", word: "NPI" }])).toEqual(["NPI"]);
    expect(found("a.b axb (x) R&D C# [", "a.b", "(x)", "R&D", "C#", "[")).toEqual(["a.b", "(x)", "R&D", "C#", "["]);
  });
  it("stays quick with a long list and a long text", () => {
    const all = words(...Array.from({ length: 500 }, (_, i) => `Word number ${i} of the list`)), text = "Some words of a long comment, number 12 of the list. ".repeat(400);
    const at = performance.now();
    for (let i = 0; i < 5; i++) wordParts(text, all);
    expect(performance.now() - at).toBeLessThan(1000);
  });
});
