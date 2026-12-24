// Ticking and making to-dos where a note is written: what a press on a box and Mod+Enter do to the text and the caret.
import { describe, expect, it } from "vitest";
import { checklistOf, tickAt, tickLines, type Ticked } from "../src/insert/tickRules";

/** The text after a change, with "|" at the caret, or "<" and ">" around what is chosen. */
const after = (text: string, t: Ticked | null): string => {
  if (!t) return "nothing";
  const { from, to, insert, selFrom, selTo } = t.edit;
  const now = text.slice(0, from) + insert + text.slice(to);
  return selFrom === selTo ? `${now.slice(0, selFrom)}|${now.slice(selFrom)}` : `${now.slice(0, selFrom)}<${now.slice(selFrom, selTo)}>${now.slice(selTo)}`;
};
const enter = (marked: string): string => {
  const a = marked.search(/[|<]/), plain = marked.replace(/[|<>]/g, ""), z = marked.includes(">") ? marked.indexOf(">") - 1 : a;
  return after(plain, tickLines(plain, a, z));
};
const press = (marked: string): string => { const at = marked.indexOf("|"), plain = marked.replace("|", ""); return after(plain, tickAt(plain, at)); };

describe("a press on the box", () => {
  it("ticks it, unticks it, and leaves the caret there", () => {
    expect(press("Shop\n- [| ] milk\n- [ ] tea")).toBe("Shop\n- [|x] milk\n- [ ] tea");
    expect(press("Shop\n  1. |[x] milk")).toBe("Shop\n  1. |[ ] milk");
  });
  it("is nothing on the words, on a line that is no to-do, and in code", () => {
    expect(press("- [ ] mi|lk")).toBe("nothing");
    expect(press("- [ ] |milk")).toBe("nothing");
    expect(press("|- [ ] milk")).toBe("nothing");
    expect(press("array[|0]")).toBe("nothing");
    expect(press("```\n- [| ] milk\n```")).toBe("nothing");
  });
});

describe("Mod+Enter", () => {
  it("ticks the line of the caret, and unticks it", () => {
    expect(enter("- [ ] mi|lk\n- [ ] tea")).toBe("- [x] mi|lk\n- [ ] tea");
    expect(enter("- [x] milk|")).toBe("- [ ] milk|");
  });
  it("makes a to-do of a plain line, a bullet and a number, with the caret where it was in the words", () => {
    expect(enter("Shop\nmi|lk")).toBe("Shop\n- [ ] mi|lk");
    expect(enter("Shop\n  - milk|")).toBe("Shop\n  - [ ] milk|");
    expect(enter("1. mi|lk")).toBe("1. [ ] mi|lk");
    expect(enter("Shop\n|")).toBe("Shop\n- [ ] |");
  });
  it("takes several lines at once: first all to-dos, then all ticked, then none", () => {
    expect(enter("<Shop\nmilk\n- tea\n\n- [x] rice>")).toBe("<Shop\n- [ ] milk\n- [ ] tea\n\n- [x] rice>");
    expect(enter("Shop\n<- [ ] milk\n- [x] tea>")).toBe("Shop\n<- [x] milk\n- [x] tea>");
    expect(enter("Shop\n<- [x] milk\n- [x] tea>")).toBe("Shop\n<- [ ] milk\n- [ ] tea>");
    // One that ends where the next line starts does not take that line in.
    expect(enter("Shop\n<milk\n>tea")).toBe("Shop\n<- [ ] milk>\ntea");
  });
  it("leaves headings, quotes, tables and code alone", () => {
    for (const line of ["## Ne|xt", "-|--", "```\nle|t\n```"]) expect(enter(line)).toBe("nothing");
    for (const line of ["| a | b |", "> said"]) expect(tickLines(line, 3, 3)).toBeNull();
  });
  it("keeps the line ends a file came with", () => {
    const text = "Shop\r\nmilk\r\n- [ ] tea";
    expect(after(text, tickLines(text, 8, 8))).toBe("Shop\r\n- [ ] mi|lk\r\n- [ ] tea");
  });
});

it("makes a checklist of every line under the title, only for a plain list", () => {
  expect(checklistOf("Shop\nmilk\n- tea\n\n## Later\n1. rice")).toEqual({ text: "Shop\n- [ ] milk\n- [ ] tea\n\n## Later\n1. [ ] rice", made: 3 });
  for (const text of ["Shop", "Shop\nmilk", "Meeting\nWe keep the plan.\nSee you\n- [ ] Ask Sam", `Journal\n${"words ".repeat(40)}\nmore`]) expect(checklistOf(text)).toBeNull();
});
