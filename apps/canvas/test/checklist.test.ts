// A checklist in a sticky note: which lines are one, what is drawn and exported, where its boxes are pressed, and what a press writes.
import { describe, expect, it } from "vitest";
import { checkAt, checkedIn, checkedWidth, checkText, isChecklist, nextItem, tickAt, toggled, type CheckEdit, finishedList } from "../src/checklist";
import { exportSvg } from "../src/exportSvg";
import { slideDeck } from "../src/exportSlides";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";
import { draw, type Palette } from "../src/render";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const id = (n: number) => `a:${n}` as ShapeId;
const note = (text: string, o: Partial<BoxShape> = {}): BoxShape => ({ kind: "sticky", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 200, h: 160, rot: 0, fill: "accent", stroke: "accent", text, ...o });
const docOf = (...list: Shape[]): Doc => new Map(list.map((s, i) => [id(i + 1), s]));
/** Every letter is half its size wide. */
const at = (px: number) => (t: string) => (t.length * px) / 2;
const grey = { fill: "#eeeeee", stroke: "#111111" };
const pal = { ground: "#ffffff", ink: "#222222", muted: "#777777", accent: "#0000ff", sel: "#ddddff", hair: "", font: "Inter", peers: [], fills: Object.fromEntries(["neutral", "accent", "ok", "progress", "danger", "private", "none"].map((f) => [f, grey])) } as unknown as Palette;
const text = { width: (t: string, px: number) => (t.length * px) / 2, ascent: 0.8, descent: 0.2 };
const LIST = "Today\n[] Milk\n- [ ] Bread\n- [x] Eggs";

describe("a checklist", () => {
  it("is the lines of a note that start with a mark, and nothing else", () => {
    expect(checkText(note(LIST))).toBe("Today\n☐ Milk\n☐ Bread\n☑ Eggs");
    for (const plain of ["Milk", "see [1] and [x]", "[]", "[ ]", "[link](x)", "[]Milk"]) expect(checkText(note(plain))).toBeNull();
    expect(checkText(note(LIST, { kind: "rect" }))).toBeNull();
  });

  it("ticks and clears one line, leaving every other word as it was typed", () => {
    expect(toggled(LIST, 1)).toEqual({ text: "Today\n[x] Milk\n- [ ] Bread\n- [x] Eggs", done: true, item: "Milk" });
    expect(toggled(LIST, 2)?.text).toBe("Today\n[] Milk\n- [x] Bread\n- [x] Eggs");
    expect(toggled(LIST, 3)).toEqual({ text: "Today\n[] Milk\n- [ ] Bread\n- [ ] Eggs", done: false, item: "Eggs" });
    expect([toggled(LIST, 0), toggled(LIST, 9)]).toEqual([null, null]);
  });

  it("is drawn with its boxes under each other, and exported the same way", () => {
    const doc = docOf(note(LIST)), { g, calls } = recorder();
    draw(g, sceneOf(new Layout(doc)), { x: 0, y: 0, zoom: 1 }, { w: 600, h: 400, dpr: 1 }, FIXED_PALETTE);
    const said = calls.filter((c) => c.op === "fillText");
    expect(said.map((c) => c.args[0])).toEqual(["Today", "☐ Milk", "☐ Bread", "☑ Eggs"]);
    expect(new Set(said.map((c) => c.args[1])).size).toBe(1);
    const svg = exportSvg(doc, { kind: "board" }, { palette: pal, text }) ?? "";
    expect(svg).toMatch(/text-anchor="start"[^>]*>.*Today.*☐ Milk.*☐ Bread.*☑ Eggs/);
    const deck = slideDeck(docOf(note("", { kind: "frame", w: 400, h: 300, text: "Page" }), note(LIST, { parent: { id: id(1), pos: "V" } })), [id(1)], "Deck", { palette: pal, text });
    expect(JSON.stringify(deck?.slides[0]?.items)).toContain("☐ Milk");
  });

  it("finds the box under a press, also past a line that wraps, and only the box", () => {
    // Four lines of 20.8 in 160: the first starts at 38.4. "☐ Bread" is the widest, 56 wide: the block starts at 72.
    const hit = (x: number, y: number, s = note(LIST), zoom = 1) => checkAt(s, { x, y }, zoom, at);
    expect([hit(75, 48), hit(75, 70), hit(75, 90), hit(75, 111)]).toEqual([null, 1, 2, 3]);
    expect([hit(100, 70), hit(60, 70), hit(75, 10), hit(75, 70, note(LIST), 0.3), hit(75, 70, note("Milk"))]).toEqual([null, null, null, null, null]);
    const long = note("[] one two three four five six\n[] seven", { w: 120 });
    const rows = Array.from({ length: 160 }, (_, y) => Array.from({ length: 120 }, (_x, x) => checkAt(long, { x, y }, 1, at)).filter((n) => n !== null)).flat();
    expect([...new Set(rows)]).toEqual([0, 1]);
  });
});

/** The words after an edit, with | where the caret is. */
const after = (text: string, e: CheckEdit | null): string | null => { if (!e) return null; const out = text.slice(0, e.from) + e.put + text.slice(e.to); return `${out.slice(0, e.caret)}|${out.slice(e.caret)}`; };
/** `edit` at the | in `marked`. */
const with_ = (marked: string, edit: (text: string, at: number) => CheckEdit | null): string | null => { const at = marked.indexOf("|"), text = marked.replace("|", ""); return after(text, edit(text, at)); };

describe("typing a checklist", () => {
  it("starts the next item with its box, written the way this one is, and not ticked", () => {
    expect(with_("[] Milk|", nextItem)).toBe("[] Milk\n[] |");
    expect(with_("Today\n  - [x] Eggs|\n- [ ] Jam", nextItem)).toBe("Today\n  - [x] Eggs\n  - [ ] |\n- [ ] Jam");
    expect(with_("[ ] Milk| and eggs", nextItem)).toBe("[ ] Milk\n[ ] | and eggs");
    expect(after("[] Milk now", nextItem("[] Milk now", 7, 11))).toBe("[] Milk\n[] |");
  });

  it("ends the list on an item with nothing in it, and leaves every other line to the field", () => {
    expect(with_("[] Milk\n[] |", nextItem)).toBe("[] Milk\n|");
    expect(with_("[] Milk\n- [ ] |\nLater", nextItem)).toBe("[] Milk\n|\nLater");
    for (const plain of ["Milk|", "|[] Milk", "[|] Milk", "[] Milk\nEggs|", "|", "\n|", "|\n[] Milk", "[]|"]) expect(with_(plain, nextItem)).toBeNull();
  });

  it("ticks the line that holds the caret, and the caret stays by the same letter", () => {
    expect(with_("[] Mi|lk\n[] Eggs", tickAt)).toBe("[x] Mi|lk\n[] Eggs");
    expect(with_("[] Milk\n[x] Eg|gs", tickAt)).toBe("[] Milk\n[ ] Eg|gs");
    expect(with_("Milk|", tickAt)).toBeNull();
  });

  it("knows a pasted list with boxes, also under a title, from an outline or a note with one box", () => {
    for (const yes of ["[] a\n[x] b", "Today\r\n- [ ] a\r\n- [ ] b\r\n", "- [ ] a\n\n  - [ ] b"]) expect(isChecklist(yes), yes).toBe(true);
    for (const no of ["- a\n- b", "[] a", "Today\n[] a", "[] a\nword\n[] b", ""]) expect(isChecklist(no), no).toBe(false);
  });
});

describe("a frame that holds checklists", () => {
  const frame = (o: Partial<BoxShape> = {}) => note("", { kind: "frame", w: 400, h: 300, text: "Plan", ...o }), held = (n: number) => ({ parent: { id: id(n), pos: "V" } });

  it("counts its own and those of a frame in it, not what is hidden, and not a frame without one", () => {
    const doc = docOf(frame(), frame(held(1)), note(LIST, held(1)), note("[x] Jam\n[x] Tea", held(2)), note("[] Lost", { ...held(1), hidden: true }), frame(), note("Milk", held(6)), note("[] Out"));
    expect([...checkedIn(doc)]).toEqual([[id(1), { done: 3, total: 5 }], [id(2), { done: 2, total: 2 }]]);
  });

  it("says so after its name, and not where the name would have too little room", () => {
    const said = (w: number) => {
      const layout = new Layout(docOf(frame({ w }), note(LIST, held(1)))), { g, calls } = recorder();
      draw(g, { ...sceneOf(layout), checked: checkedIn(layout.doc) }, { x: 0, y: 0, zoom: 1 }, { w: 600, h: 400, dpr: 1 }, FIXED_PALETTE);
      return calls.filter((c) => c.op === "fillText").map((c) => c.args[0]);
    };
    expect(said(400)).toEqual(expect.arrayContaining(["Plan", "1 of 3 done"]));
    expect(said(100)).not.toContain("1 of 3 done");
    expect([checkedWidth(400, 60, 0), checkedWidth(180, 60, 0), checkedWidth(200, 60, 40)]).toEqual([68, 0, 0]);
  });
});

describe("when the typing is over", () => {
  it("lets go of an empty box at the end of a list, and of nothing else", () => {
    expect(finishedList("[] milk\n[] ")).toBe("[] milk");
    expect(finishedList("- [ ] milk\n- [ ] \n- [ ]")).toBe("- [ ] milk");
    for (const kept of ["[] milk", "[]", "words\n[]", "[] milk\n\n", "[] milk\n[] \n[] tea"]) expect(finishedList(kept)).toBe(kept);
  });
});
