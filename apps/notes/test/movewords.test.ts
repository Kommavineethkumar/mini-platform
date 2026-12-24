// "Move words to another note" (labs): which lines go, how they read where they arrive, the note without them, and the notes
// and places that are offered.
import { describe, expect, it } from "vitest";
import { findNoteByTitle, titleOf, view, type NoteView } from "../src/core";
import { digest, foundRows, keptOf, lastRows, recentRows, sharing, withPlace } from "../src/movewords/find";
import { around, firstWords, lf, newNote, newTitle, placeIn, spotIndex, spotsOf, takeAgain, takeAt, without, type At, type Take } from "../src/movewords/model";

const DAY = `Everything

Call the plumber about the sink, he is free on Tuesday.
Ask for the invoice too.

- [ ] Sand the cupboard doors
  - [x] Buy sandpaper
  - [ ] Borrow the sander
- [ ] Order paint

## Trip
Ferry at nine.

### Pack
- Boots
- Rain coats

## Ideas

| What | Cost |
| --- | --- |
| Lamp | 40 |

\`\`\`
# not a heading
\`\`\`
`;
const at = (text: string, words: string) => { const i = text.indexOf(words); if (i < 0) throw new Error(`no ${words}`); return i; };
const caret = (words: string, text = DAY) => takeAt(text, at(text, words), at(text, words));
const sel = (from: string, to: string, text = DAY) => takeAt(text, at(text, from), at(text, to) + to.length);
const took = (t: Take | string): Take => { if (typeof t === "string") throw new Error(t); return t; };
const placed = (text: string, where: At, moved: string) => placeIn(text, where, moved.split("\n"))?.text;

describe("what goes", () => {
  it("a caret takes its paragraph, its item with what is under it, its part, its table, its code", () => {
    expect(took(caret("invoice")).lines).toEqual(["Call the plumber about the sink, he is free on Tuesday.", "Ask for the invoice too."]);
    expect(took(caret("Sand the")).lines).toEqual(["- [ ] Sand the cupboard doors", "  - [x] Buy sandpaper", "  - [ ] Borrow the sander"]);
    expect(took(caret("Borrow")).lines).toEqual(["- [ ] Borrow the sander"]);
    expect(took(caret("Trip")).what).toBe("the part “Trip”");
    expect(took(caret("Trip")).lines.at(-1)).toBe("- Rain coats");
    expect(took(caret("Lamp")).what).toBe("a table");
    expect(took(caret("not a heading")).lines).toEqual(["```", "# not a heading", "```"]);
  });
  it("chosen lines go whole, a last item with what is under it", () => {
    expect(took(sel("he is", "Tuesday")).lines).toEqual(["Call the plumber about the sink, he is free on Tuesday."]);
    expect(took(sel("invoice", "cupboard")).lines).toHaveLength(5);
    expect(took(sel("Sand the", "paint")).what).toBe("4 to-dos");
    expect(took(sel("Boots", "Rain")).what).toBe("2 list items");
    // A selection that ends at the start of the next line does not hold that line.
    expect(took(takeAt("Title\n\none\ntwo\n", 7, 11)).lines).toEqual(["one"]);
  });
  it("the title stays; an empty line takes the words right above it, or nothing", () => {
    expect(caret("Everything")).toBe("title");
    expect(takeAt("# Trip\n\nBoots", 3, 3)).toBe("title");
    expect(took(takeAt("# Trip\n\nBoots\n\n", 14, 14)).lines).toEqual(["Boots"]);
    expect(takeAt("", 0, 0)).toBe("nothing");
    expect(takeAt("Title\n\n\n\nx", 7, 7)).toBe("nothing");
    const whole = took(takeAt(DAY, 0, DAY.length));
    expect([whole.all, whole.from]).toEqual([true, 0]);
  });
  it("in Preview whole blocks go; the words are said in short", () => {
    expect(took(takeAt(DAY, at(DAY, "Call"), at(DAY, "Call") + 1, true)).lines).toHaveLength(2);
    expect(firstWords(took(sel("Sand the", "paint")).lines, 40)).toBe("Sand the cupboard doors · Buy sandpaper…");
  });
  it("chosen in the middle of a level: the items stand at the edge", () => {
    expect(took(sel("Buy sand", "Order")).lines).toEqual(["- [x] Buy sandpaper", "- [ ] Borrow the sander", "- [ ] Order paint"]);
  });
});

describe("the note they leave", () => {
  it("blank lines close up, and the caret stands by the next words", () => {
    const left = without(DAY, took(caret("invoice")));
    expect(left.text.startsWith("Everything\n\n- [ ] Sand")).toBe(true);
    expect(left.text.slice(left.at).startsWith("- [ ] Sand")).toBe(true);
    expect(without("# A\n\none\n\ntwo\n", took(takeAt("# A\n\none\n\ntwo\n", 10, 10)))).toEqual({ text: "# A\n\none\n", at: 8 });
    expect(without("# A\n\none", took(takeAt("# A\n\none", 5, 5)))).toEqual({ text: "# A", at: 3 });
    expect(without(DAY, took(takeAt(DAY, 0, DAY.length))).text.trim()).toBe("");
  });
  it("a numbered list counts on, and a link takes the place and mark of what went", () => {
    const n = "T\n\n1. one\n2. two\n3. three\n4. four\n", t = took(takeAt(n, 11, 11));
    expect(without(n, t).text).toBe("T\n\n1. one\n2. three\n3. four\n");
    expect(without(n, t, "Trip").text).toBe("T\n\n1. one\n2. [[Trip]]\n3. three\n4. four\n");
    expect(without(DAY, took(caret("Order")), "Kitchen").text).toContain("sander\n- [[Kitchen]]\n\n## Trip");
    expect(without(DAY, took(caret("invoice")), "House").text.startsWith("Everything\n\n[[House]]\n\n- [ ] Sand")).toBe(true);
  });
  it("two paragraphs a list stood between stay two", () => {
    const t = "T\n\nabove\n- a\nbelow";
    expect(without(t, took(takeAt(t, 10, 10))).text).toBe("T\n\nabove\n\nbelow");
  });
  it("Windows line ends stay", () => {
    const crlf = DAY.replace(/\n/g, "\r\n"), left = without(crlf, took(caret("invoice")));
    expect(left.text).toBe(without(DAY, took(caret("invoice"))).text.replace(/\n/g, "\r\n"));
    expect(left.text.slice(left.at).startsWith("- [ ] Sand")).toBe(true);
  });
  it("found again when the note changed around it, not when the words did or stand there twice", () => {
    const t = took(caret("Order"));
    expect(takeAgain(DAY, t, `${DAY.replace("Everything", "Everything\n\nNew line")}`)?.from).toBe(t.from + 2);
    expect(takeAgain(DAY, t, DAY.replace("Order paint", "Order oil"))).toBeNull();
    expect(takeAgain(DAY, t, `${DAY}\n- [ ] Order paint`)).toBeNull();
  });
});

describe("where they arrive", () => {
  const KITCHEN = "# Kitchen\n\nNew cupboards by May.\n\n## Paint\n* Two greens to try\n\n### Walls\nSoft white.\n\n## To do\n1. Measure\n2. Order\n\n## Later\n";
  it("lists every place; a heading that is gone falls to the end", () => {
    expect(spotsOf(KITCHEN).map((s) => `${"-".repeat(s.depth)}${s.label}`)).toEqual(["At the start", "Paint", "-Walls", "To do", "Later", "At the end"]);
    expect(spotIndex(spotsOf(KITCHEN), { title: "to do", line: 99 })).toBe(3);
    expect(spotIndex(spotsOf(KITCHEN), { title: "Gone", line: 1 })).toBe(5);
    expect(spotsOf("Only words").map((s) => s.at)).toEqual(["start", "end"]);
  });
  it("under a heading: after its own text, above the headings in it, with the marks of the list there", () => {
    expect(placed(KITCHEN, { title: "Paint", line: 4 }, "- [x] Buy brushes\n- Tape")).toContain("## Paint\n* Two greens to try\n* [x] Buy brushes\n* Tape\n\n### Walls");
    expect(placed(KITCHEN, { title: "To do", line: 9 }, "- a\n  - b\n- c")).toContain("2. Order\n3. a\n  - b\n4. c\n\n## Later");
    expect(placed(KITCHEN, { title: "Later", line: 13 }, "Soap.")).toBe(`${KITCHEN}\nSoap.\n`);
    expect(placed(KITCHEN, { title: "Paint", line: 4 }, "A paragraph.")).toContain("greens to try\n\nA paragraph.\n\n### Walls");
    expect(placeIn(KITCHEN, { title: "Gone", line: 4 }, ["x"])).toBeNull();
  });
  it("a plain item among to-dos becomes one, ticks stay, numbers become the list's bullets", () => {
    expect(placed("Shop\n\n- [ ] Eggs", "end", "1. Milk\n2. [x] Bread")).toBe("Shop\n\n- [ ] Eggs\n- [ ] Milk\n- [x] Bread");
    expect(placed("Shop\n\n- Eggs\n\n- Flour\n", "end", "- [x] Milk")).toBe("Shop\n\n- Eggs\n\n- Flour\n\n- [x] Milk\n");
    expect(placed("Shop\n\n1. a\n1. b\n", "end", "- c\n- d")).toBe("Shop\n\n1. a\n1. b\n1. c\n1. d\n");
  });
  it("after an item with several under it: beside the item, not under it", () => {
    expect(placed("T\n\n1. a\n2. b\n  - c\n  - d\n    more", "end", "- x\n  - y")).toBe("T\n\n1. a\n2. b\n  - c\n  - d\n    more\n3. x\n  - y");
  });
  it("at the start: under the title, and the numbers of the list there count on", () => {
    expect(placed("# T\n\n1. a\n2. b\n", "start", "- x\n- y")).toBe("# T\n\n1. x\n2. y\n3. a\n4. b\n");
    expect(placed("T", "start", "words")).toBe("T\n\nwords");
    expect(placed("", "end", "words")).toBe("words");
  });
  it("headings go down only as far as it takes, never those in code", () => {
    expect(placed(KITCHEN, { title: "Paint", line: 4 }, "## Doors\nOak\n### Knobs\n```\n# x\n```")).toContain("### Doors\nOak\n#### Knobs\n```\n# x\n```\n\n### Walls");
    expect(placed(KITCHEN, "end", "## Doors")).toContain("\n## Doors");
    expect(placed(KITCHEN, "end", "# Doors")).toContain("\n## Doors");
    expect(placed("Plain title\n\nwords", "end", "# Doors")).toBe("Plain title\n\nwords\n\n# Doors");
  });
  it("a code block nobody closed takes nothing in, there or here", () => {
    expect(placed("T\n\n```\ncode", "end", "- a")).toBe("T\n\n```\ncode\n```\n\n- a");
    expect(placed("T\n\n## A\n\n## B", { title: "A", line: 2 }, "```\nx")).toBe("T\n\n## A\n\n```\nx\n```\n\n## B");
  });
  it("Windows line ends are kept, and the new lines are the ones named", () => {
    const p = placeIn(KITCHEN.replace(/\n/g, "\r\n"), { title: "Paint", line: 4 }, ["- a", "- b"]);
    expect(/[^\r]\n/.test(p?.text ?? "\n")).toBe(false);
    expect(p?.text.split("\r\n").slice(p.from, p.to)).toEqual(["* a", "* b"]);
    const look = around(p ?? { text: "", from: 0, to: 0 });
    expect(look.text.split("\n").slice(look.from, look.to)).toEqual(["* a", "* b"]);
    expect(look.text.startsWith("## Paint") || look.text.startsWith("# Kitchen")).toBe(true);
  });
  it("whatever is moved: every word of both notes is still there once, in order", () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)] as T;
    let n = 0;
    const line = () => { const w = `w${n++}`; return pick([w, `- ${w}`, `  - ${w}`, `- [x] ${w}`, `1. ${w}`, `2. ${w}`, `## ${w}`, `### ${w}`, "", "", `> ${w}`, `| ${w} | b |\n| --- | --- |\n| c | d |`, `\`\`\`\n${w}\n\`\`\``, "  "]); };
    const note = () => Array.from({ length: 1 + Math.floor(rnd() * 14) }, line).join("\n") + pick(["", "\n"]);
    const said = (t: string) => t.match(/w\d+/g) ?? [];
    for (let k = 0; k < 3000; k++) {
      const eol = pick(["\n", "\r\n"]), from = `Title\n${note()}`, to = `# To\n${note()}`.replace(/\n/g, eol);
      const a = Math.floor(rnd() * from.length), b = pick([a, Math.min(from.length, a + Math.floor(rnd() * 40))]), t = takeAt(from, a, b);
      if (typeof t === "string") continue;
      const left = without(from.replace(/\n/g, eol), t), where = pick(spotsOf(to)).at, p = placeIn(to, where, t.lines);
      if (!p) throw new Error("no place");
      expect([...said(left.text), ...said(t.lines.join("\n"))].sort()).toEqual(said(from).sort());
      const now = p.text.split(eol), fresh = now.slice(p.from, p.to).join("\n");
      expect(said(fresh)).toEqual(said(t.lines.join("\n")));
      expect(said([...now.slice(0, p.from), ...now.slice(p.to)].join("\n"))).toEqual(said(to));
      expect((fresh.match(/\[x\]/g) ?? []).length).toBe((t.lines.join("\n").match(/\[x\]/g) ?? []).length);
      if (eol === "\r\n") expect(/[^\r]\n/.test(p.text + left.text)).toBe(false);
      expect(/\n\s*$/.test(lf(p.text))).toBe(/\n\s*$/.test(lf(to)));
      expect(left.at).toBeLessThanOrEqual(left.text.length);
    }
  });
});

describe("a new note", () => {
  it("its first line is the title; a list gets one from its first item and stays whole", () => {
    expect(newNote(["Ferry times", "Nine and noon."])).toBe("Ferry times\nNine and noon.");
    expect(newNote(["### Pack", "Boots", "#### Kids", "## Later"])).toBe("# Pack\nBoots\n## Kids\n## Later");
    expect(newNote(["- [x] Buy sandpaper", "- [ ] Paint"])).toBe("# Buy sandpaper\n\n- [x] Buy sandpaper\n- [ ] Paint");
    expect(newTitle(["words"], "  Summer   trip ")).toBe("Summer trip");
    expect(newNote(["# A"], "Summer trip")).toBe("# Summer trip\n\n## A");
    const n = view({ id: "n_1", text: newNote(["- [ ] **Paint** it"]), pinned: false, createdAt: 1, updatedAt: 1 });
    expect(findNoteByTitle([n], newTitle(["- [ ] **Paint** it"]))).toBe(n);
    expect(titleOf(newNote(["```", "x", "```"]))).not.toBe("Untitled");
  });
});

describe("which notes and places", () => {
  const note = (id: string, text: string, updatedAt = 1, more: Partial<NoteView> = {}): NoteView => ({ ...view({ id, text, pinned: false, createdAt: 1, updatedAt }), ...more });
  const notes = [note("n_a", "# Kitchen\n\nCupboards.\n\n## Paint\nGreen", 5), note("n_b", "# Trip\n\n## Pack\nBoots and the kitchen knife", 9), note("n_c", "Everything", 10), note("n_d", "# Old kitchen", 2), note("n_e", "gone", 11, { trashedAt: 3 })];
  it("typing finds titles first, then headings (with their note's title), then words", () => {
    const rows = foundRows(notes, "kitchen", "n_c").rows;
    expect(rows.map((r) => r.title)).toEqual(["Kitchen", "Old kitchen", "Trip"]);
    const paint = foundRows(notes, "kitchen paint", "n_c").rows[0];
    expect([paint?.title, paint?.sub, paint?.at]).toEqual(["Kitchen", "under “Paint”", { title: "Paint", line: 4 }]);
    expect(foundRows(notes, "gone", "n_c").rows).toEqual([]);
    expect(foundRows(notes, "everything", "n_c").rows).toEqual([]);
  });
  it("the places used last come first, as they are now; the newest notes after, never this one", () => {
    const by = new Map(notes.map((n) => [n.id, n]));
    let places = keptOf({ places: [{ id: "n_a", at: { title: "paint", line: 0 } }, { id: "n_x", at: "end" }, { id: "n_b", at: { title: "Gone", line: 2 } }, 7, null, { id: "n_a", at: "nowhere" }] }).places;
    expect(lastRows(by, places, "n_c").map((r) => `${r.title} ${r.sub}`)).toEqual(["Kitchen under “Paint”", "Trip at the end"]);
    places = withPlace(places, { id: "n_b", at: "end" });
    places = withPlace(places, { id: "n_b", at: "end" });
    expect(lastRows(by, places, "n_c").map((r) => r.title)).toEqual(["Trip", "Kitchen"]);
    expect(recentRows(notes, new Set(["n_c", "n_a"]), () => "").map((r) => r.id)).toEqual(["n_b", "n_d"]);
    expect(keptOf("nonsense")).toEqual({ places: [], link: false });
  });
  it("offers the notes that share words with what goes, and says which", () => {
    const known = notes.slice(0, 2).map((n) => ({ id: n.id, updatedAt: n.updatedAt, digest: digest(n.text) }));
    expect(sharing(["- [ ] Sand the kitchen cupboards"], known)[0]).toEqual({ id: "n_a", why: "Shares: kitchen, cupboards" });
    expect(sharing(["see [[Trip]]"], known)).toEqual([{ id: "n_b", why: "Linked in these words" }]);
    expect(sharing(["nothing alike"], known)).toEqual([]);
  });
});
