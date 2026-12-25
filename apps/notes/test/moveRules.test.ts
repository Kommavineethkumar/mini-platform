// Moving a line, an item or a part of a note by a key, and a list's start typed twice.
import { describe, expect, it } from "vitest";
import { startTwice } from "../src/insert/listRules";
import { moveIn } from "../src/insert/moveRules";
import type { Edit } from "../src/insert/rules";

/** The text after an edit, with "|" at the caret, or "<" and ">" around what is chosen. */
const after = (text: string, e: Edit | null | undefined): string => {
  if (!e) return "nothing";
  const now = text.slice(0, e.from) + e.insert + text.slice(e.to);
  return e.selFrom === e.selTo ? `${now.slice(0, e.selFrom)}|${now.slice(e.selFrom)}` : `${now.slice(0, e.selFrom)}<${now.slice(e.selFrom, e.selTo)}>${now.slice(e.selTo)}`;
};
const move = (marked: string, by: -1 | 1): string => {
  const a = marked.search(/[|<]/), plain = marked.replace(/[|<>]/g, ""), z = marked.includes(">") ? marked.indexOf(">") - 1 : a;
  return after(plain, moveIn(plain, a, z, by)?.edit);
};
const up = (marked: string) => move(marked, -1), down = (marked: string) => move(marked, 1);

describe("a line", () => {
  it("changes places with the one beside it, and the caret stays in its words", () => {
    expect(up("Plan\none\ntw|o\nthree")).toBe("Plan\ntw|o\none\nthree");
    expect(down("Plan\non|e\ntwo\nthree")).toBe("Plan\ntwo\non|e\nthree");
  });
  it("goes with the others that are chosen", () => {
    expect(down("Plan\no<ne\ntw>o\nthree\nfour")).toBe("Plan\nthree\no<ne\ntw>o\nfour");
    expect(up("Plan\none\n<two\nthree\n>four")).toBe("Plan\n<two\nthree>\none\nfour");
  });
  it("stops under the title, and at the end of the note", () => {
    expect(up("Plan\non|e\ntwo")).toBe("nothing");
    expect(down("Pl|an\none")).toBe("nothing");
    expect(down("Plan\none\ntw|o\n\n")).toBe("nothing");
    expect(up("|")).toBe("nothing");
  });
  it("neither goes into a code block nor leaves one", () => {
    expect(down("Plan\non|e\n```\ntwo\n```")).toBe("nothing");
    expect(up("Plan\n```\ntw|o\nthree\n```")).toBe("nothing");
    expect(down("Plan\n```\ntw|o\nthree\n```")).toBe("Plan\n```\nthree\ntw|o\n```");
  });
});

describe("an item of a list", () => {
  it("takes what is under it along, and passes whole items", () => {
    expect(up("Shop\n- milk\n  - oat\n- te|a\n  - green\n- jam")).toBe("Shop\n- te|a\n  - green\n- milk\n  - oat\n- jam");
    expect(down("Shop\n- mi|lk\n  - oat\n- tea\n  - green\n- jam")).toBe("Shop\n- tea\n  - green\n- mi|lk\n  - oat\n- jam");
  });
  it("leaves the numbers in their places", () => {
    expect(up("Pack\n1. Books\n2. Kitchen\n3. Des|k")).toBe("Pack\n1. Books\n2. Des|k\n3. Kitchen");
    expect(down("Pack\n<1. Books\n2. Kitchen>\n3. Desk")).toBe("Pack\n1. Desk\n<2. Books\n3. Kitchen>");
    expect(up("Pack\n9. Nine\n10. Te|n")).toBe("Pack\n9. Te|n\n10. Nine");
    expect(down("Pack\n1. Books\n   - ol|d\n   - new\n2. Desk")).toBe("Pack\n1. Books\n   - new\n   - ol|d\n2. Desk");
  });
  it("stays in the list it is under", () => {
    expect(up("Shop\n- milk\n  - oa|t\n- tea")).toBe("nothing");
    expect(down("Shop\n- milk\n  - oa|t\n- tea")).toBe("nothing");
  });
});

describe("a heading", () => {
  const note = "Move\n\n## Before\nvan\n\n## Packing\nbooks\n### Kitchen\ncups\n\n## After\ndinner\n";
  it("moves the part with everything under it, and back again", () => {
    const now = "Move\n\n## Packing\nbooks\n### Kitchen\ncups\n\n## Before\nvan\n\n## After\ndinner\n";
    expect(move(note.replace("## Packing", "## Pack|ing"), -1)).toBe(now.replace("## Packing", "## Pack|ing"));
    expect(move(now.replace("## Packing", "## Pack|ing"), 1)).toBe(note.replace("## Packing", "## Pack|ing"));
    expect(moveIn(note, note.indexOf("## P"), note.indexOf("## P"), -1)?.said).toBe("“Packing” moved up.");
  });
  it("goes on under the next heading, and no further than the first and the last place", () => {
    expect(move(note.replace("## Before", "## |Before"), -1)).toBe("nothing");
    expect(move(note.replace("### Kitchen", "### |Kitchen"), 1)).toBe("Move\n\n## Before\nvan\n\n## Packing\nbooks\n## After\ndinner\n\n### |Kitchen\ncups\n");
    expect(move("# |Move\n\n## Before\nvan", 1)).toBe("nothing");
  });
});

describe("a list's start typed twice", () => {
  const space = (marked: string): string => { const at = marked.indexOf("|"), text = marked.replace("|", ""); return after(text, startTwice(text, at)); };
  it.each([
    ["Pack\n1. Books\n2. 2.|", "Pack\n1. Books\n2. |"], ["Pack\n1) Books\n2) 2)|", "Pack\n1) Books\n2) |"], ["Shop\n- milk\n- -|", "Shop\n- milk\n- |"],
    ["Shop\n- [ ] milk\n- [ ] []|", "Shop\n- [ ] milk\n- [ ] |"], ["Shop\n- [x] milk\n- [ ] [ ]|", "Shop\n- [x] milk\n- [ ] |"], ["Shop\n- a\n  * b\n  * *|", "Shop\n- a\n  * b\n  * |"],
  ])("%j becomes %j", (was, now) => expect(space(was)).toBe(now));
  it.each(["Pack\n1. Books\n2. 3.|", "Pack\n2. 2.|", "Shop\n- milk\n- - tea|", "Shop\n- milk\n- -| tea", "Shop\n- milk\n- x|", "Shop\n```\n- a\n- -|\n```"])("%j takes the space as it is", (was) => expect(space(was)).toBe("nothing"));
});
