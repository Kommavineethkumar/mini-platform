// "Move words to another note" (labs), the rules: what a selection or a caret stands for, how it reads where it arrives, what stays.
import { describe, expect, it } from "vitest";
import { applied, foundAgain, leaving, linkFor, offerFor, ownNote, placesIn, titleFor, withPart, type Part } from "../src/move/model";
import { extractWikiLinks, titleOf } from "../src/core";

const DAY = `# Tuesday

Coffee with Ana. The tile supplier can send forty square metres by ship. She leaves on Friday.

## Kitchen
Oak shelves and one long table.

### Paint
- [ ] Order the blue
- [x] Measure the wall

## To do
- Call the bank
- House things
  - [ ] Fix the tap
    - bring the small wrench
  - [ ] Paint the door
- Post the letter

1. First
2. Second
3. Third
4. Fourth

> Slow is smooth.

> — Source: [Smooth](https://a.example/b) · via Browser

| Item | Price |
| --- | ---: |
| Tiles | 40 |

\`\`\`js
# not a heading
- nor an item
\`\`\`
`;
/** The offer for the selection of `words`, or (one "^" in it) the caret. */
const at = (words: string, text = DAY) => {
  const caret = words.indexOf("^"), plain = words.replace("^", ""), from = text.indexOf(plain);
  if (from < 0) throw new Error(`not there: ${plain}`);
  return caret >= 0 ? offerFor(text, from + caret, from + caret) : offerFor(text, from, from + plain.length);
};
const meant = (words: string, text = DAY): Part => { const o = at(words, text), p = o?.parts[o.first]; if (!p) throw new Error("nothing to move"); return p; };
const leave = (part: Part, title: string | null, text = DAY) => applied(text, leaving(text, part, title === null ? null : linkFor(text, part, title)));
const line = (text: string, words: string) => text.split("\n").find((l) => l.includes(words));
const heading = (text: string, title: string) => { const all = placesIn(text), index = all.findIndex((h) => h.title === title), h = all[index]; if (!h) throw new Error("no heading"); return { heading: h, index }; };

describe("what goes", () => {
  it("snaps to whole items with what is under them, sections, tables, code and quotes with their source", () => {
    expect(meant("ouse thi").text).toBe("- House things\n  - [ ] Fix the tap\n    - bring the small wrench\n  - [ ] Paint the door");
    expect(meant("bring the sm^all").text).toBe("    - bring the small wrench");
    expect(meant("the tap\n    - bring").text).toBe("  - [ ] Fix the tap\n    - bring the small wrench");
    expect(meant("Kitc^hen").text).toBe("## Kitchen\nOak shelves and one long table.\n\n### Paint\n- [ ] Order the blue\n- [x] Measure the wall");
    expect(meant("Tiles | 4").text).toBe("| Item | Price |\n| --- | ---: |\n| Tiles | 40 |");
    expect(meant("nor an").text).toBe("```js\n# not a heading\n- nor an item\n```");
    expect(meant("Slow is").text).toBe("> Slow is smooth.\n\n> — Source: [Smooth](https://a.example/b) · via Browser");
    expect(meant("Source: [Smooth]").text).toBe("> Slow is smooth.\n\n> — Source: [Smooth](https://a.example/b) · via Browser");
    expect(["ouse thi", "Kitc^hen", "Tiles | 4", "nor an", "Slow is"].map((w) => meant(w).label)).toEqual(["List item", "Section", "Table", "Code", "Quote"]);
  });

  it("keeps whole words chosen inside a line, and offers the line and the section beside them", () => {
    const text = "# T\n\nIntro.\n\n## Trip\n\nWe leave at nine from the north gate.", o = at("north gate", text);
    expect(o?.parts.map((p) => p.label)).toEqual(["Selected words", "Paragraph", "Section"]);
    expect(o?.first).toBe(0);
    expect(at("eave at ni", text)?.first).toBe(1);
    // The same words of a list item mean the item; the words alone are still a choice.
    expect(at("the bank")?.parts.map((p) => p.text)).toEqual(["the bank", "- Call the bank", expect.stringContaining("## To do")]);
    expect(at("the bank")?.first).toBe(1);
  });

  it("a caret in the text of a section means the section, in an item the item, above every heading the paragraph", () => {
    expect(meant("Oak shel^ves").label).toBe("Section");
    expect(at("Oak shel^ves")?.parts[0]?.text).toBe("Oak shelves and one long table.");
    expect(meant("Call the^ bank").text).toBe("- Call the bank");
    expect(meant("She le^aves").label).toBe("Paragraph");
    const wrapped = "Title\n\none\ntwo\n\nthree";
    expect(offerFor(wrapped, 12, 12)?.parts[0]?.text).toBe("one\ntwo");
  });

  it("leaves the title where it is, however much is selected", () => {
    expect(at("# Tues^day")).toBeNull(); expect(at("Tuesday")).toBeNull();
    expect(offerFor("", 0, 0)).toBeNull(); expect(offerFor("# Only\n\n", 8, 8)).toBeNull();
    const all = offerFor(DAY, 0, DAY.length), part = all?.parts[all.first];
    expect(part?.text.startsWith("Coffee with Ana")).toBe(true); expect(part?.text.endsWith("```")).toBe(true);
    expect(applied(DAY, leaving(DAY, part as Part, "[[All]]"))).toBe("# Tuesday\n\n[[All]]\n");
  });

  it("a selection that ends at the start of a line does not hold that line; blank lines at its ends do not count", () => {
    expect(at("- Call the bank\n")?.parts[0]?.text).toBe("- Call the bank");
    expect(meant("\n\n## Kitchen\nOak").text.startsWith("## Kitchen")).toBe(true);
    expect(at("Friday.\n\n")?.parts.at(-1)?.label).toBe("Paragraph");
  });
});

describe("a note of its own", () => {
  it("takes its title from the heading, which is not said twice, and its parts move up", () => {
    const part = meant("Kitc^hen");
    expect(titleFor(part)).toBe("Kitchen");
    expect(ownNote(part, "Kitchen")).toBe("# Kitchen\n\nOak shelves and one long table.\n\n## Paint\n- [ ] Order the blue\n- [x] Measure the wall");
    // Words the new title does not say are not lost.
    expect(ownNote(part, "House")).toContain("# House\n\n## Kitchen\nOak");
    expect(ownNote(part, "Kitchen plan")).not.toContain("## Kitchen\n");
  });

  it("an item becomes the title of what was under it, a to-do stays a to-do, and list levels start at the edge", () => {
    const part = meant("ouse thi");
    expect(ownNote(part, titleFor(part))).toBe("# House things\n\n- [ ] Fix the tap\n  - bring the small wrench\n- [ ] Paint the door");
    const tap = meant("Fix the t^ap");
    expect(ownNote(tap, titleFor(tap))).toBe("# Fix the tap\n\n- [ ] Fix the tap\n  - bring the small wrench");
    const one = meant("Call the^ bank");
    expect(ownNote(one, titleFor(one))).toBe("# Call the bank");
    expect(ownNote(meant("small wrench\n  - [ ] Paint"), "Two")).toBe("# Two\n\n- bring the small wrench\n- [ ] Paint the door");
  });

  it("proposes short plain titles that a link can say", () => {
    const of = (text: string) => { const o = offerFor(`T\n\n${text}`, 3, 3 + text.length); return titleFor(o?.parts.at(-1) as Part); };
    expect(of("We agreed the dates of the offsite: two days by the lake, twelve people, and Theo asks about the coach.")).toBe("We agreed the dates of the offsite");
    expect(of("A very long line with no pause in it at all that goes on and on for much longer than any title should")).toBe("A very long line with no pause in it at all");
    expect(of("- **Bold** move to [[Lisbon|the coast]]")).toBe("Bold move to the coast");
    expect(of("| A | B |\n|---|---|\n| 1 | 2 |")).toBe("A, B"); expect(of("```\nlet x\n```")).toBe("let x");
    expect(of("***\n\n???")).toBe("");
    for (const t of ["1. Call Ana", "## Plan [draft] | v2"]) { const title = of(t); expect(titleOf(`# ${title}`)).toBe(title); expect(title).not.toMatch(/[[\]|]/); }
  });
});

describe("into another note", () => {
  const HOUSE = "# House\n\nAll of it.\n\n## Rooms\n\n- [ ] Air the attic\n\n### Hall\n\n## Money\n";
  it("goes to the end, or under a heading before the next one, with headings one level below it", () => {
    const part = meant("Kitc^hen"), end = withPart(HOUSE, part, null);
    expect(end).toBe("# House\n\nAll of it.\n\n## Rooms\n\n- [ ] Air the attic\n\n### Hall\n\n## Money\n\n## Kitchen\nOak shelves and one long table.\n\n### Paint\n- [ ] Order the blue\n- [x] Measure the wall\n");
    expect(withPart(HOUSE, part, heading(HOUSE, "Rooms"))).toContain("- [ ] Air the attic\n\n### Kitchen\nOak shelves and one long table.\n\n#### Paint\n- [ ] Order the blue\n- [x] Measure the wall\n\n### Hall");
    expect(withPart("Shopping\n\nmilk", meant("### Pa^int"), null)).toBe("Shopping\n\nmilk\n\n## Paint\n- [ ] Order the blue\n- [x] Measure the wall");
  });

  it("a list goes on from a list like it; a numbered one keeps counting", () => {
    expect(withPart(HOUSE, meant("Fix the t^ap"), heading(HOUSE, "Rooms"))).toContain("- [ ] Air the attic\n- [ ] Fix the tap\n  - bring the small wrench\n\n### Hall");
    expect(withPart(HOUSE, meant("Call the^ bank"), heading(HOUSE, "Money"))).toBe(`${HOUSE.trimEnd()}\n- Call the bank\n`);
    expect(withPart("# N\n\n1. a\n2. b", meant("Third\n4. Fourth"), null)).toBe("# N\n\n1. a\n2. b\n3. Third\n4. Fourth");
    expect(withPart("# N\n\ntext", meant("Third\n4. Fourth"), null)).toBe("# N\n\ntext\n\n1. Third\n2. Fourth");
  });

  it("does not repeat a heading that is there already, and says when the heading is gone", () => {
    const notes = "# Notes\n\n## Kitchen\n\nOld plan.\n\n## Garden";
    expect(withPart(notes, meant("Kitc^hen"), heading(notes, "Kitchen"))).toBe("# Notes\n\n## Kitchen\n\nOld plan.\n\nOak shelves and one long table.\n\n### Paint\n- [ ] Order the blue\n- [x] Measure the wall\n\n## Garden");
    expect(withPart("# Notes\n\n## Garden", meant("Kitc^hen"), heading(notes, "Kitchen"))).toBeNull();
  });

  it("every line of what went is there, whatever it is", () => {
    for (const w of ["Kitc^hen", "ouse thi", "Tiles | 4", "nor an", "Slow is", "Third\n4. Fourth", "She le^aves"]) {
      const part = meant(w), all = (t: string) => t.split("\n").map((l) => l.replace(/^[\s#]*(?:\d+\. )?/, "")).filter(Boolean);
      for (const text of [withPart(HOUSE, part, null) ?? "", ownNote(part, "Zzz")]) expect(all(text)).toEqual(expect.arrayContaining(all(part.text)));
    }
  });
});

describe("what stays", () => {
  it("a list item stays one, a section keeps its heading, words inside a line stay as they read", () => {
    expect(line(leave(meant("ouse thi"), "House"), "[[")).toBe("- [[House]]");
    expect(line(leave(meant("Fix the t^ap"), "House"), "[[")).toBe("  - [[House]]");
    expect(leave(meant("Kitc^hen"), "Kitchen")).toContain("Friday.\n\n## [[Kitchen]]\n\n## To do");
    expect(line(leave(meant("Kitc^hen"), "House"), "[[")).toBe("## [[House|Kitchen]]");
    expect(line(leave(meant("Tiles | 4"), "Prices"), "[[")).toBe("[[Prices]]");
    expect(line(leave(meant("tile supplier"), "Lisbon"), "[[")).toBe("Coffee with Ana. The [[Lisbon|tile supplier]] can send forty square metres by ship. She leaves on Friday.");
    expect(line(leave(meant("The tile supplier can send forty square metres by ship."), "Tiles"), "[[")).toBe("Coffee with Ana. [[Tiles|The tile supplier can send forty square metres by ship]]. She leaves on Friday.");
    expect(line(leave(meant("Coffee with Ana. The tile supplier can send forty square metres by ship."), "Tiles"), "[[")).toBe("[[Tiles]]. She leaves on Friday.");
    for (const w of ["ouse thi", "Kitc^hen", "tile supplier"]) expect(extractWikiLinks(leave(meant(w), "House"))).toEqual(["House"]);
  });

  it("nothing: the lines close up, and numbers follow on", () => {
    expect(leave(meant("Kitc^hen"), null)).toContain("She leaves on Friday.\n\n## To do\n- Call the bank");
    expect(leave(meant("ouse thi"), null)).toContain("- Call the bank\n- Post the letter\n\n1. First");
    expect(leave(meant("Sec^ond"), null)).toContain("1. First\n2. Third\n3. Fourth\n");
    expect(leave(meant("Second\n3. Third"), "N")).toContain("1. First\n2. [[N]]\n3. Fourth\n");
    expect(leave(meant("The tile supplier can send forty square metres by ship."), null)).toContain("Coffee with Ana. She leaves on Friday.");
    expect(leave(meant("nor an"), null).endsWith("| Tiles | 40 |\n")).toBe(true);
  });

  it("puts the caret after what stayed, and changes only that place", () => {
    const part = meant("ouse thi"), e = leaving(DAY, part, "- [[House]]");
    expect(applied(DAY, e).slice(0, e.selFrom).endsWith("- [[House]]")).toBe(true);
    expect(e.from).toBeGreaterThanOrEqual(part.from); expect(e.to).toBeLessThanOrEqual(part.to);
  });

  it("a link in a table cell has no words of its own, which would end the cell", () => {
    const cell = at("Tiles")?.parts[0] as Part;
    expect(cell.kind).toBe("words"); expect(linkFor(DAY, cell, "Lisbon")).toBe("[[Lisbon]]");
  });
});

it("a very long note is read in good time", () => {
  const text = `# Long\n\n${Array.from({ length: 6_000 }, (_, i) => (i % 40 ? `${"  ".repeat(i % 4)}- item ${i} with some words` : `## Part ${i}`)).join("\n")}`;
  const from = performance.now(), all = offerFor(text, 0, text.length), part = all?.parts[0] as Part;
  leaving(text, part, linkFor(text, part, "X")); withPart(text, part, null); offerFor(text, 100_000, 100_000);
  console.log(`6,000 lines: ${(performance.now() - from).toFixed(0)} ms`);
  expect(performance.now() - from).toBeLessThan(1_500);
});

it("finds the part again in a text that changed, only when it is there once", () => {
  const part = meant("Call the^ bank");
  expect(foundAgain(`x\n${DAY}`, part)?.from).toBe(part.from + 2);
  expect(foundAgain(`${DAY}\n- Call the bank`, part)).toBeNull(); expect(foundAgain("gone", part)).toBeNull();
});
