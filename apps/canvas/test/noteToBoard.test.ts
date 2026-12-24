// A note laid out on a board (noteToBoard.ts): what would come, how it stands, and that right after it a comparison finds nothing, for any
// note a person may have written; then, that both sides stay in step from there, also when only a part was laid out.
import { describe, expect, it } from "vitest";
import { boardOps, holdsBesides, readBoardWords } from "../src/copyBoard";
import { editNote, noteSide, readNote, sameInNote } from "../src/copyNote";
import { COPIES_KEY, readCopies, type CopyLine } from "../src/copies";
import { NOTE_WORDS, rowSub } from "../src/copyWords";
import { boardEdits, changeCount, changeSign, compare, firstPicks, nextBase, otherEdits, type Picks } from "../src/inStep";
import { inPart, LAY_LIMITS, layPlan, planEmpty, planSize } from "../src/layPlan";
import { headingsOf, planNote, readForBoard } from "../src/noteToBoard";
import { transact, type BoxShape, type Doc, type Rect, type Shape, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

let made = 0;
const nextId = () => `n:${++made}` as ShapeId;
/** The name Notes gives a note: its first line with words, without its marks. */
const nameOf = (text: string) => (text.split(/\r?\n/).find((l) => l.trim()) ?? "").replace(/^\s*#+\s+/, "").trim().slice(0, 200) || "Untitled";
const reading = (text: string) => readForBoard({ title: nameOf(text), text });
const plan = (text: string, only: string | null = null) => planNote(reading(text), nameOf(text), only);
function lay(text: string, only: string | null = null, on: Doc = new Map()) {
  const layout = new Layout(on), kids = (layout.tree.children.get("root") ?? []).flatMap((s) => layout.bounds(s) ?? []);
  const beside: Rect | null = kids.length ? { x: Math.min(...kids.map((b) => b.x)), y: Math.min(...kids.map((b) => b.y)), w: Math.max(...kids.map((b) => b.x + b.w)) - Math.min(...kids.map((b) => b.x)), h: 100 } : null;
  const p = plan(text, only), laid = layPlan(p, { doc: on, tree: layout.tree, beside, anchor: { x: 0, y: 0 }, nextId });
  return { p, laid, doc: transact(on, laid.ops).doc };
}
function look(d: Doc, scope: ShapeId, base: readonly CopyLine[], text: string, part?: readonly ShapeId[]) {
  const layout = new Layout(d), read = readBoardWords({ doc: d, tree: layout.tree, bounds: (s) => layout.bounds(s), sourceOf: () => null, frameName: () => "Frame 2" }, scope, base);
  const note = readNote(text, { title: base.find((l) => l.shape === scope)?.words ?? "" });
  return { layout, read, note, step: inPart(compare({ base, board: read.lines, other: noteSide(note), top: scope, same: sameInNote, holds: (f) => holdsBesides(d, layout.tree, read.items, f) }), part) };
}
function bring(d: Doc, scope: ShapeId, base: readonly CopyLine[], text: string, picks: (s: ReturnType<typeof look>["step"]) => Picks, part?: readonly ShapeId[]) {
  const l = look(d, scope, base, text, part), chosen = picks(l.step), out = boardOps({ doc: d, tree: l.layout.tree, bounds: (s) => l.layout.bounds(s), sourceOf: () => null, scope, edits: boardEdits(l.step, chosen), nextId });
  return { doc: transact(d, out.ops).doc, text: editNote(l.note, otherEdits(l.step, chosen), (s) => l.read.items.get(s) ?? null), base: nextBase(l.step, chosen, out.made), step: l.step };
}
const boxes = (d: Doc) => [...d].map(([id, s]) => ({ id, s: s as BoxShape }));
const texts = (d: Doc, kind: string) => boxes(d).filter((b) => b.s.kind === kind).map((b) => b.s.text);
const hit = (a: BoxShape, b: BoxShape) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** Nothing in one frame covers another, and nothing hangs out of its frame. */
function tidyBoard(d: Doc, why = "") {
  const all = boxes(d);
  for (const { id, s } of all) {
    const parent = d.get(s.parent.id as ShapeId) as BoxShape | undefined;
    if (parent) expect(s.x >= 0 && s.y >= 0 && s.x + s.w <= parent.w && s.y + s.h <= parent.h, `${why}: "${s.text}" hangs out of "${parent.text}"`).toBe(true);
    for (const o of all) if (o.id > id && o.s.parent.id === s.parent.id) expect(hit(s, o.s), `${why}: "${s.text}" covers "${o.s.text}"`).toBe(false);
  }
}

const NOTE = `# Launch plan

We open at nine.

## Shortlist
- [x] Town hall
- The **old** mill
  ask about parking

## Budget
| what | cost |
|---|---|
| hall | 200 |

- Ask for a quote

### Later
`;
const long = (n = 401) => "word ".repeat(Math.ceil(n / 5)).slice(0, n - 1).concat("x");
const list = (n: number, say = "Line") => Array.from({ length: n }, (_, i) => `- ${say} ${i + 1}`).join("\n");

describe("What would come", () => {
  it("a frame for each heading, a sticky for each line, and what stays in the note", () => {
    const p = plan(NOTE);
    expect(p).toMatchObject({ title: "Launch plan", notes: 4, stay: 1, left: 0, leftHeads: 0, part: false });
    expect(p.top.lines).toEqual(["We open at nine."]);
    expect(p.groups.map((g) => [g.title, g.lines])).toEqual([["Shortlist", ["Town hall", "The old mill\nask about parking"]], ["Budget", ["Ask for a quote"]], ["Later", []]]);
    expect(planSize(p)).toBe(8);
  });
  it("a long text, code and a picture stay; a line of 400 characters is still a sticky", () => {
    expect(plan(`# A\n\n${long(400)}\n\n${long(401)}\n\n\`\`\`\ncode\n\`\`\`\n\n![Map](map.png)\n\n- ![](a.png)\n`)).toMatchObject({ notes: 1, stay: 4, part: false });
  });
  it("one heading, with the headings inside it and nothing else", () => {
    const text = "# A\n\n- top\n\n## B\n- b\n\n### C\n- c\n\n## D\n- d\n", heads = headingsOf(reading(text));
    expect(heads.map((h) => h.title)).toEqual(["B", "C", "D"]);
    const p = plan(text, heads[0]?.key);
    expect(p.groups.map((g) => g.title)).toEqual(["B", "C"]);
    expect(p).toMatchObject({ notes: 2, part: true, left: 0 });
    expect(p.top.lines).toEqual([]);
    expect(plan(text, "gone").groups).toEqual([]);
  });
  it("past the limits the rest is counted and stays", () => {
    expect(plan(`# A\n\n${list(150)}\n`)).toMatchObject({ notes: 150, left: 0, part: false });
    const p = plan(`# A\n\n## B\n${list(100)}\n\n## C\n${list(100)}\n\n## D\n- last\n\n## E\n`);
    expect(p).toMatchObject({ notes: LAY_LIMITS.notes, left: 51, leftHeads: 2, part: true });
    expect(p.groups.map((g) => [g.title, g.lines.length, g.whole])).toEqual([["B", 100, true], ["C", 50, false]]);
    const many = plan(`# A\n\n${Array.from({ length: 60 }, (_, i) => `## H${i}\n- x${i}`).join("\n\n")}\n`);
    expect(many).toMatchObject({ notes: LAY_LIMITS.frames, left: 20, leftHeads: 20, part: true });
  });
  it("a note with nothing for a sticky, and one with no words at all", () => {
    expect(planEmpty(plan(""))).toBe(true);
    expect(plan("").title).toBe("Untitled");
    expect(planNote(readNote("", { title: "" }), "").title).toBe("Untitled note");
    expect(planEmpty(plan(`# A\n\n${long()}\n`))).toBe(true);
    expect(planEmpty(plan("# A\n\n## Went well\n"))).toBe(false);
  });
});

describe("How it stands", () => {
  it("one frame with the note's name around the others, all of it new and right of what is there", () => {
    const there = new Map<ShapeId, Shape>([["r:1" as ShapeId, { kind: "sticky", parent: { id: "root", pos: "V" }, x: -50, y: 70, w: 200, h: 120, rot: 0, fill: "accent", stroke: "accent", text: "Mine" } as BoxShape]]);
    const { laid, doc } = lay(NOTE, null, there);
    expect(laid.top).toEqual([laid.frame]);
    expect(laid.ops.every((o) => o.op === "create")).toBe(true);
    expect(doc.get(laid.frame)).toMatchObject({ kind: "frame", text: "Launch plan", x: 310, y: 70, w: laid.bounds.w, h: laid.bounds.h });
    expect(boxes(doc).filter((b) => b.s.parent.id === "root").map((b) => b.id)).toEqual(["r:1", laid.frame]);
    expect(texts(doc, "frame").sort()).toEqual(["Budget", "Later", "Launch plan", "Shortlist"]);
    tidyBoard(doc);
    // Neither the tick nor anything that names the note's place.
    expect(JSON.stringify([...doc.values()])).not.toMatch(/\[x\]|source/);
  });
  it("wraps after four, in even rows, two columns past six lines", () => {
    const { doc, laid } = lay(`# A\n\n${Array.from({ length: 5 }, (_, i) => `## H${i}\n${list(i === 1 ? 7 : 2, `h${i}`)}`).join("\n\n")}\n`);
    const heads = boxes(doc).filter((b) => b.s.parent.id === laid.frame && b.s.kind === "frame").map((b) => b.s);
    expect(new Set(heads.map((h) => h.y)).size).toBe(2);
    expect(heads.filter((h) => h.y === heads[0]?.y)).toHaveLength(3);
    expect(new Set(boxes(doc).filter((b) => b.s.text?.startsWith("h1 ")).map((b) => b.s.x)).size).toBe(2);
    expect(new Set(boxes(doc).filter((b) => b.s.text?.startsWith("h0 ")).map((b) => b.s.x)).size).toBe(1);
    tidyBoard(doc);
  });
  it("a note with no headings is one frame", () => {
    const { doc, laid } = lay("Shopping\n\n- milk\n- eggs\n");
    expect(texts(doc, "frame")).toEqual(["Shopping"]);
    expect(texts(doc, "sticky")).toEqual(["milk", "eggs"]);
    expect(laid.part).toBeUndefined();
  });
});

describe("In step from the start", () => {
  it("notes with odd shapes: nothing differs, and nothing is written", () => {
    const odd = [
      NOTE, "", "Just a line", "Two\nlines\n\nand more", "## Starts lower\n- a\n\n# Then top\n- b\n", "# \n\n## \n- under no name\n\n## \n- under no name either\n", "# A\n\n## Same\n- a\n\n## Same\n- a\n\n## Same\n- b\n",
      "# A\n\n- Map\n\n![Map](map.png)\n\n- Map\n", "# A\n\n![Map](map.png)\n\n- Map\n", "# A\n\n## **Bold** `code` [link](https://a.b)\n1. **one**\n2) two\n   - [x] three\n\n     four\n", "# A #\r\n\r\n## B ##\r\n* one\r\n\r\n  two\r\n", "- first is an item\n- second\n",
      "# A\n\n- a\n- a\n- a\n\n> a\n> b\n\n> — Source: [T](https://a.b) · via Browser\n", "# A\n\n## ![](a.png)\n- ![](b.png)\n- c\n", "# A\n\n## Tab\there  twice\n- x\ty  z\n", "# Say [ ] this\n\n- [ ] [ ] twice\n- - nested\n- 1. two marks\n- # not a heading\n", "# 日本語\n\n## 予定\n- 会場\n",
      `# A\n\n${long()}\n\n## B\n${long()}\n`, "# A\n\n---\n\n***\n- a\n---\n- b\n", "# A\n\n    indented\n\n\tand a tab\n",
    ];
    for (const text of odd) {
      const { doc, laid } = lay(text), s = look(doc, laid.frame, laid.lines, text, laid.part).step;
      expect(s.changes.filter((c) => !c.quiet).map(changeSign), text).toEqual([]);
      expect(firstPicks(s).size, text).toBe(0);
      tidyBoard(doc, text);
    }
  });

  it("over many made-up notes, laid out whole or by one heading, then edited on both sides", () => {
    let a = 11;
    const rnd = (n: number) => { a = (Math.imul(a, 1103515245) + 12345) >>> 0; return Math.floor((a / 4294967296) * n); };
    const W = "venue band badge invoice slides **coffee** signs photos `budget` survey stage [lights](https://a.b)".split(" "), say = () => Array.from({ length: 1 + rnd(4) }, () => W[rnd(W.length)]).join(" ");
    const KIND = [() => `- ${say()}`, () => `- [${rnd(2) ? "x" : " "}] ${say()}`, () => `${1 + rnd(9)}. ${say()}\n   ${say()}`, () => `\n${say()}\n`, () => `\n> ${say()}\n`, () => "\n| a | b |\n|---|---|\n", () => "\n```\n- code\n```\n", () => `\n![${say()}](p.png)\n`, () => `\n${long()}\n`, () => `\n${"#".repeat(1 + rnd(4))} ${rnd(8) ? say() : ""}\n`, () => "* one\n  - part\n"];
    let parts = 0;
    for (let seed = 0; seed < 400; seed++) {
      const eol = seed % 3 ? "\n" : "\r\n", text = `${rnd(5) ? `# ${say()}\n\n` : ""}${Array.from({ length: rnd(16) }, () => KIND[rnd(KIND.length)]?.() ?? "").join("\n")}`.replace(/\n/g, eol);
      const heads = headingsOf(reading(text)), only = rnd(3) || !heads.length ? null : heads[rnd(heads.length)]?.key ?? null, { doc, laid, p } = lay(text, only), why = `seed ${seed}, ${only}\n${text}`;
      if (only) parts++;
      const s = look(doc, laid.frame, laid.lines, text, laid.part).step;
      expect(s.changes.filter((c) => !c.quiet).map(changeSign), why).toEqual([]);
      expect(boxes(doc), why).toHaveLength(planSize(p));
      tidyBoard(doc, why);
      // A line written under a heading that is there comes over, everything a person ticks is done, and a second look finds nothing.
      const under = p.groups[rnd(Math.max(1, p.groups.length))], theirs = under ? (() => { const g = reading(text).groups.find((x) => x.key === under.key); return g ? `${text.slice(0, g.to)}${text.slice(0, g.to).endsWith("\n") ? "" : eol}- Fresh words here${eol}${eol}${text.slice(g.to)}` : text; })() : text;
      const r = bring(doc, laid.frame, laid.lines, theirs, firstPicks, laid.part);
      // Two headings with one name, only one of them laid out and empty: nothing tells which it was, so its new line may be the other's.
      const unsure = !!only && heads.filter((h) => h.title === under?.title).length > 1;
      if (under && !unsure) expect(texts(r.doc, "sticky"), why).toContain("Fresh words here");
      const again = look(r.doc, laid.frame, r.base, r.text, laid.part).step;
      expect(again.changes.filter((c) => !c.quiet).map(changeSign), why).toEqual([]);
      tidyBoard(r.doc, why);
    }
    expect(parts).toBeGreaterThan(40);
  });

  it("with one heading laid out, a new line elsewhere is offered and not counted; one under it is", () => {
    const text = "# A\n\n- top\n\n## Same\n- one\n\n## Same\n- two\n", second = headingsOf(reading(text))[1]?.key ?? null, { doc, laid } = lay(text, second);
    expect(texts(doc, "sticky")).toEqual(["two"]);
    expect(laid.part).toHaveLength(1);
    const s = look(doc, laid.frame, laid.lines, `${text}- three\n`.replace("- one", "- one\n- another"), laid.part).step;
    expect(changeCount(s)).toBe(1);
    expect([...firstPicks(s).keys()].map((k) => s.changes.find((c) => c.id === k)?.after)).toEqual(["three"]);
    expect(rowSub(s.changes.find((c) => c.after === "another") as never, NOTE_WORDS)).toContain("In a part of the note that is not on the board");
  });

  it("a heading cut by the limit does not count its own rest", () => {
    const text = `# A\n\n## B\n${list(160)}\n`, { doc, laid } = lay(text);
    expect(laid.part).toHaveLength(1);
    expect(changeCount(look(doc, laid.frame, laid.lines, text, laid.part).step)).toBe(0);
    expect(changeCount(look(doc, laid.frame, laid.lines, text).step)).toBe(10);
  });

  it("a frame that grows inside the note's frame moves the row under it down, and what is new stands clear", () => {
    const text = `# A\n\n${Array.from({ length: 6 }, (_, i) => `## H${i}\n- h${i} a`).join("\n\n")}\n`, { doc, laid } = lay(text);
    const theirs = `${text.replace("- h0 a\n", `- h0 a\n${list(5, "more")}\n`).replace("# A\n", "# A\n\n- loose\n")}\n## New\n- n\n`;
    const r = bring(doc, laid.frame, laid.lines, theirs, firstPicks);
    expect(texts(r.doc, "sticky")).toEqual(expect.arrayContaining(["more 5", "loose", "n"]));
    tidyBoard(r.doc);
    expect((r.doc.get(laid.frame) as BoxShape).h).toBeGreaterThan((doc.get(laid.frame) as BoxShape).h);
    expect(look(r.doc, laid.frame, r.base, r.text).step.changes).toEqual([]);
  });
});

it("the record keeps its part, and one that does not read is dropped", () => {
  const copy = { id: "c", board: "b", workspace: "w", frame: "f:1", kind: "note", ref: "n", title: "T", at: 1, stamp: "1", lines: [] };
  expect(COPIES_KEY).toBe("mini.canvas.copies.v1");
  expect(readCopies({ v: 1, copies: [{ ...copy, part: ["f:1", "f:2"] }] })[0]?.part).toEqual(["f:1", "f:2"]);
  expect(readCopies({ v: 1, copies: [copy] })[0]).not.toHaveProperty("part");
  for (const part of ["f:1", [3], ["nope"], null]) expect(readCopies({ v: 1, copies: [{ ...copy, part }] })).toEqual([]);
});
