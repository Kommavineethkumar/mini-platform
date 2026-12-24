import { describe, expect, it } from "vitest";
import { sentenceRows, type Sentence } from "../src/sentences";
import { NARROW_QUERY, readWordsView, saveWordsView, WORDS_VIEW_KEY, WORDS_VIEWS, wordsLayout } from "../src/wordsView";

const memory = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
};

describe("Capital in plain sentences: the Sentences / Numbers switch", () => {
  it("offers both together first, then the sentences alone, then the numbers alone", () => {
    expect(WORDS_VIEWS.map((v) => v.label)).toEqual(["Both", "Sentences", "Numbers"]);
  });

  it("remembers the choice on this device, and anything else reads as both", () => {
    const s = memory();
    expect(readWordsView(s)).toBe("both");
    saveWordsView("sentences", s);
    expect(s.m.get(WORDS_VIEW_KEY)).toBe("sentences");
    expect(readWordsView(s)).toBe("sentences");
    saveWordsView("numbers", s);
    expect(readWordsView(s)).toBe("numbers");
    for (const v of ["", "Sentences", "table", "{}", "null"]) expect(readWordsView(memory({ [WORDS_VIEW_KEY]: v }))).toBe("both");
    expect(readWordsView(null)).toBe("both");
  });

  it("copes with storage that is blocked", () => {
    const blocked = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(readWordsView(blocked)).toBe("both");
    expect(() => saveWordsView("numbers", blocked)).not.toThrow();
  });

  it("lays out each choice, folding the numbers under the sentences only in a narrow pane with both chosen", () => {
    expect(wordsLayout("both", false)).toEqual({ sentences: true, numbers: "shown", rowsReachable: true });
    expect(wordsLayout("both", true)).toEqual({ sentences: true, numbers: "folded", rowsReachable: true });
    for (const narrow of [false, true]) {
      expect(wordsLayout("sentences", narrow)).toEqual({ sentences: true, numbers: "hidden", rowsReachable: false });
      expect(wordsLayout("numbers", narrow)).toEqual({ sentences: false, numbers: "shown", rowsReachable: true });
    }
    expect(NARROW_QUERY).toBe("(max-width: 639px)");
  });
});

describe("Capital in plain sentences: a sentence's rows", () => {
  it("names each row a sentence rests on once, in order, and skips figures with no row", () => {
    const s: Sentence = {
      id: "x", parts: [], why: "",
      figures: [
        { id: "a", label: "With a result", now: 3, ref: "outputs" },
        { id: "b", label: "Finished hours", now: 5, ref: "closed" },
        { id: "c", label: "More than the week before", now: 2 },
        { id: "d", label: "Finished hours", now: 5, ref: "closed" },
      ],
    };
    expect(sentenceRows(s)).toEqual([{ ref: "outputs", label: "With a result" }, { ref: "closed", label: "Finished hours" }]);
  });
});
