// A checklist in a sticky note: which lines are one, what is drawn and exported, where its boxes are pressed, and what a press writes.
import { describe, expect, it } from "vitest";
import { checkAt, checkText, toggled } from "../src/checklist";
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
