import { describe, expect, it } from "vitest";
import { enterIn, tabIn } from "../src/insert/listRules";
import type { Edit } from "../src/insert/rules";

/** `|` is the caret; two of them are a selection. */
const read = (marked: string) => { const from = marked.indexOf("|"), text = marked.replace(/\|/g, ""), second = marked.lastIndexOf("|"); return { text, from, to: second > from ? second - 1 : from }; };
const drawn = (text: string, e: Edit | null) => {
  if (!e) return null;
  const now = text.slice(0, e.from) + e.insert + text.slice(e.to);
  return e.selFrom === e.selTo ? `${now.slice(0, e.selFrom)}|${now.slice(e.selFrom)}` : `${now.slice(0, e.selFrom)}|${now.slice(e.selFrom, e.selTo)}|${now.slice(e.selTo)}`;
};
const enter = (marked: string) => { const { text, from, to } = read(marked); return drawn(text, enterIn(text, from, to)); };
const tab = (marked: string, out = false) => { const { text, from, to } = read(marked); return drawn(text, tabIn(text, from, to, out)); };

describe("Enter in a list", () => {
  it.each([
    ["a bullet", "- milk|", "- milk\n- |"],
    ["another bullet", "* milk|\n* tea", "* milk\n* |\n* tea"],
    ["a to-do, ticked or not, with an unticked one", "- [x] milk|", "- [x] milk\n- [ ] |"],
    ["a number with the next", "1. milk|", "1. milk\n2. |"],
    ["a set-in item at its own level", "- a\n  - b|", "- a\n  - b\n  - |"],
    ["a quote", "> said|", "> said\n> |"],
    ["a list in a quote", "> - said|", "> - said\n> - |"],
  ])("carries on %s", (_what, was, now) => expect(enter(was)).toBe(now));

  it("takes the words after the caret along, and replaces what is selected", () => {
    expect(enter("- milk| and tea")).toBe("- milk\n- |and tea");
    expect(enter("- mi|lk and t|ea")).toBe("- mi\n- |ea");
  });

  it("numbers what follows on, and leaves numbers a person chose", () => {
    expect(enter("1. a|\n2. b\n   more\n3. c\n\n2. other")).toBe("1. a\n2. |\n3. b\n   more\n4. c\n\n2. other");
    expect(enter("1. a|\n5. b")).toBe("1. a\n2. |\n5. b");
    expect(enter("1. a\n1. b|")).toBe("1. a\n1. b\n1. |");
    expect(enter("9) a|\n10) b")).toBe("9) a\n10) |\n11) b");
  });

  it("ends the list on an item with nothing in it, one level at a time", () => {
    expect(enter("- milk\n- |")).toBe("- milk\n|");
    expect(enter("- [ ] |")).toBe("|");
    expect(enter("1. a\n   - |\n2. b")).toBe("1. a\n2. |\n3. b");
    expect(enter("> |")).toBe("|");
  });

  it.each([
    ["plain words", "milk|"], ["before the item's words", "|- milk"], ["inside its mark", "- [| ] milk"], ["a divider", "- - -|"],
    ["bold at the start of a line", "**milk**|"], ["code", "```\n- a|\n```"], ["a number that starts a sentence", "2024 was good|"], ["a table", "| - a | b |"],
  ])("is an ordinary Enter in %s", (what, was) => {
    if (what === "a table") { expect(enterIn(was, was.length, was.length)).toBeNull(); return; }
    expect(enter(was)).toBeNull();
  });
});

describe("Tab and Shift+Tab in a list", () => {
  it("puts an item under the one above, and brings it back out", () => {
    expect(tab("- a\n- b|")).toBe("- a\n  - b|");
    expect(tab("- a\n  - b|", true)).toBe("- a\n- b|");
    expect(tab("- a\n- [ ] b|c")).toBe("- a\n  - [ ] b|c");
  });

  it("takes what is under the item along", () => {
    expect(tab("- a\n- b|\n  - c\n- d")).toBe("- a\n  - b|\n    - c\n- d");
    expect(tab("- a\n  - b|\n    - c\n- d", true)).toBe("- a\n- b|\n  - c\n- d");
  });

  it("numbers both levels again", () => {
    expect(tab("1. a\n2. b|\n3. c")).toBe("1. a\n   1. b|\n2. c");
    expect(tab("1. a\n   1. b|\n2. c", true)).toBe("1. a\n2. b|\n3. c");
    expect(tab("1. a\n   1. x\n2. b|\n3. c")).toBe("1. a\n   1. x\n   2. b|\n2. c");
  });

  it("moves every item of a selection", () => {
    expect(tab("- a\n- |b\n- c|")).toBe("- a\n  - |b\n  - c|");
    expect(tab("- a\n  - |b\n  - c|", true)).toBe("- a\n- |b\n- c|");
    expect(tab("- a\n- |b\n|- c")).toBe("- a\n  - |b\n|- c");
  });

  it("leaves the text, as Tab does elsewhere, where there is nowhere to go", () => {
    for (const t of ["- a|", "words|", "words\n- a|", "- a\n  - b|", "```\n- a\n- b|\n```", "> - a\n> - b|"]) expect(tab(t)).toBeNull();
    for (const t of ["- a|", "words|", "  words|"]) expect(tab(t, true)).toBeNull();
  });

  it("is one small change, so one Undo takes it back", () => {
    expect(tabIn("- a\n- b", 7, 7, false)).toEqual({ from: 4, to: 4, insert: "  ", selFrom: 9, selTo: 9 });
  });
});
