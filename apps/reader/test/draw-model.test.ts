// Draw on the pages: what a person draws, kept in the page's own points: where a press lands at every zoom and turn, the ink, what is
// under a press, undo, and what storage gives back.
import { describe, expect, it } from "vitest";
import type { Rotation } from "../src/core";
import type { Dot } from "../src/fill/look";
import { layoutPages } from "../src/view/layout";
import { DrawDesk, FULL, NOTE_FULL, REFUSED, UNREADABLE, type DeskDeps } from "../src/draw/desk";
import { MAX_POINTS, curved, inkPath, packed, straightened, strokeOf, unpacked, weights } from "../src/draw/ink";
import { COLOURS, PEN_COLOURS, WASH_COLOURS, WIDTHS, boundsOf, changed, distance, markAt, markedPages, moved, noteAt, reach, redone, rubbed, said, shapeOf, squared, starting, undone, within, type Mark, type NoteMark, type ShapeMark, type StrokeMark } from "../src/draw/marks";
import { drawKey } from "../src/draw/key";
import { DrawStore, MAX_MARKS, fits, merged, packMark, readMarks, readPens, type DrawKv } from "../src/draw/store";
import type { CarryKv } from "../src/home/carry";
import { carryMarks, keepsMarks } from "../src/home/carryMarks";
import { sheetOf, toBox, toSheet, toSheetStep, turnOf } from "../src/draw/turn";

const TURNS: Rotation[] = [0, 90, 180, 270];
const pen = { colour: "red", width: 2 } as const;
const shape = (kind: ShapeMark["kind"], x0: number, y0: number, x1: number, y1: number, o: Partial<ShapeMark> = {}): ShapeMark => ({ ...shapeOf(kind, 1, pen, { x: x0, y: y0 }, { x: x1, y: y1 }), ...o });
const stroke = (points: readonly number[], o: Partial<StrokeMark> = {}): StrokeMark => ({ id: `s${points.join()}`, kind: "pen", page: 1, colour: "blue", width: 2, points, ...o });
const wave = (n: number, gap = 1.5): Dot[] => Array.from({ length: n }, (_, i) => ({ x: 50 + i * gap, y: 200 + 20 * Math.sin((i * gap) / 12), t: i * 8, p: 0.5 }));

describe("where a press lands", () => {
  /** What the browser does with a sheet turned by CSS `translate() rotate()` about its upper left corner. */
  const byCss = (css: string | undefined, x: number, y: number): [number, number] => {
    const m = /translate\((-?[\d.]+)(?:px)?, (-?[\d.]+)(?:px)?\) rotate\((\d+)deg\)/.exec(css ?? "translate(0, 0) rotate(0deg)") as RegExpExecArray, a = (Number(m[3]) * Math.PI) / 180;
    return [x * Math.cos(a) - y * Math.sin(a) + Number(m[1]), x * Math.sin(a) + y * Math.cos(a) + Number(m[2])];
  };
  it.each(TURNS.flatMap((r) => [0.5, 1, 1.37, 4].map((z) => [r, z] as const)))("is the same place on the page, turned %i at zoom %d", (rotation, zoom) => {
    const [box] = layoutPages({ pages: 1, sizes: new Map([[1, { w: 612, h: 792 }]]), rotation, fit: "actual", zoom, scroll: "vertical", spread: "none", pane: { w: 900, h: 700 }, current: 1 }).boxes;
    if (!box) throw new Error("no page");
    const sheet = sheetOf(box, rotation);
    expect([sheet.width, sheet.height].map((v) => Math.round(v * 100) / 100)).toEqual([612, 792]);
    for (const at of [{ x: 0, y: 0 }, { x: 100, y: 40 }, { x: 611, y: 791 }]) {
      const { u, v } = toBox(at, rotation, sheet), back = toSheet(u, v, rotation, sheet);
      expect(back.x).toBeCloseTo(at.x, 6); expect(back.y).toBeCloseTo(at.y, 6);
      // The sheet as it is turned on screen has that place under the same pixel.
      const [px, py] = byCss(turnOf(rotation, sheet.width * box.scale, sheet.height * box.scale), at.x * box.scale, at.y * box.scale);
      expect(px).toBeCloseTo(u * box.w, 3); expect(py).toBeCloseTo(v * box.h, 3);
    }
  });
  it("an arrow key goes the way it is seen, however the page is turned", () => {
    for (const rotation of TURNS) {
      const sheet = { width: 600, height: 800 }, from = { x: 300, y: 400 }, by = toSheetStep(5, 0, rotation), a = toBox(from, rotation, sheet), b = toBox({ x: from.x + by.x, y: from.y + by.y }, rotation, sheet);
      expect(b.u).toBeGreaterThan(a.u); expect(b.v).toBeCloseTo(a.v, 9);
      const down = toSheetStep(0, 5, rotation), c = toBox({ x: from.x + down.x, y: from.y + down.y }, rotation, sheet);
      expect(c.v).toBeGreaterThan(a.v); expect(c.u).toBeCloseTo(a.u, 9);
    }
  });
});

describe("the pen", () => {
  it("stays where it went, with a fraction of the points", () => {
    const dots = wave(400, 0.5), [points = []] = strokeOf(dots, 2, 1.33);
    expect(points.length / 3).toBeLessThan(80);
    const line = curved(points);
    for (const d of dots) expect(Math.min(...line.map((l) => Math.hypot(l.x - d.x, l.y - d.y)))).toBeLessThan(1.3); // the curve is a dot each 2 points
    expect(line[0]).toMatchObject({ x: 50, y: 200 });
  });
  it("keeps a sharp corner sharp", () => {
    const line = curved([0, 0, 1, 100, 0, 1, 100, 100, 1]);
    expect(line.some((d) => d.x === 100 && d.y === 0)).toBe(true);
    expect(line.every((d) => d.y === 0 || d.x === 100)).toBe(true);
  });
  it("does not bow a straight stroke at the corners beside it", () => {
    const corners = [[80, 420], [110, 460], [140, 420], [170, 460], [200, 420]] as const, dots: Dot[] = [];
    for (const [i, [x, y]] of corners.entries()) { const to = corners[i + 1]; if (to) for (let j = 0; j < 20; j++) dots.push({ x: x + ((to[0] - x) * j) / 20, y: y + ((to[1] - y) * j) / 20, t: dots.length * 8 }); }
    const [points = []] = strokeOf(dots, 2, 1.33);
    const off = (x: number, y: number) => Math.min(...corners.slice(1).map((b, i) => distance(shape("line", ...(corners[i] as [number, number]), b[0], b[1], { width: 0 }), x, y)));
    expect(Math.max(...curved(points).map((d) => off(d.x, d.y)))).toBeLessThan(0.8);
  });
  it("is wider where it is pressed harder, and without that thinner where it is fast", () => {
    const at = (p: number, gap: number) => weights(Array.from({ length: 40 }, (_, i) => ({ x: i * gap, y: 0, t: i * 8, p })), 1)[20] as number;
    expect(at(0.9, 2)).toBeGreaterThan(at(0.2, 2) * 1.8);
    expect(at(0.5, 1)).toBeGreaterThan(at(0.5, 30) * 1.3);
    expect(at(0, 1)).toBe(at(0.5, 1));
  });
  it("a press is a dot, and nothing is no ink", () => {
    const [dot] = strokeOf([{ x: 10, y: 20, t: 0 }], 4, 1);
    const ys = inkPath(dot ?? [], 4).flatMap((c) => (c.length > 2 ? [c[2] as number] : []));
    expect(Math.min(...ys)).toBeLessThan(18); expect(Math.max(...ys)).toBeGreaterThan(22);
    expect(strokeOf([], 2, 1)).toEqual([]); expect(inkPath([], 2)).toEqual([]);
  });
  it("cuts a stroke with very many points into several that meet", () => {
    let seed = 7;
    const roll = () => { seed = (seed * 16807) % 2147483647; return seed; };
    const rough = Array.from({ length: 9000 }, (_, i) => ({ x: (i % 500) + 10, y: roll() % 700, t: i * 8 })), parts = strokeOf(rough, 2, 1);
    expect(parts.length).toBeGreaterThan(1);
    for (const [i, p] of parts.entries()) { expect(p.length).toBeLessThanOrEqual(MAX_POINTS * 3); const next = parts[i + 1]; if (next) expect(p.slice(-3)).toEqual(next.slice(0, 3)); }
  });
  it("a highlighter drawn along words is straight; one that bends is not touched", () => {
    expect(straightened([10, 100, 1, 60, 101.5, 1, 200, 102, 1], 13)).toEqual([10, 101, 1, 200, 101, 1]);
    expect(straightened([50, 10, 1, 51, 90, 1, 50.4, 200, 1], 13)).toEqual([50.2, 10, 1, 50.2, 200, 1]);
    const bent = [10, 100, 1, 100, 140, 1, 200, 100, 1];
    expect(straightened(bent, 13)).toBe(bent);
  });
  it("is kept small and comes back as it was; anything else comes back as nothing", () => {
    const [points = []] = strokeOf(wave(300), 2, 2);
    expect(unpacked(packed(points))).toEqual(points.map((v) => expect.closeTo(v, 6)));
    expect(packed(points).length).toBeLessThan((points.length / 3) * 6);
    expect(unpacked(packed([-12.5, 0, 0.55, 1999.9, -3, 1]))).toEqual([-12.5, 0, 0.55, 1999.9, -3, 1]);
    for (const bad of ["", "A", "AA", "!!!", "ggg", "________________"]) expect(unpacked(bad)).toBeNull();
  });
});

describe("what is under a press", () => {
  const box = shape("box", 100, 100, 300, 200), circle = shape("circle", 100, 300, 300, 400), arrow = shape("arrow", 50, 500, 250, 600);
  it("the ink of a mark, not the empty middle of a box or a circle", () => {
    expect(markAt([box, circle, arrow], 200, 100, 3)).toBe(box);
    expect(markAt([box], 200, 150, 5)).toBeNull();
    expect(markAt([circle], 200, 301, 3)).toBe(circle);
    expect(markAt([circle], 105, 305, 3)).toBeNull(); // the corner of its box
    expect(markAt([arrow], 150, 551, 3)).toBe(arrow);
    expect(markAt([arrow], 150, 580, 5)).toBeNull();
    expect(distance(stroke([10, 10, 1]), 10, 10)).toBe(0);
  });
  it("the one on top first, and one that is touched before one that is near", () => {
    const over = shape("line", 100, 100, 300, 100), near = shape("line", 100, 106, 300, 106);
    expect(markAt([box, over], 200, 100, 5)).toBe(over);
    expect(markAt([box, near], 200, 100.5, 8)).toBe(box);
  });
  it("the eraser takes what it passes over, however fast it goes", () => {
    const [a, b, c] = [shape("line", 100, 0, 100, 500), shape("line", 200, 0, 200, 500), shape("line", 400, 0, 400, 500)];
    expect(rubbed([a, b, c], { x: 20, y: 250 }, { x: 300, y: 250 }, 5)).toEqual([a, b]);
  });
  it("a frame takes what lies in it whole", () => { expect(within([box, circle, arrow], { x: 90, y: 90, w: 230, h: 400 })).toEqual([box, circle]); });
});

describe("shapes, notes and moving", () => {
  it("Shift makes a square, a round circle and a line at an eighth of a turn", () => {
    expect(squared("box", 100, 100, 160, 70)).toEqual({ x1: 160, y1: 40 });
    expect(squared("line", 0, 0, 100, 8)).toEqual({ x1: 100.3, y1: 0 });
    const d = squared("arrow", 0, 0, 100, 90); expect(d.x1).toBeCloseTo(d.y1, 6);
  });
  it("nothing goes off the page for good", () => {
    const m = shape("box", 100, 100, 140, 140), sheet = { width: 600, height: 800 };
    for (const [dx, dy] of [[-5000, 0], [5000, 5000], [0, -5000]] as const) {
      const by = reach([m], dx, dy, sheet), b = boundsOf(moved(m, by.dx, by.dy));
      expect(b.x + b.w).toBeGreaterThanOrEqual(9.9); expect(b.x).toBeLessThanOrEqual(590.1); expect(b.y + b.h).toBeGreaterThanOrEqual(9.9); expect(b.y).toBeLessThanOrEqual(790.1);
    }
  });
  it("a note stays on its page and grows with its words", () => {
    const n = { ...noteAt(595, 799, 1, { colour: "yellow", width: 11 }, { width: 600, height: 800 }), text: "one" };
    expect(n.x + n.w).toBeLessThanOrEqual(600); expect(boundsOf(n).y + boundsOf(n).h).toBeLessThanOrEqual(800);
    expect(boundsOf({ ...n, text: "a word ".repeat(40) }).h).toBeGreaterThan(boundsOf(n).h * 3);
  });
  it("each mark and each page has plain words", () => {
    const note: NoteMark = { ...noteAt(50, 50, 3, { colour: "yellow", width: 11 }, { width: 600, height: 800 }), text: "Ask\nabout this" };
    expect([said(shape("arrow", 0, 0, 9, 9)), said(note)]).toEqual(["Red arrow", "Note: Ask about this"]);
    expect(markedPages([note, stroke([1, 1, 1]), stroke([2, 2, 1]), shape("box", 0, 0, 9, 9, { page: 3 })])).toEqual([
      { page: 1, count: 2, what: "2 pen strokes", note: "" }, { page: 3, count: 2, what: "1 note, 1 box", note: "Ask about this" }]);
  });
  it("every colour a tool offers has a name, and each tool offers different ones", () => {
    for (const all of [PEN_COLOURS, WASH_COLOURS]) { expect(new Set(all).size).toBe(all.length); for (const c of all) expect(COLOURS[c].name).toBeTruthy(); }
  });
});

describe("undo", () => {
  it("goes back and forth, one gesture to a step", () => {
    const a = shape("line", 0, 0, 9, 9), b = shape("box", 0, 0, 9, 9);
    let p = changed(starting(), [a]);
    p = changed(p, [a, b], "g1"); p = changed(p, [b], "g1");
    expect(undone(p).now).toEqual([a]);
    expect(undone(undone(p)).now).toEqual([]);
    expect(redone(redone(undone(undone(p)))).now).toEqual([b]);
    expect(undone(starting()).now).toEqual([]);
    expect(redone(changed(undone(p), [])).now).toEqual([]); // a new change ends what could be done again
  });
});

// ---------------------------------------------------------------- storage

const sample: Mark[] = [shape("arrow", 1, 2, 30, 40), stroke([10, 10, 1, 20, 25.5, 0.8]), { id: "n", kind: "note", page: 2, colour: "green", width: 11, x: 5, y: 6, w: 160, text: "Zoë 日本" }, { ...stroke([1, 1, 1, 50, 1, 1]), id: "m", kind: "marker", colour: "yellow", width: 13 }];
function memory(start: Record<string, unknown> = {}) {
  const all = new Map(Object.entries(start)), kv: DrawKv = {
    get: async <T,>(k: string) => structuredClone(all.get(k)) as T | undefined, set: async (k, v) => { all.set(k, structuredClone(v)); }, delete: async (k) => { all.delete(k); },
    compareExchange: async (k, was, next) => { if (JSON.stringify(all.get(k)) !== JSON.stringify(was)) return false; if (next === undefined) all.delete(k); else all.set(k, structuredClone(next)); return true; },
  };
  return { all, kv };
}
describe("what is kept", () => {
  it("comes back as it was, and what is damaged is left out", () => {
    const rows = sample.map(packMark);
    expect(readMarks(JSON.parse(JSON.stringify({ v: 1, marks: rows })))).toEqual(sample);
    const bad = [null, 3, {}, { ...rows[0], c: "beige" }, { ...rows[0], id: "x", p: 0 }, { ...rows[0], id: "y", b: [1, 2, 3] }, { ...rows[1], id: "z", d: "%%" }, { ...rows[2], id: "q", w: 0 }, rows[0]];
    expect(readMarks({ v: 1, marks: [...rows, ...bad] })).toEqual(sample);
    for (const raw of [undefined, null, 5, { v: 2, marks: rows }, { v: 1 }]) expect(readMarks(raw)).toEqual([]);
  });
  it("two windows: each keeps what it did, and what a newer Reader wrote stays", () => {
    const [a, b, c, d] = sample as [Mark, Mark, Mark, Mark], newer = { id: "new", k: "stamp" }, stored = { v: 1, marks: [packMark(a), packMark(b), packMark(c), newer] };
    // Here b was erased and d drawn; meanwhile the other window recoloured a.
    const red = { ...a, colour: "green" as const }, theirs = { ...stored, marks: [packMark(red), packMark(b), packMark(c), newer] };
    const next = merged(theirs, [a, b, c], [a, c, d]);
    expect(readMarks(next)).toEqual([red, c, d]);
    expect(next?.marks.at(-1)).toEqual(newer);
    // And one it drew is not taken away by a change here.
    expect(readMarks(merged({ v: 1, marks: [packMark(a), packMark(d)] }, [a], []))).toEqual([d]);
    expect(merged({ v: 1, marks: [packMark(a)] }, [a], [])).toBeUndefined();
  });
  it("is written on top of what another window writes at the same moment", async () => {
    const { all, kv } = memory(), key = drawKey("w", "a b.pdf"), store = new DrawStore(kv, "w"), [a, b] = sample as [Mark, Mark];
    const { get } = kv;
    let once = true;
    kv.get = async (k: string) => { const v = await get(k); if (once) { once = false; all.set(key, { v: 1, marks: [packMark(b)] }); } return v as never; };
    expect(await store.keep("a b.pdf", [], [a])).toBe("yes");
    expect(readMarks(all.get(key)).map((m) => m.id).sort()).toEqual([a.id, b.id].sort());
  });
  it("never writes over what is no list of marks", async () => {
    const { all, kv } = memory({ [drawKey("w", "a.pdf")]: "damaged" }), store = new DrawStore(kv, "w");
    expect(await store.load("a.pdf")).toEqual({ marks: [], unread: true });
    expect(await store.keep("a.pdf", [], sample)).toBe("unread");
    expect(all.get(drawKey("w", "a.pdf"))).toBe("damaged");
  });
  it("holds a lot of handwriting, and knows when it is too much", () => {
    const [points = []] = strokeOf(wave(25), 2, 1.3), many = Array.from({ length: MAX_MARKS }, (_, i) => stroke(points, { id: `h${i}` }));
    expect(fits(many)).toBe(true);
    expect(fits([...many, ...sample])).toBe(false);
  });
  it("remembers colours it knows", () => { expect(readPens({ pen: { colour: "red", width: WIDTHS.pen[2] }, marker: { colour: "beige", width: 13 }, note: 4 })).toEqual({ pen: { colour: "red", width: 3.8 }, marker: { colour: "yellow", width: 13 }, note: { colour: "yellow", width: 11 } }); });
});

describe("a PDF being drawn on", () => {
  const desk = (o: Partial<DeskDeps> = {}, start: ConstructorParameters<typeof DrawDesk>[1] = {}) => {
    const told: string[] = [], wrote: unknown[] = [], d = new DrawDesk({ store: { keep: async (...a) => { wrote.push(a[2]); return "yes"; }, keepPens: async () => {} }, path: "a.pdf", say: (t) => { told.push(t); }, problem: (t) => { told.push(t); }, show: () => {}, ...o }, start);
    d.sheets.set(1, { width: 600, height: 800 });
    return { d, told, wrote };
  };
  it("draws, erases and brings back, each in one step", () => {
    const { d } = desk(), of = d.gesture();
    d.stroke("pen", 1, wave(40), 1); d.stroke("marker", 1, wave(40), 1); d.add([shape("box", 100, 400, 200, 500)]);
    expect(d.marks.map((m) => m.kind)).toEqual(["pen", "marker", "box"]);
    d.erase([d.marks[0] as Mark], of); d.erase([d.marks[0] as Mark], of);
    expect(d.marks).toHaveLength(1);
    d.undo(); expect(d.marks).toHaveLength(3);
    d.redo(); expect(d.marks).toHaveLength(1);
  });
  it("changes the colour and width of what is picked up, or of the tool", () => {
    const { d } = desk();
    d.restyle({ colour: "green", step: 2 }); d.stroke("pen", 1, wave(9), 1);
    expect(d.marks[0]).toMatchObject({ colour: "green", width: 3.8 });
    d.setTool("select"); d.choose([d.marks[0]?.id as string]); d.restyle({ colour: "red" }); d.restyle({ step: 0 });
    expect(d.marks[0]).toMatchObject({ colour: "red", width: 1.1 });
    expect(d.pens.pen).toEqual({ colour: "green", width: 3.8 });
    d.undo(); d.undo(); expect(d.marks[0]).toMatchObject({ colour: "green", width: 3.8 });
  });
  it("a note joins the rest once it holds words, and goes when they do", () => {
    const { d } = desk();
    d.setTool("note"); d.write(1, { x: 100, y: 100 }); expect(d.commit()).toBeNull(); expect(d.marks).toEqual([]);
    d.write(1, { x: 100, y: 100 }); d.type("Look here"); const n = d.commit(); expect(d.marks).toEqual([n]);
    d.edit(n?.id as string); d.type("Look there"); d.commit(); expect(d.marks).toMatchObject([{ id: n?.id, text: "Look there" }]);
    d.edit(n?.id as string); d.type("  "); d.commit(); expect(d.marks).toEqual([]);
    d.undo(); expect(d.marks).toMatchObject([{ text: "Look there" }]);
    // Undo while writing takes the words, and Redo brings them back.
    d.write(1, { x: 100, y: 300 }); d.type("Half a thou"); d.undo(); expect([d.marks.length, d.typing]).toEqual([1, null]);
    d.redo(); expect(d.marks).toMatchObject([{}, { text: "Half a thou" }]);
  });
  it("a note is kept while it is written, and leaves nothing behind when its words go again", async () => {
    const { d, wrote } = desk();
    d.write(1, { x: 100, y: 100 }); d.type("Ask about clause 4"); await d.keep();
    expect(wrote.at(-1)).toMatchObject([{ kind: "note", text: "Ask about clause 4" }]);
    expect([d.marks, d.typing?.text]).toEqual([[], "Ask about clause 4"]); // it is still being written
    d.type(""); d.commit(); await d.keep();
    expect(wrote.at(-1)).toEqual([]);
    d.write(1, { x: 100, y: 100 }); d.type("One"); const n = d.commit(); d.edit(n?.id as string); d.type("One, two"); await d.keep();
    expect(wrote.at(-1)).toMatchObject([{ id: n?.id, text: "One, two" }]);
  });
  it("says that a note is full when more is pasted than it holds", () => {
    const { d, told } = desk();
    d.write(1, { x: 100, y: 100 }); d.type("a".repeat(2001)); d.type("a".repeat(2002));
    expect([d.typing?.text.length, told]).toEqual([2000, [NOTE_FULL]]);
  });
  it("without a pointer: puts a shape on the page, moves it and changes its size", () => {
    const { d, told } = desk();
    d.setTool("arrow"); expect(d.place(1, { u: 0.5, v: 0.5 })).toBe(true);
    expect(d.marks).toMatchObject([{ kind: "arrow", x0: 240, y0: 400, x1: 360, y1: 400 }]);
    expect(told.at(-1)).toContain("Blue arrow added");
    d.nudge(4, 0); d.nudge(4, 0); d.nudge(0, 4, true);
    expect(d.marks).toMatchObject([{ x0: 248, x1: 368, y1: 404 }]);
    d.undo(); d.undo(); expect(d.marks).toMatchObject([{ x0: 240, y1: 400 }]);
    d.remove(); expect(d.marks).toEqual([]);
    d.setTool("pen"); expect(d.place(1, { u: 0.5, v: 0.5 })).toBe(false);
  });
  it("says once when storage refuses, goes on, and says nothing is full before it is", async () => {
    let kept: "yes" | "no" = "no";
    const { d, told } = desk({ store: { keep: async () => kept, keepPens: async () => {} } });
    d.stroke("pen", 1, wave(9), 1); await d.keep(); d.stroke("pen", 1, wave(12), 1); await d.keep();
    expect(told).toEqual([REFUSED]); expect(d.keeping).toBe("no"); expect(d.marks).toHaveLength(2);
    kept = "yes"; d.stroke("pen", 1, wave(15), 1); await d.keep(); expect(d.keeping).toBe("yes");
    const full = desk({}, { marks: Array.from({ length: MAX_MARKS }, (_, i) => stroke([1, 1, 1], { id: `f${i}` })) });
    expect(full.d.stroke("pen", 1, wave(9), 1)).toBe(false); expect(full.told).toEqual([FULL]); expect(full.d.marks).toHaveLength(MAX_MARKS);
  });
  it("one that is not in the workspace, or whose marks cannot be read, writes nothing", async () => {
    const open = desk({ path: "" }), unread = desk({}, { keeping: "unread" });
    for (const { d, wrote } of [open, unread]) { d.stroke("pen", 1, wave(9), 1); await d.keep(); expect(wrote).toEqual([]); }
    expect([open.d.keeping, unread.d.keeping]).toEqual(["open", "unread"]);
    const late = desk({ store: { keep: async () => "unread", keepPens: async () => {} } });
    late.d.stroke("pen", 1, wave(9), 1); await late.d.keep(); expect(late.told).toEqual([UNREADABLE]);
  });
  it("keeps the newest last when a write is still under way", async () => {
    const { d, wrote } = desk({ store: undefined as never });
    let free = () => {};
    (d.deps as { store: unknown }).store = { keepPens: async () => {}, keep: async (_p: string, _b: unknown, now: unknown[]) => { wrote.push(now.length); if (wrote.length === 1) await new Promise<void>((r) => { free = r; }); return "yes"; } };
    d.keeping = "yes";
    d.stroke("pen", 1, wave(9), 1); const first = d.keep();
    d.stroke("pen", 1, wave(12), 1); const second = d.keep(), third = d.keep();
    free(); await Promise.all([first, second, third]);
    expect(wrote).toEqual([1, 2]);
  });
});

describe("a PDF that is renamed", () => {
  const NONE = { passed: false, sitting: false, paper: false, dates: false }, from = drawKey("w", "old.pdf"), to = drawKey("w", "new.pdf"), kept = { v: 1, marks: [...sample.map(packMark), { id: "new", k: "stamp" }] };
  it("takes what was drawn on it along, all of it, and gives it back on Undo", async () => {
    const { all, kv } = memory({ [from]: kept });
    expect([await keepsMarks(kv as CarryKv, "w", "old.pdf", { ...NONE, drawn: true }), await keepsMarks(kv as CarryKv, "w", "new.pdf", { ...NONE, drawn: true })]).toEqual([true, false]);
    const c = await carryMarks(kv as CarryKv, "w", "old.pdf", "new.pdf", { ...NONE, drawn: true });
    expect([c.count, all.get(to), all.has(from)]).toEqual([1, kept, false]);
    await c.undo(); expect([all.get(from), all.has(to)]).toEqual([kept, false]);
  });
  it("joins what is drawn at the new path already, and takes back only what came", async () => {
    const own = { v: 1, marks: [{ ...packMark(sample[0] as Mark), id: "own" }] }, { all, kv } = memory({ [from]: kept, [to]: own }), ids = (k: string) => ((all.get(k) as { marks?: { id: string }[] } | undefined)?.marks ?? []).map((m) => m.id);
    const c = await carryMarks(kv as CarryKv, "w", "old.pdf", "new.pdf", { ...NONE, drawn: true });
    expect([c.count, ids(to), all.has(from)]).toEqual([1, ["own", ...kept.marks.map((m) => m.id)], false]);
    await c.undo(); expect([all.get(from), all.get(to)]).toEqual([kept, own]);
  });
  it("leaves both alone when they would not fit together, or when what is at the new path cannot be read", async () => {
    const many = { v: 1, marks: Array.from({ length: 4999 }, (_, i) => ({ id: `m${i}`, k: "stamp" })) };
    for (const there of [many, "damaged", { v: 2, marks: "more" }]) {
      const { all, kv } = memory({ [from]: kept, [to]: there });
      expect((await carryMarks(kv as CarryKv, "w", "old.pdf", "new.pdf", { ...NONE, drawn: true })).count).toBe(0);
      expect([all.get(from), all.get(to)]).toEqual([kept, there]);
    }
  });
});
