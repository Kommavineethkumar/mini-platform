import { describe, expect, it } from "vitest";
import { countSelection, linesLabel, selectionLabel } from "../src/counts";

describe("selection count", () => {
  it("counts words and characters", () => {
    expect(countSelection("hello world")).toEqual({ words: 2, chars: 11 });
    expect(countSelection("don't stop - now")).toEqual({ words: 3, chars: 16 });
    expect(countSelection("")).toEqual({ words: 0, chars: 0 });
    expect(countSelection("👍 ok")).toEqual({ words: 1, chars: 4 });
  });
  it("says it in plain words", () => {
    expect(selectionLabel({ words: 1, chars: 5 })).toBe("1 word, 5 characters selected");
    expect(selectionLabel({ words: 0, chars: 1 })).toBe("1 character selected");
  });
});

describe("line count", () => {
  it("says how many lines the file has", () => {
    expect(linesLabel(1)).toBe("1 line");
    expect(linesLabel(120)).toBe("120 lines");
  });
});
