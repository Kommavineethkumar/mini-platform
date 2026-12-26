// A part of a note, shown in another (liveparts/): which words a line stands for, and the note with them written out.
import { describe, expect, it } from "vitest";
import { backlinksFor, previewOf, type Note } from "../src/core";
import { buildLibrary, leftBehind, readNote, relink } from "../src/connections/model";
import { ADD_CHOICES, asked, askedPart, editFor, showPart, type Edit } from "../src/insert/rules";
import { embedOf, hasEmbeds, partOf, partsToPick, putHere, putOther, takeAway, writeOut } from "../src/liveparts/model";

const note = (id: string, text: string, updatedAt = 1): Note => ({ id, text, createdAt: 1, updatedAt }) as Note;
const KITCHEN = note("n_k", "# Kitchen\n\nNew cupboards.\n\n## Costs\n\n| What | Cost |\n| --- | --- |\n| Doors | 420 |\n\n### Later\n\n- [ ] Tiles\n\n```\n## not a heading\n```\n\n## Plumbing\n\nRosa[^1] does it.\n\n[^1]: Her number is on the fridge.\n");
const HOUSE = note("n_h", "# House\n\n![[Kitchen#Costs]]\n\nWords.");
const all = [KITCHEN, HOUSE, note("n_c", "# C# tips\n\nUse var."), note("n_a", "# A\n\n![[B]]"), note("n_b", "# B\n\nb says\n\n![[A]]")];

describe("the line", () => {
  it("is one that holds nothing else, and a note, not a picture", () => {
    expect(embedOf("![[Kitchen#Costs]]")).toEqual({ link: "Kitchen#Costs" });
    expect(embedOf("  ![[Kitchen|What it costs]] ")).toEqual({ link: "Kitchen", label: "What it costs" });
    for (const l of ["see ![[Kitchen]]", "[[Kitchen]]", "![[photo.png]]", "![[]]"]) expect(embedOf(l)).toBeNull();
    expect(hasEmbeds("```\n![[Kitchen]]\n```")).toBe(false);
  });
});

describe("the words it stands for", () => {
  it("a part goes on to the next heading as high as its own, code left alone", () => {
    const p = partOf(all, "kitchen#costs");
    expect(p?.heading).toBe("Costs");
    expect(p?.text.startsWith("| What")).toBe(true);
    expect(p?.text.endsWith("## not a heading\n```")).toBe(true);
    expect(KITCHEN.text.split("\n")[p?.from ?? -1]).toBe("| What | Cost |");
  });
  it("a whole note is without its title, and one whose title holds a # is whole too", () => {
    expect(partOf(all, "Kitchen")?.text.startsWith("New cupboards.")).toBe(true);
    expect(partOf(all, "C# tips")).toMatchObject({ text: "Use var.", from: 2 });
  });
  it("says what is not there", () => {
    expect(partOf(all, "Garden")).toBeNull();
    expect(partOf(all, "Kitchen#Paint")).toMatchObject({ lost: "Paint", empty: true });
  });
  it("the parts to pick are those a link can name", () => expect(partsToPick(KITCHEN.text)).toEqual([{ heading: "Costs", depth: 0 }, { heading: "Later", depth: 1 }, { heading: "Plumbing", depth: 0 }]));
});

describe("written out", () => {
  it("a part stands under its name, a step under the heading it is in, with the notes it names", () => {
    const w = writeOut("# House\n\n## Rooms\n\n![[Kitchen#Costs]]\n\nMore\n\n![[Kitchen#Plumbing|Water]]", all, "n_h");
    expect(w.from).toEqual(["Kitchen"]);
    expect(w.text).toContain("## Rooms\n\n### Costs\n\n| What");
    expect(w.text).toContain("#### Later");
    expect(w.text).toContain("## not a heading");
    expect(w.text).toContain("### Water\n\nRosa[^1-p2] does it.\n\n[^1-p2]: Her number is on the fridge.");
  });
  it("a note that would hold itself stops, and one that is not there is its name", () => {
    expect(writeOut("# A\n\n![[B]]", all, "n_a").text).toBe("# A\n\n## B\n\nb says\n\n[[A]]");
    expect(writeOut("![[Garden#Beds]]", all).text).toBe("[[Garden#Beds|Garden › Beds]]");
    expect(writeOut("`![[Kitchen]]`", all).text).toBe("`![[Kitchen]]`");
  });
  it("in a box it stays in it", () => expect(writeOut("> [!tip]\n> ![[C# tips]]", all).text).toBe("> [!tip]\n> ## C# tips\n>\n> Use var."));
});

describe("what the card's menu does", () => {
  const text = "# T\n\nbefore\n![[C# tips]]\nafter";
  it("puts the words here, another part, or nothing", () => {
    expect(putHere(text, 3, "![[C# tips]]", all)).toBe("# T\n\nbefore\n\nUse var.\n\nafter");
    expect(putOther(text, 3, "![[C# tips]]", "Kitchen", "Costs")).toBe("# T\n\nbefore\n![[Kitchen#Costs]]\nafter");
    expect(takeAway("a\n\n![[B]]\n\nc", 2, "![[B]]")).toBe("a\n\nc");
    expect(putOther("> [!tip]\n> ![[B]]", 1, "![[B]]", "A")).toBe("> [!tip]\n> ![[A]]");
  });
  it("finds a line that moved, and leaves two alike alone", () => {
    expect(takeAway("new\na\n![[B]]", 0, "![[B]]")).toBe("new\na");
    expect(takeAway("x\n![[B]]\n![[B]]", 0, "![[B]]")).toBeNull();
  });
});

describe("links to a part count as links to the note", () => {
  it("in Linked from, and in Connections", () => {
    expect(backlinksFor(KITCHEN, all).map((n) => n.id)).toEqual(["n_h"]);
    const lib = buildLibrary(all.map(readNote));
    expect(lib.into.get("n_k")?.[0]?.from).toBe("n_h");
    expect(lib.missing).toEqual([]);
  });
  it("a changed title is followed with the heading kept", () => {
    expect(relink("![[Kitchen#Costs]] and [[kitchen|it]] and [[C# tips]]", "kitchen", "Galley")).toBe("![[Galley#Costs]] and [[Galley|it]] and [[C# tips]]");
    const lib = buildLibrary([note("n_k", "# Galley"), HOUSE].map(readNote));
    expect(leftBehind(lib, "n_k", "Kitchen").map((n) => n.id)).toEqual(["n_h"]);
  });
});

describe("writing the line", () => {
  const done = (t: string, e: Edit) => t.slice(0, e.from) + e.insert + t.slice(e.to);
  const at = (t: string) => t.indexOf("/");
  it("/ puts it on a line of its own", () => {
    const e = editFor("part", "words /\nmore", 6, 7, "");
    expect(done("words /\nmore", e)).toBe("words\n\n![[\n\nmore");
    expect(e.selFrom).toBe("words\n\n![[".length);
    expect(done("> [!tip]\n> /", editFor("part", "> [!tip]\n> /", at("> [!tip]\n> /"), at("> [!tip]\n> /") + 1, ""))).toBe("> [!tip]\n> ![[");
    expect(ADD_CHOICES.some((c) => c.id === "part")).toBe(true);
  });
  it("after a title and # its parts are asked for", () => {
    const t = "![[Kitchen#co", now = asked(t, t.length);
    expect(askedPart(now, (x) => x === "Kitchen")).toEqual({ kind: "part", at: 1, query: "co", title: "Kitchen" });
    expect(askedPart(now, () => false)).toBeNull();
    expect(done(t, showPart(t, 1, t.length, "Kitchen", "Costs"))).toBe("![[Kitchen#Costs]]\n\n");
    expect(done("[[Kitchen#", showPart("[[Kitchen#", 0, 10, "Kitchen"))).toBe("[[Kitchen]]");
  });
});

it("in a list, a line that shows a part reads as its name", () => {
  expect(previewOf("# One\n\n![[Kitchen#Costs]]")).toBe("Kitchen › Costs");
  expect(previewOf("# One\n\nSee [[Kitchen]] and ![[Two|that]]")).toBe("See Kitchen and that");
});
