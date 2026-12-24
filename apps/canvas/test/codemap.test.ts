// Code from the Editor on a board (src/codemap/): what is read of it, the shapes it becomes, how they are drawn, and what is said of code that changed.
import { describe, expect, it } from "vitest";
import { codeOps, codeSentence, codeSize, linesSize, readCodeArrival, type CodeArrival, type CodeTarget } from "../src/codemap/arrive";
import { codeOf, codeSvg, partsOf } from "../src/codemap/look";
import { looksOf, piecesOf } from "../src/codemap/looked";
import { codeWay, viaOf } from "../src/codemap/way";
import { connectorPath, boxesOf } from "../src/connector";
import { buildTree, transact, validShape, type Connector, type BoxShape, type Doc, type ShapeId } from "../src/model";
import type { Palette } from "../src/render";
import { splitSources } from "../src/shapeSource";
import { Layout } from "../src/spatial";
import { IDENTITY } from "../src/transform";

const NOW = 1_800_000_000_000;
const card = (over: Record<string, unknown> = {}) => ({ as: "file", name: "a.ts", sub: "one, two", x: 20, y: 20, w: 160, h: 54, tint: "ok", frame: 0, source: { kind: "file", path: "src/a.ts", line: 1 }, ...over });
const map = (over: Record<string, unknown> = {}) => ({ w: 400, h: 400, frames: [{ name: "src", x: 0, y: 0, w: 200, h: 100, tint: "ok" }, { name: "src/x", x: 0, y: 200, w: 200, h: 100, tint: "private" }], cards: [card(), card({ name: "b.ts", y: 220, tint: "private", frame: 1 }), card({ as: "outside", name: "zod", sub: "", x: 300, source: undefined })], arrows: [{ from: 0, to: 1, via: [[90, 110], [90, 190]], circle: true, both: true }], ...over });
const sent = (over: Record<string, unknown> = {}) => ({ fromEditor: { v: 1, id: "abcdefgh12345678", at: NOW, title: "src, 2 files · 1 circle", own: { board: "canvas.copy.11111111-1111-4111-8111-111111111111", title: "Map of src" }, map: map(), ...over } });
const read = (p: unknown): CodeArrival => { const r = readCodeArrival(p, NOW); if (!r?.ok) throw new Error(r ? r.reason : "nothing"); return r.value; };
let n = 0;
const target = (doc: Doc = new Map(), over: Partial<CodeTarget> = {}): CodeTarget => ({ doc, tree: buildTree(doc), beside: null, anchor: { x: 0, y: 0 }, nextId: () => `t:${++n}` as ShapeId, shared: false, ...over });
const board = (what: CodeArrival["what"], over: Partial<CodeTarget> = {}) => { const placed = codeOps(what, target(new Map(), over)), { doc } = transact(new Map(), placed.ops); return { placed, doc, list: [...doc.values()] }; };

describe("what is read", () => {
  it("is the Editor's drawing, field by field", () => {
    const v = read(sent());
    expect(v.own).toEqual({ board: "canvas.copy.11111111-1111-4111-8111-111111111111", title: "Map of src" });
    expect(v.what.kind === "map" && v.what.cards[2]).toMatchObject({ as: "outside", name: "zod", source: null });
    expect(codeSize(v.what)).toBe(1 + 3 + 2 + 1);
  });
  it("is nothing without the Editor's key, and refused in words when it does not read", () => {
    expect(readCodeArrival({ board: "x" }, NOW)).toBeNull();
    for (const bad of [sent({ v: 2 }), sent({ id: "no" }), sent({ title: "" }), sent({ map: map({ cards: [] }) }), sent({ map: map({ cards: [card({ x: Number.NaN })] }) }), sent({ map: map({ cards: [card({ frame: 9 })] }) }), sent({ map: map({ arrows: [{ from: 0, to: 0, via: [] }] }) }), sent({ map: map({ arrows: [{ from: 0, to: 1, via: [["x", 1]] }] }) }), sent({ map: undefined, lines: { text: "x".repeat(5_000) } })])
      expect(readCodeArrival(bad, NOW)).toEqual({ ok: false, reason: "Canvas could not read what was sent. Try again from the Editor." });
    expect(readCodeArrival(sent({ at: NOW - 3_600_000 }), NOW)).toMatchObject({ ok: false, reason: expect.stringContaining("a while ago") });
  });
  it("takes no board but one of the person's own by name, and no source but code", () => {
    expect(read(sent({ own: { board: "canvas.secret", title: "X" } })).own).toEqual({ title: "X" });
    expect(read(sent({ own: undefined })).own).toBeNull();
    const v = read(sent({ map: map({ cards: [card({ source: { kind: "page", url: "https://a.example" } })], arrows: [] }) }));
    expect(v.what.kind === "map" && v.what.cards[0]?.source).toBeNull();
  });
});

describe("on the board", () => {
  it("is one frame that holds the folders, their cards and the arrows, every shape valid", () => {
    const { placed, doc } = board(read(sent()).what);
    expect(placed.top).toHaveLength(1);
    for (const [id, s] of doc) expect(validShape(id, s), id).toBeNull();
    const tree = buildTree(doc), outer = placed.top[0] as ShapeId, folders = (tree.children.get(outer) ?? []).filter((id) => doc.get(id)?.kind === "frame");
    expect(folders.map((id) => (doc.get(id) as BoxShape).text)).toEqual(["src", "src/x"]);
    const first = (tree.children.get(folders[0] as ShapeId) ?? []).map((id) => doc.get(id) as BoxShape);
    expect(first[0]).toMatchObject({ kind: "rect", text: "a.ts\none, two", x: 20, y: 20, fill: "ok", code: { as: "file" }, source: { kind: "file", path: "src/a.ts", line: 1 } });
    const line = [...doc.values()].find((s) => s.kind === "connector") as Connector;
    expect(line).toMatchObject({ parent: { id: outer }, stroke: "danger", fromHead: "arrow", toHead: "arrow", from: { side: "bottom" }, to: { side: "top" } });
  });
  it("draws one folder without a frame inside the frame", () => {
    const { list } = board(read(sent({ map: map({ frames: [map().frames[0]], cards: [card(), card({ name: "b.ts", y: 120 })], arrows: [] }) })).what);
    expect(list.filter((s) => s.kind === "frame")).toHaveLength(1);
  });
  it("goes beside what is there", () => {
    const { placed } = board(read(sent()).what, { beside: { x: 100, y: 40, w: 300, h: 10 } });
    expect(placed.bounds).toMatchObject({ x: 560, y: 40 });
  });
  it("keeps lines of code with their place, without its folders where others can open the board", () => {
    const what = read(sent({ title: "isFree", map: undefined, lines: { place: "src/slots.ts, lines 3–5", short: "slots.ts, lines 3–5", text: "a {\n\tb\n}", source: { kind: "file", path: "src/slots.ts", line: 3, to: 5 } } })).what;
    const own = board(what).list[0] as BoxShape, team = board(what, { shared: true });
    expect(own.text).toBe("isFree\nsrc/slots.ts, lines 3–5\n\na {\n\tb\n}");
    expect((team.list[0] as BoxShape).text).toBe("isFree\nslots.ts, lines 3–5\n\na {\n\tb\n}");
    // The path is about this computer: it is taken off before the shape is written there.
    expect(JSON.stringify(splitSources(team.placed.ops, true).ops)).not.toContain("src/");
    expect(linesSize("x", "y", Array.from({ length: 90 }, () => "z".repeat(300)))).toEqual({ w: 680, h: 62 + 40 * 18 + 14 });
  });
  it("says what landed", () => { expect(codeSentence(read(sent()).what)).toBe("2 files and 1 arrow, each from what uses to what is used."); });
});

describe("the lines", () => {
  const at = (x: number, y: number) => ({ x, y });
  it("go through their points, and pass over those that are no longer on the way", () => {
    const way = codeWay(at(0, 0), at(100, 100), true, [at(50, 40), at(50, 60)], IDENTITY) ?? [];
    expect(way[0]).toEqual(at(0, 0));
    expect(way.at(-1)).toEqual(at(100, 100));
    expect(way).toContainEqual(at(50, 60));
    expect(codeWay(at(0, 50), at(100, 100), true, [at(50, 40)], IDENTITY)?.some((p) => p.y < 50)).toBe(false);
    expect(codeWay(at(0, 100), at(0, 0), true, [], IDENTITY)).toBeNull();
  });
  it("read strictly", () => { expect([viaOf([[1, 2]]), viaOf([[1]]), viaOf("x"), viaOf([[1, Number.NaN]])]).toEqual([[at(1, 2)], null, null, null]); });
  it("a card that was moved takes its end along", () => {
    const { doc, placed } = board(read(sent()).what), id = [...doc].find(([, s]) => s.kind === "connector")?.[0] as ShapeId, line = doc.get(id) as Connector, card = (line.to as { shape: ShapeId }).shape;
    const path = (d: Doc) => { const l = new Layout(d); return connectorPath(line, boxesOf(d, (x) => l.transform(x)), l.space(placed.top[0] as ShapeId)); };
    const before = path(doc)?.points.at(-1), moved = transact(doc, [{ op: "update", id: card, patch: { x: (doc.get(card) as BoxShape).x + 70 } }]).doc, after = path(moved)?.points.at(-1);
    expect((after?.x ?? 0) - (before?.x ?? 0)).toBe(70);
  });
});

describe("a card", () => {
  const pal = { ground: "#fff", ink: "#111", muted: "#777", accent: "#00f", sel: "#eee", font: "Inter", mono: "Mono", fills: { ok: { fill: "#efe", stroke: "#0a0" }, neutral: { fill: "#fff", stroke: "#999" } }, peers: [] } as unknown as Palette;
  const width = (t: string, px: number) => t.length * px * 0.6;
  const shape = { w: 200, h: 54, fill: "ok", stroke: "ok", text: "a.ts\none, two" } as const;
  it("is its words: the name, what is said of it, and the code in a face for code", () => {
    expect(codeSvg(shape, { as: "file" }, pal, width)).toMatch(/font-weight="600"[^>]*>a\.ts<.*fill="#777"[^>]*>one, two</);
    const code = codeSvg({ ...shape, w: 300, h: 130, text: "isFree\nslots.ts, line 3\n\nif (a < b) {\n  // no\n}" }, { as: "lines" }, pal, width);
    expect(code).toContain('font-family="Mono" font-size="12" font-weight="400" fill="#111" xml:space="preserve">if (a &lt; b) {<');
    expect(code).toContain('fill="#777" xml:space="preserve">  // no<');
    expect(partsOf("a\nb\n\nc\n\nd")).toEqual({ name: "a", sub: "b", code: ["c", "", "d"] });
  });
  it("says in words what became of it, and how many lines have no room", () => {
    expect(codeSvg(shape, { as: "file", now: "gone" }, pal, width)).toContain(">Gone<");
    expect(codeSvg({ ...shape, w: 300 }, { as: "lines" }, pal, width, "Changed since")).toContain(">Changed since<");
    expect(codeSvg({ ...shape, h: 112, text: `a\nb\n\n${"x\n".repeat(9)}x` }, { as: "lines" }, pal, width)).toContain(">9 more lines<");
  });
  it("is only what reads as one", () => {
    const s = { kind: "rect", code: { as: "file" } } as unknown as BoxShape;
    expect(codeOf(s)?.as).toBe("file");
    expect(codeOf({ ...s, code: { as: "virus" } })).toBeUndefined();
    expect(codeOf({ ...s, kind: "frame" })).toBeUndefined();
  });
});

describe("whether the code still reads so", () => {
  it("asks about the cards of lines that say where they are from, twenty at most", () => {
    const lines = (i: number): [ShapeId, BoxShape] => [`a:${i}` as ShapeId, { kind: "rect", text: `n${i}\np\n\ncode`, code: { as: "lines" } } as unknown as BoxShape];
    const doc: Doc = new Map([...Array.from({ length: 30 }, (_, i) => lines(i)), ["b:1" as ShapeId, { kind: "rect", text: "a.ts", code: { as: "file" } } as unknown as BoxShape]]);
    const got = piecesOf(doc, (id) => (id === "a:0" ? null : { kind: "file", path: "a.ts", line: 4 }));
    expect(got).toHaveLength(20);
    expect(got[0]).toEqual({ key: "n1\np\n\ncode", path: "a.ts", line: 4, to: 4, text: "code" });
  });
  it("says only what the Editor said", () => {
    expect(looksOf({ items: [{ state: "changed" }, { state: "same" }, { state: "gone" }, { state: "nofile" }, { state: "moved" }] }, 5)).toEqual(["Changed since", "", "No longer in the file", "The file is gone", ""]);
    expect(looksOf({ items: [] }, 1)).toEqual([""]);
    expect(looksOf(null, 1)).toEqual([""]);
  });
});
