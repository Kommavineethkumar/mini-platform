// @vitest-environment happy-dom
// A person's own word for a found thing: kept on this device for its workspace, never for a private thing, gone with the pages
// a browsing-data clear covers.
import { beforeEach, describe, expect, it } from "vitest";
import type { CrossHit } from "./crossSearch";
import { canHaveWord, FOUND_WORDS_KEY, foundWords, forgetBrowsedWords, hitOfWord, reloadFoundWords, setFoundWord, wordOfHit } from "./foundWords";

const note = (over: Partial<CrossHit> = {}): CrossHit => ({ id: "note:n1", kind: "note", title: "Q3 plan", appId: "dev.mini.notes", ref: "n1", hay: "secret body", ...over });
const page = (over: Partial<CrossHit> = {}): CrossHit => ({ id: "history:h1", kind: "history", title: "News", appId: "dev.mini.browser", url: "https://news.example/", ...over });
beforeEach(() => { localStorage.clear(); foundWords.value = []; });

describe("a word for a found thing", () => {
  it("is kept on this device with the thing's name only, and read again", () => {
    expect(setFoundWord(note(), "w1", "plan", 5)).toBeNull();
    expect(localStorage.getItem(FOUND_WORDS_KEY)).not.toContain("secret body");
    foundWords.value = []; reloadFoundWords();
    expect(hitOfWord(foundWords.value, " Plan ", "w1")?.ref).toBe("n1");
    expect(wordOfHit(foundWords.value, note(), "w1")).toBe("plan");
  });
  it("belongs to one workspace", () => {
    setFoundWord(note(), "w1", "plan");
    expect(hitOfWord(foundWords.value, "plan", "w2")).toBeUndefined();
    expect(wordOfHit(foundWords.value, note(), "w2")).toBeUndefined();
    expect(wordOfHit(foundWords.value, note({ workspace: "w1" }), "w2")).toBe("plan");
  });
  it("is changed and taken off, and a file has one word however it was found", () => {
    setFoundWord(note(), "w1", "plan"); setFoundWord(note(), "w1", "q3");
    expect(foundWords.value.map((o) => o.word)).toEqual(["q3"]);
    setFoundWord(note(), "w1", null);
    expect(localStorage.getItem(FOUND_WORDS_KEY)).toBeNull();
    setFoundWord({ id: "file:a.md", kind: "file", title: "a.md", appId: "dev.mini.files", ref: "a.md" }, "w1", "a");
    expect(wordOfHit(foundWords.value, { id: "recent:a.md", kind: "recent", title: "a.md", appId: "dev.mini.editor", ref: "a.md" }, "w1")).toBe("a");
  });
  it("is never given to a private thing or one of the Vault's; a recipe can have one", () => {
    expect(canHaveWord(note({ facts: { private: true } as never }), "w1")).toBe(false);
    expect(canHaveWord(note({ appId: "dev.mini.vault" }), "w1")).toBe(false);
    expect(canHaveWord({ id: "recipe:r", kind: "recipe", title: "Standup", appId: "dev.mini.recipes", ref: "r" }, "w1")).toBe(true);
  });
  it("goes when the pages of its time are cleared; a note's and a bookmark's stay", () => {
    setFoundWord(page(), "w1", "news", 100); setFoundWord(page({ id: "bookmark:b", kind: "bookmark", ref: "b", url: "https://b.example/" }), "w1", "bm", 100); setFoundWord(note(), "w1", "plan", 100);
    forgetBrowsedWords({ since: 200, until: 300 });
    expect(foundWords.value).toHaveLength(3);
    forgetBrowsedWords({ until: 300, agentOnly: true });
    expect(foundWords.value).toHaveLength(3);
    forgetBrowsedWords({ until: 300 });
    expect(foundWords.value.map((o) => o.word)).toEqual(["bm", "plan"]);
  });
  it("leaves out what is stored wrongly", () => {
    setFoundWord(note(), "w1", "plan");
    const [good] = JSON.parse(localStorage.getItem(FOUND_WORDS_KEY) ?? "[]");
    localStorage.setItem(FOUND_WORDS_KEY, JSON.stringify([{ ...good, word: "two words" }, { word: "x" }, null, good]));
    foundWords.value = []; reloadFoundWords();
    expect(foundWords.value).toHaveLength(1);
  });
});
