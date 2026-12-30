// A frame or a board as a note, read back and brought up to date (copyNote.ts, copyBoard.ts): what is written, what is read out of notes
// people have gone on writing in, that an edit touches only its own words, and the whole way round on real boards and real text.
import { describe, expect, it } from "vitest";
import type { SourceRef } from "@mini/sdk";
import { boardOps, holdsBesides, readBoardWords } from "../src/copyBoard";
import { editNote, noteSide, overWords, readNote, sameInNote, writeNote, type NoteItem } from "../src/copyNote";
import type { CopyLine } from "../src/copies";
import { boardEdits, changeCount, changeSign, compare, firstPicks, nextBase, otherEdits, tidy, type OtherEdit, type Picks } from "../src/inStep";
import { transact, type BoxShape, type Doc, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const id = (s: string) => s as ShapeId;
const box = (kind: BoxShape["kind"], x: number, y: number, text: string, more: Partial<BoxShape> & { in?: string } = {}): BoxShape => {
  const { in: parent, ...rest } = more;
  return { kind, parent: { id: parent ? id(parent) : "root", pos: `V${String(++pos).padStart(6, "0")}V` }, x, y, w: 200, h: 120, rot: 0, fill: "accent", stroke: "accent", text, ...rest };
};
let pos = 0;
const page: SourceRef = { kind: "page", url: "https://example.org/venues", title: "Venues in town", quote: "It seats 200." };
const doc = (shapes: Record<string, Shape>): Doc => new Map(Object.entries(shapes).map(([k, v]) => [id(k), v]));
const plan = () => doc({
  "f:1": box("frame", 0, 0, "Launch plan", { w: 500, h: 600 }),
  "a:1": box("sticky", 24, 32, "Book the venue", { in: "f:1" }),
  "a:2": box("sticky", 248, 32, "Call the caterer\nask about nuts", { in: "f:1" }),
  "a:3": box("text", 24, 200, "We open the doors at nine.", { in: "f:1" }),
  "a:4": box("sticky", 24, 340, "It seats 200.\nVenues in town", { in: "f:1", source: page }),
  "g:1": box("frame", 700, 0, "Later", { w: 500, h: 300 }),
  "b:1": box("sticky", 24, 32, "Thank everyone", { in: "g:1" }),
  "r:1": box("sticky", 1400, 0, "On its own"),
});
const sourceOf = (d: Doc) => (s: ShapeId): SourceRef | null => ((d.get(s) as BoxShape | undefined)?.source as SourceRef | undefined) ?? null;
function reading(d: Doc, scope: ShapeId | null, was: readonly CopyLine[] = []) {
  const layout = new Layout(d);
  return { layout, read: readBoardWords({ doc: d, tree: layout.tree, bounds: (s) => layout.bounds(s), sourceOf: sourceOf(d), frameName: () => "Frame 2" }, scope, was) };
}
const write = (d: Doc, scope: ShapeId | null, title = "My board") => { const { read } = reading(d, scope); return writeNote(read.title ?? title, read.groups, scope); };
function look(d: Doc, scope: ShapeId | null, base: readonly CopyLine[], text: string, title = "My board") {
  const { layout, read } = reading(d, scope, base), note = readNote(text, { title: read.title ?? title });
  return { layout, read, note, step: compare({ base, board: read.lines, other: noteSide(note), top: scope, same: sameInNote, holds: (f) => holdsBesides(d, layout.tree, read.items, f) }) };
}
let made = 0;
const base = (r: ReturnType<typeof bring>) => nextBase(r.step, r.picks, r.made);
function bring(d: Doc, scope: ShapeId | null, base: readonly CopyLine[], text: string, pick: (s: ReturnType<typeof look>["step"]) => Picks) {
  const l = look(d, scope, base, text), picks = pick(l.step);
  const next = editNote(l.note, otherEdits(l.step, picks), (s) => l.read.items.get(s) ?? null);
  const out = boardOps({ doc: d, tree: l.layout.tree, bounds: (s) => l.layout.bounds(s), sourceOf: sourceOf(d), scope, edits: boardEdits(l.step, picks), nextId: () => id(`n:${++made}`) });
  return { text: next, ops: out.ops, made: out.made, doc: transact(d, out.ops).doc, step: l.step, picks };
}
const all = (s: ReturnType<typeof look>["step"]): Picks => new Map(s.changes.filter((c) => !c.blocked).map((c) => [c.id, c.to ? true : "board"] as const));
const textAt = (d: Doc, s: string) => (d.get(id(s)) as BoxShape | undefined)?.text;

const PLAN = `# Launch plan

- Book the venue
- Call the caterer
  ask about nuts

We open the doors at nine.

> It seats 200.

> — Source: [Venues in town](https://example.org/venues) · via Browser
`;

describe("What is written", () => {
  it("a frame is a title and its lines, a passage a quote with its source", () => {
    const { text, lines } = write(plan(), id("f:1"));
    expect(text).toBe(PLAN);
    expect(lines).toEqual([
      { shape: "f:1", frame: "f:1", words: "Launch plan" }, { shape: "a:1", frame: "f:1", words: "Book the venue" }, { shape: "a:2", frame: "f:1", words: "Call the caterer\nask about nuts" },
      { shape: "a:3", frame: "f:1", words: "We open the doors at nine." }, { shape: "a:4", frame: "f:1", words: "It seats 200." },
    ]);
  });

  it("a whole board says what stands outside the frames first, and a frame with nothing in it and no name is left out", () => {
    const d = new Map(plan());
    d.set(id("e:1"), box("frame", 0, 900, ""));
    d.set(id("e:2"), box("frame", 0, 1900, "Someday"));
    expect(write(d, null).text).toBe(`# My board\n\n- On its own\n\n#${PLAN}\n## Later\n\n- Thank everyone\n\n## Someday\n`);
  });

  it("what is written reads back as the same lines, whatever the words look like", () => {
    const odd = ["- one\n- two", "1. First\n2. Second", "# Not a heading", "> not a quote", "[ ] buy milk", "```\ncode", "| a | b |", "---", "***", "C:\\-dir\\_x_", "**loud** and __so__", "snake_case_name", "a\n\nb", "  spaced   out  ", "— Source: me", "日本語のメモ", "[link](https://a.b)", "Issue #", "-", "1)", "![x](y.png)", "tab\there"];
    for (const kind of ["sticky", "text"] as const) {
      const d = doc({ "f:1": box("frame", 0, 0, "Odd # ones #"), ...Object.fromEntries(odd.map((w, i) => [`o:${i}`, box(kind, 20, 150 * i, w, { in: "f:1" })])) });
      const { text, lines } = write(d, id("f:1"));
      const { step } = look(d, id("f:1"), lines, text);
      expect(step.changes.map((c) => [c.kind, c.before, c.after]), kind).toEqual([]);
      expect(lines).toHaveLength(odd.length + 1);
    }
  });

  it("a link's card is an item that carries the link", () => {
    const link: SourceRef = { kind: "page", url: "https://example.org/a_(b)", title: "All [the] venues" };
    const d = doc({ "f:1": box("frame", 0, 0, "Links"), "l:1": box("sticky", 0, 0, "All [the] venues\nexample.org", { in: "f:1", source: link }) });
    const { text, lines } = write(d, id("f:1"));
    expect(text).toBe("# Links\n\n- [All (the) venues](https://example.org/a_%28b%29)\n");
    expect(look(d, id("f:1"), lines, text).step.changes).toEqual([]);
  });
});

describe("What is read", () => {
  const kinds = (text: string, title: string | null = null) => readNote(text, { title }).blocks.map((b) => [b.group, b.kind, b.words]);
  it("lists, numbers, boxes, paragraphs, quotes and what stands under an item", () => {
    expect(kinds("* one\n+ two\n3. three\n- [x] done\n- [ ] open\n  - part\n  - [x] ticked part\n\n  more\nA line\nof words\n> said\n> twice\n\n\tstill words\n")).toEqual([
      ["g0", "item", "one"], ["g0", "item", "two"], ["g0", "item", "three"], ["g0", "item", "done"], ["g0", "item", "open\n- part\n- ticked part\nmore"],
      ["g0", "text", "A line\nof words"], ["g0", "quote", "said\ntwice"], ["g0", "text", "still words"],
    ]);
  });
  it("headings of any level start a group; the first line is the title only when it is one", () => {
    const heads = (t: string, title: string | null) => readNote(t, { title }).groups.map((g) => g.title);
    expect(heads("# Plan\n\n### Deep ##\n# Another", "Plan")).toEqual(["Plan", "Deep", "Another"]);
    expect(heads("## Later\n- a", "Plan")).toEqual([null, "Later"]);
    expect(heads("Plan\n\n- a", "Plan")).toEqual(["Plan"]);
    expect(heads("Something else\n\n- a", "Plan")).toEqual([null]);
    expect(heads("", "Plan")).toEqual([null]);
    expect(heads("\n\n", "Plan")).toEqual([null]);
    expect(heads("# ", "Plan")).toEqual([null]);
  });
  it("code, tables and pictures are left alone, each as one; an item not written yet and a line across are nothing", () => {
    expect(kinds("```js\n- a\n\n# b\n```\n| a | b |\n|---|---|\n| 1 | 2 |\n![Map](Pictures/map.png)\n- \n- [ ] \n-\n---\n")).toEqual([
      ["g0", "apart", "```js\n- a\n# b\n```"], ["g0", "apart", "| a | b |\n|---|---|\n| 1 | 2 |"], ["g0", "apart", "![Map](Pictures/map.png)"],
    ]);
    expect(kinds("```\nnever closed\n- a")).toEqual([["g0", "apart", "```\nnever closed\n- a"]]);
  });
  it("a tick or a bold word is not a change", () => {
    const { lines } = write(plan(), id("f:1")), text = PLAN.replace("- Book the venue", "- [x] Book the **venue**").replace("- Call", "* Call").replace("nine", "[nine](https://example.org)");
    expect(look(plan(), id("f:1"), lines, text).step.changes).toEqual([]);
  });
  it("a row that says the same keeps its own characters", () => {
    expect(overWords("**A**\n\nB\nC", "A\nB changed\nC")).toBe("**A**\nB changed\nC");
    expect(overWords("A\n\nB", "A\nB\nC")).toBe("A\n\nB\nC");
    expect(overWords("A", "")).toBe("");
  });
});

describe("Changing a note", () => {
  const NOTE = "# Launch plan\r\n\r\nWritten by hand.  \r\n\r\n*  [x] Book the venue\r\n*  [ ] Call the caterer\r\n   ask about nuts\r\n\r\n\r\n```\r\n- keep\r\n```\r\n\r\n## Later   \r\n3. Thank everyone\r\n4. Sleep";
  const edit = (edits: OtherEdit[], text = NOTE, item: Partial<NoteItem> = {}) => editNote(readNote(text, { title: "Launch plan" }), edits, () => item);
  const keyOf = (words: string, text = NOTE) => readNote(text, { title: "Launch plan" }).blocks.find((b) => b.words.startsWith(words))?.key ?? "";
  const top = { id: "f:1", frame: id("f:1"), group: "g0", title: "Launch plan" }, later = { id: "g:1", frame: id("g:1"), group: "g1", title: "Later" };

  it("replaces the words and nothing else, whatever the line ends are", () => {
    expect(edit([{ do: "words", key: keyOf("Book"), words: "Book the big venue" }])).toBe(NOTE.replace("Book the venue", "Book the big venue"));
    expect(edit([{ do: "words", key: keyOf("Call"), words: "Call the caterer\nask about nuts and milk" }])).toBe(NOTE.replace("nuts", "nuts and milk"));
    expect(edit([{ do: "words", key: keyOf("Call"), words: "Call the caterer" }])).toBe(NOTE.replace("\r\n   ask about nuts", ""));
    expect(edit([{ do: "words", key: keyOf("Call"), words: "Call the caterer\nask about nuts\nand price" }])).toBe(NOTE.replace("nuts", "nuts\r\n   and price"));
    expect(edit([{ do: "words", key: keyOf("Call"), words: "ask about nuts" }])).toBe(NOTE.replace("Call the caterer\r\n   ask", "ask"));
    expect(edit([{ do: "words", key: keyOf("Call"), words: "First\nCall the caterer\nask about nuts" }])).toBe(NOTE.replace("Call the caterer", "First\r\n   Call the caterer"));
    expect(edit([{ do: "name", group: "g1", words: "Afterwards" }])).toBe(NOTE.replace("Later", "Afterwards"));
    expect(edit([{ do: "name", group: "g0", words: "Launch, May" }])).toBe(NOTE.replace("Launch plan", "Launch, May"));
    expect(edit([])).toBe(NOTE);
  });

  it("a new line follows its neighbour with the same kind of mark, or goes to the end of its group", () => {
    const add = (after: { key: string } | null, to = top): OtherEdit => ({ do: "add", shape: id("n:1"), words: "Hire a band\nloud", to, after });
    expect(edit([add({ key: keyOf("Book") })])).toBe(NOTE.replace("*  [ ] Call", "*  [ ] Hire a band\r\n   loud\r\n*  [ ] Call"));
    expect(edit([add(null, later)])).toBe(`${NOTE}\r\n5. Hire a band\r\n   loud`);
    expect(edit([add(null, later), { ...add({ shape: id("n:1") } as never, later), shape: id("n:2"), words: "And another" } as OtherEdit])).toBe(`${NOTE}\r\n5. Hire a band\r\n   loud\r\n6. And another`);
    expect(edit([{ ...add({ key: keyOf("Written") }), words: "One" } as OtherEdit])).toBe(NOTE.replace("hand.  \r\n\r\n", "hand.  \r\n\r\n*  [ ] One\r\n\r\n"));
    expect(edit([add(null)], "# Launch plan\n")).toBe("# Launch plan\n\n- Hire a band\n  loud\n");
    expect(edit([add(null)], "# Launch plan")).toBe("# Launch plan\n\n- Hire a band\n  loud");
    expect(edit([add(null)], "")).toBe("- Hire a band\n  loud\n");
  });

  it("a frame the note has no heading for is one at the end", () => {
    const to = { id: "h:1", frame: id("h:1"), group: null, title: "Money" };
    expect(edit([{ do: "add", shape: id("n:1"), words: "Ask for a quote", to, after: null }, { do: "add", shape: id("n:2"), words: "Pay", to, after: { shape: id("n:1") } }])).toBe(`${NOTE}\r\n\r\n## Money\r\n\r\n- Ask for a quote\r\n- Pay\r\n`);
  });

  it("a removed line takes its rows, its source and one empty line with it", () => {
    expect(edit([{ do: "remove", key: keyOf("Call") }])).toBe(NOTE.replace("*  [ ] Call the caterer\r\n   ask about nuts\r\n", ""));
    expect(edit([{ do: "remove", key: keyOf("Written") }])).toBe(NOTE.replace("Written by hand.  \r\n\r\n", ""));
    expect(edit([{ do: "remove", key: keyOf("It seats", PLAN) }], PLAN)).toBe(PLAN.slice(0, PLAN.indexOf("> It")));
    expect(edit([{ do: "remove", key: keyOf("Thank") }, { do: "remove", key: keyOf("Sleep") }, { do: "drop", group: "g1" }])).toBe(NOTE.slice(0, NOTE.indexOf("## Later")));
    // A heading somebody still has something under stays.
    expect(edit([{ do: "remove", key: keyOf("Thank") }, { do: "drop", group: "g1" }])).toContain("## Later   \r\n4. Sleep");
  });

  it("a moved line goes as it was written, tick and all", () => {
    expect(edit([{ do: "move", key: keyOf("Book"), to: later, after: { key: keyOf("Thank") } }])).toBe(NOTE.replace("*  [x] Book the venue\r\n", "").replace("4. Sleep", "*  [x] Book the venue\r\n4. Sleep"));
    expect(edit([{ do: "move", key: keyOf("Book"), to: later, after: null }, { do: "words", key: keyOf("Book"), words: "Book it" }])).toBe(`${NOTE.replace("*  [x] Book the venue\r\n", "")}\r\n*  [x] Book it`);
  });

  it("a paragraph whose new words would read as a list stays one line", () => {
    const next = edit([{ do: "words", key: keyOf("Written"), words: "- one\n- two" }]);
    expect(readNote(next, { title: "Launch plan" }).blocks[0]).toMatchObject({ kind: "item", words: "- one\n- two" });
  });
});

describe("The board's side", () => {
  it("a new line is a sticky at the end of its frame, which grows and covers nothing", () => {
    const { lines } = write(plan(), id("f:1"));
    const r = bring(plan(), id("f:1"), lines, `${PLAN}\nSomething a person added.\n\n## Money\n\n- Ask for a quote\n`, all);
    const news = [...r.doc].filter(([k]) => k.startsWith("n:")).map(([k, s]) => ({ k, ...(s as BoxShape) }));
    expect(news.map((s) => [s.kind, s.text])).toEqual([["sticky", "Something a person added."], ["frame", "Money"], ["sticky", "Ask for a quote"]]);
    const [added, frame, inside] = news as [BoxShape & { k: string }, BoxShape & { k: string }, BoxShape];
    expect([added.parent.id, frame.parent.id, inside.parent.id]).toEqual(["f:1", "f:1", frame.k]);
    const f = r.doc.get(id("f:1")) as BoxShape, kids = [...r.doc.values()].filter((s): s is BoxShape => s.parent.id === "f:1");
    for (const k of kids) { expect(k.x + k.w).toBeLessThanOrEqual(f.w); expect(k.y + k.h).toBeLessThanOrEqual(f.h); }
    for (const p of kids) for (const q of kids) if (p !== q) expect(p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h).toBe(false);
  });

  it("grows to the right when a shape stands below", () => {
    const d = new Map(plan());
    d.set(id("x:1"), box("sticky", 0, 610, "Under the frame"));
    const { lines } = write(d, id("f:1"));
    d.delete(id("g:1")); d.delete(id("b:1"));
    const r = bring(d, id("f:1"), lines, `${PLAN}\n- More\n`, all), f = r.doc.get(id("f:1")) as BoxShape;
    expect(f.h).toBe(600);
    expect(f.w).toBeGreaterThan(500);
  });

  it("a heading the board has no frame for is a frame beside the others, and a line under none stands below them", () => {
    const { text, lines } = write(plan(), null);
    const r = bring(plan(), null, lines, `${text.replace("- On its own", "- On its own\n- Loose")}\n## Money\n- Pay\n`, all), at = (words: string) => [...r.doc.values()].find((s) => (s as BoxShape).text === words) as BoxShape;
    expect(at("Money")).toMatchObject({ kind: "frame", x: 1640, y: 0 });
    expect(at("Loose").parent.id).toBe("root");
    expect(at("Loose").y).toBeGreaterThanOrEqual(600);
  });

  it("a quote keeps the line that names its page, a card keeps being a card, a sticky grows for longer words", () => {
    const d = new Map(plan()), card = { as: "part", id: "p", title: "Old title", note: "kept" };
    d.set(id("c:1"), box("rect", 248, 340, "Old title\nkept", { in: "f:1", card }));
    const { text, lines } = write(d, id("f:1")), long = "Book the venue ".repeat(30).trim();
    const r = bring(d, id("f:1"), lines, text.replace("It seats 200.", "It seats 250.").replace("Old title", "New title").replace("Book the venue", long), all);
    expect(textAt(r.doc, "a:4")).toBe("It seats 250.\nVenues in town");
    expect(r.doc.get(id("c:1"))).toMatchObject({ card: { title: "New title", note: "kept" } });
    expect((r.doc.get(id("a:1")) as BoxShape).h).toBeGreaterThan(120);
  });

  it("a frame goes only when nothing is left in it, with the lines drawn to it", () => {
    const d = new Map(plan());
    d.set(id("k:1"), { kind: "connector", parent: { id: "root", pos: "Z" }, from: { shape: id("g:1"), side: "auto" }, to: { shape: id("r:1"), side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent" });
    const { text, lines } = write(d, null), gone = text.slice(0, text.indexOf("## Later"));
    const r = bring(d, null, lines, gone, all);
    expect(["g:1", "b:1", "k:1"].some((k) => r.doc.has(id(k)))).toBe(false);
    const kept = bring(d, null, lines, gone, (s) => new Map(s.changes.filter((c) => c.about === "group").map((c) => [c.id, true])));
    expect(kept.doc.has(id("g:1"))).toBe(true);
    expect(bring(d, null, lines, gone, firstPicks).ops).toEqual([]);
  });

  it("a frame without a name of its own is not renamed by the board counting its frames again", () => {
    const d = doc({ "f:1": box("frame", 0, 0, ""), "a:1": box("sticky", 0, 0, "One", { in: "f:1" }) });
    const { text } = write(d, null), base: CopyLine[] = [{ shape: id("f:1"), frame: id("f:1"), words: "Frame 7" }, { shape: id("a:1"), frame: id("f:1"), words: "One" }];
    expect(look(d, null, base, text.replace("Frame 2", "Frame 7")).step.changes).toEqual([]);
  });
});

describe("The whole way round", () => {
  it("both sides changed: everything comes together and a second look finds nothing", () => {
    const { text, lines } = write(plan(), null), d = new Map(plan());
    d.set(id("a:1"), { ...(d.get(id("a:1")) as BoxShape), text: "Book the big venue" });
    d.set(id("b:2"), box("sticky", 248, 32, "Send photos", { in: "g:1" }));
    const theirs = text.replace("Call the caterer", "Call the caterer today").replace("- Thank everyone", "- [ ] Thank everyone\n- Rest\n\nA long afternoon.");
    const r = bring(d, null, lines, theirs, firstPicks);
    expect(r.step.changes).toHaveLength(5);
    expect(r.text).toBe(theirs.replace("Book the venue", "Book the big venue").replace("[ ] Thank everyone\n", "[ ] Thank everyone\n- [ ] Send photos\n"));
    expect(textAt(r.doc, "a:2")).toBe("Call the caterer today\nask about nuts");
    const again = look(r.doc, null, base(r), r.text);
    expect(again.step.changes).toEqual([]);
  });

  it("over many made-up notes: both sides end the same, and what was not a line is untouched", () => {
    let a = 7;
    const rnd = (n: number) => { a = (Math.imul(a, 1103515245) + 12345) >>> 0; return Math.floor((a / 4294967296) * n); };
    const W = "venue band badge invoice slides coffee signs photos budget survey stage lights".split(" "), say = () => Array.from({ length: 2 + rnd(4) }, () => W[rnd(W.length)]).join(" ");
    const JUNK = ["```\n- not this\n```", "---", "| x | y |\n|---|---|\n| 1 | 2 |", "<!-- a remark -->\n"];
    for (let seed = 0; seed < 500; seed++) {
      const shapes: Record<string, Shape> = { "f:1": box("frame", 0, 0, say(), { w: 500, h: 900 }), "f:2": box("frame", 600, 0, say(), { w: 500, h: 900 }) };
      for (let i = 0; i < 9; i++) shapes[`s:${i}`] = box(rnd(4) ? "sticky" : "text", 24, 150 * i, `${say()}${rnd(3) ? "" : `\n${say()}`}`, i % 3 ? { in: `f:${i % 3}` } : { x: 1300 });
      const d = doc(shapes), scope = seed % 3 ? null : id("f:1"), { text, lines } = write(d, scope), now = new Map(d);
      // The note, as a person edits it: by whole lines of text.
      let rows = text.split("\n");
      for (let k = rnd(5); k > 0; k--) {
        const i = 1 + rnd(rows.length - 1), row = rows[i] ?? "";
        switch (rnd(6)) {
          case 0: if (/^- /.test(row)) rows[i] = `${row} ${W[rnd(W.length)]}`; break;
          case 1: if (/^- /.test(row)) rows[i] = `- [x] ${row.slice(2)}`; break;
          case 2: rows.splice(i, 0, "", say(), ""); break;
          case 3: if (/^- /.test(row)) rows.splice(i, 0, `- ${say()}`); break;
          case 4: rows.splice(i, 0, "", JUNK[rnd(JUNK.length - 1)] ?? "", ""); break;
          default: if (/^- /.test(row) && !/^ {2}/.test(rows[i + 1] ?? "")) rows.splice(i, 1);
        }
        rows = rows.join("\n").split("\n");
      }
      const theirs = rows.join(seed % 2 ? "\n" : "\r\n");
      for (let k = rnd(4); k > 0; k--) {
        const s = id(`s:${rnd(9)}`), was = now.get(s) as BoxShape | undefined;
        if (!was) continue;
        switch (rnd(4)) {
          case 0: now.set(s, { ...was, text: `${was.text} ${W[rnd(W.length)]}` }); break;
          case 1: now.delete(s); break;
          case 2: now.set(s, { ...was, parent: { ...was.parent, id: id(`f:${1 + rnd(2)}`) } }); break;
          default: now.set(id(`t:${k}`), box("sticky", 260, 140 * rnd(9), say(), { in: `f:${1 + rnd(2)}` }));
        }
      }
      const r = bring(now, scope, lines, theirs, all), eol = seed % 2 ? "\n" : "\r\n";
      const again = look(r.doc, scope, base(r), r.text);
      expect(again.step.changes.map(changeSign), `seed ${seed}\n${theirs}\n=====\n${r.text}`).toEqual([]);
      if (eol === "\r\n") expect(r.text.replace(/\r\n/g, ""), `seed ${seed}`).not.toContain("\n");
      const b = reading(r.doc, scope).read.lines.filter((l) => l.shape !== l.frame).map((l) => tidy(sameInNote(l.words))).sort(), n = noteSide(readNote(r.text, { title: "x" })).lines.map((l) => tidy(sameInNote(l.words))).sort();
      expect(b, `seed ${seed}`).toEqual(n);
      // With nothing ticked neither side is written.
      const none = bring(now, scope, lines, theirs, () => new Map());
      expect(none.text).toBe(theirs);
      expect(none.ops).toEqual([]);
    }
  });

  it("an emptied note offers to take everything away and does nothing by itself", () => {
    const { lines } = write(plan(), id("f:1")), s = look(plan(), id("f:1"), lines, "").step;
    expect(changeCount(s)).toBe(4);
    expect(firstPicks(s).size).toBe(0);
  });
});

describe("A line that comes in from the note", () => {
  it("is a sticky like the last one of its frame, and a new sticky's own look where the frame has none", () => {
    const d = doc({
      "f:1": box("frame", 0, 0, "Launch plan", { w: 208, h: 232 }),
      "a:1": box("sticky", 24, 24, "Book the venue", { in: "f:1", w: 160, h: 160, fill: "ok", stroke: "none" }),
      "g:1": box("frame", 700, 0, "Later", { w: 500, h: 300 }),
    });
    const text = write(d, null).text.replace("- Book the venue", "- Book the venue\n- Hire a band").replace("## Later", "## Later\n\n- Thank everyone");
    const out = bring(d, null, [], text, all), added = [...out.doc.values()].filter((s) => (s as BoxShape).kind === "sticky" && (s as BoxShape).text !== "Book the venue") as BoxShape[];
    const band = added.find((s) => s.text === "Hire a band"), thanks = added.find((s) => s.text === "Thank everyone");
    expect([band?.w, band?.h, band?.fill, band?.stroke]).toEqual([160, 160, "ok", "none"]);
    // It fits the frame as wide as that is, which only grows down.
    expect((out.doc.get(id("f:1")) as BoxShape).w).toBe(208);
    expect([thanks?.w, thanks?.fill]).toEqual([200, "progress"]);
  });
});
