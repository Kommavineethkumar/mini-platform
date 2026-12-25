// "See what changed" for a map of code (src/codemap/since.ts): the comparison, its words, and bringing the map up to date.
import { describe, expect, it } from "vitest";
import { codeOps, readCodeArrival } from "../src/codemap/arrive";
import { codeOf } from "../src/codemap/look";
import { cardsOf, isSame, mapOf, readNow, sinceDrawn, sinceNames, sinceOps, sinceWords, type MapNow } from "../src/codemap/since";
import { buildTree, transact, validShape, type BoxShape, type Connector, type Doc, type ShapeId } from "../src/model";
import { sourceOf } from "../src/shapeSource";
import { Layout } from "../src/spatial";

const NOW = 1_800_000_000_000, FILES = ["src/a.ts", "src/b.ts", "src/x/c.ts", "src/x/d.ts"];
let n = 0;
const nextId = () => `t:${++n}` as ShapeId;
const frames = [{ name: "src", x: 0, y: 0, w: 460, h: 100, tint: "ok" }, { name: "src/x", x: 0, y: 200, w: 460, h: 180, tint: "private" }];
const cards = FILES.map((path, i) => ({ as: "file", name: path.split("/").at(-1), sub: "one", x: 20 + 200 * (i % 2), y: i < 2 ? 20 : 220, w: 160, h: 54, tint: i < 2 ? "ok" : "private", frame: i < 2 ? 0 : 1, source: { kind: "file", path, line: 1 } }));
// a uses b, a and c use each other, b uses d.
const arrows = [{ from: 0, to: 1, via: [] }, { from: 0, to: 2, via: [[100, 150]], both: true, circle: true }, { from: 1, to: 3, via: [] }];
function drawn(shared = false): { l: Layout; map: ShapeId } {
  const r = readCodeArrival({ fromEditor: { v: 1, id: "abcdefgh12345678", at: NOW, title: "src, 4 files · 1 circle", map: { w: 460, h: 380, frames, cards, arrows, of: { kind: "folder", path: "src" } } } }, NOW);
  if (!r?.ok) throw new Error("not read");
  const doc: Doc = new Map(), { ops, top } = codeOps(r.value.what, { doc, tree: buildTree(doc), beside: null, anchor: { x: 0, y: 0 }, nextId, shared });
  return { l: new Layout(transact(doc, ops).doc), map: top[0] as ShapeId };
}
const of = (l: Layout) => (id: ShapeId) => sourceOf(l.doc.get(id), false);
const files = (uses: Record<string, string[]>) => Object.entries(uses).map(([path, u]) => ({ path, names: "one", uses: u }));
const SAME: MapNow = { files: files({ "src/a.ts": ["src/b.ts", "src/x/c.ts"], "src/b.ts": ["src/x/d.ts"], "src/x/c.ts": ["src/a.ts"], "src/x/d.ts": [] }), gone: [], circles: 1, whole: true };
const update = (l: Layout, map: ShapeId, now: MapNow) => { const s = sinceDrawn(l, map, of(l), now), r = sinceOps(l, map, of(l), now, s, nextId), t = transact(l.doc, r.ops); return { s, ...r, after: new Layout(t.doc), inverse: t.inverse }; };
const joins = (l: Layout, map: ShapeId) => { const at = new Map([...cardsOf(l, map, of(l))].map(([p, id]) => [id, p])); return [...l.doc.values()].flatMap((s) => { const c = s as Connector; return c.kind === "connector" && "shape" in c.from && "shape" in c.to ? [`${at.get(c.from.shape)} ${c.fromHead === "arrow" ? "<" : ""}> ${at.get(c.to.shape)}`] : []; }).sort(); };

describe("a map that knows what it was drawn of", () => {
  it("says so on a board of one's own, and not where others can open it", () => {
    const own = drawn(), team = drawn(true);
    expect(mapOf(own.l.doc.get(own.map))).toEqual({ kind: "folder", path: "src" });
    expect(mapOf(team.l.doc.get(team.map))).toBeNull();
    expect(mapOf({ kind: "frame", code: { as: "map", of: { kind: "disk", path: "/" } } })).toBeNull();
  });
  it("is the same while nothing changed", () => { const { l, map } = drawn(); expect(isSame(sinceDrawn(l, map, of(l), SAME))).toBe(true); });
  it("reads the answer strictly", () => {
    expect(readNow(SAME)).toEqual(SAME);
    expect([null, {}, { ...SAME, files: [{ path: "", names: "", uses: [] }] }, { ...SAME, gone: [1] }].map(readNow)).toEqual([null, null, null, null]);
  });
});

describe("what changed", () => {
  // b.ts is gone, e.ts and y/f.ts are new, a uses e and no longer c, which still uses a.
  const later: MapNow = { files: files({ "src/a.ts": ["src/x/e.ts"], "src/x/c.ts": ["src/a.ts"], "src/x/d.ts": [], "src/x/e.ts": ["src/x/d.ts"], "src/y/f.ts": ["src/x/e.ts"] }), gone: ["src/b.ts"], circles: 0, whole: true };
  it("is said in one line", () => {
    const { l, map } = drawn(), s = sinceDrawn(l, map, of(l), later);
    expect(sinceWords(s)).toBe("2 files new and 1 gone since you drew it");
    expect(sinceNames(s, l)).toBe("New: e.ts, f.ts. Gone: b.ts. 4 arrows changed.");
    expect(sinceWords({ ...s, fresh: [], add: [], drop: [] })).toBe("1 file gone since you drew it");
    expect(sinceWords({ ...s, fresh: [], gone: [] })).toBe("4 arrows changed since you drew it");
  });
  it("comes on the map without moving anything, and goes in one step back", () => {
    const { l, map } = drawn(), { ops, added, after, inverse } = update(l, map, later);
    for (const [id, s] of l.doc) { const b = after.doc.get(id) as BoxShape | undefined; if (s.kind !== "connector") expect([b?.x, b?.y, b?.parent], id).toEqual([(s as BoxShape).x, (s as BoxShape).y, s.parent]); }
    for (const [id, s] of after.doc) expect(validShape(id, s), id).toBeNull();
    expect(added).toHaveLength(2);
    expect(joins(after, map)).toEqual(["src/a.ts > src/b.ts", "src/a.ts > src/x/e.ts", "src/b.ts > src/x/d.ts", "src/x/c.ts > src/a.ts", "src/x/e.ts > src/x/d.ts", "src/y/f.ts > src/x/e.ts"]);
    const at = cardsOf(after, map, of(after)), face = (p: string) => codeOf(after.doc.get(at.get(p) as ShapeId))?.now;
    expect([face("src/b.ts"), face("src/x/e.ts"), face("src/a.ts")]).toEqual(["gone", "new", undefined]);
    expect((after.doc.get(map) as BoxShape).text).toBe("src, 5 files");
    expect([...transact(transact(l.doc, ops).doc, inverse).doc.entries()].sort()).toEqual([...l.doc.entries()].sort());
  });
  it("puts a new card in its folder's frame when there is room, else at the side, over nothing", () => {
    const { l, map } = drawn(), { added, after } = update(l, map, later), tree = after.tree, [e, f] = added as [ShapeId, ShapeId];
    expect((after.doc.get(tree.parents.get(e) as ShapeId) as BoxShape).text).toBe("src/x");
    expect(tree.parents.get(f)).toBe(map);
    expect((after.doc.get(f) as BoxShape).text).toBe("f.ts\nsrc/y · one");
    const boxes = [...cardsOf(after, map, of(after)).values()].map((id) => after.bounds(id));
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) if (a && b) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y).toBe(true);
    const outer = after.bounds(map), last = after.bounds(f);
    expect(outer && last && last.x + last.w <= outer.x + outer.w).toBe(true);
  });
  it("is the same again afterwards, and a file that comes back is itself again", () => {
    const { l, map } = drawn(), { after } = update(l, map, later);
    expect(isSame(sinceDrawn(after, map, of(after), later))).toBe(true);
    const back = update(after, map, { ...later, files: [...later.files, ...files({ "src/b.ts": ["src/x/d.ts"] })], gone: [] });
    expect(back.s.back).toHaveLength(1);
    expect(codeOf(back.after.doc.get(back.s.back[0] as ShapeId))?.now).toBeUndefined();
  });
  it("gives an arrow its second head when the other file answers in kind", () => {
    const { l, map } = drawn(), now: MapNow = { ...SAME, files: SAME.files.map((f) => (f.path === "src/b.ts" ? { ...f, uses: ["src/a.ts", "src/x/d.ts"] } : f)) }, { after } = update(l, map, now);
    expect(joins(after, map)).toContain("src/a.ts <> src/b.ts");
  });
  it("calls nothing unjoined when not every file was read", () => {
    const { l, map } = drawn(), now: MapNow = { ...SAME, whole: false, files: SAME.files.filter((f) => f.path !== "src/x/d.ts").map((f) => ({ ...f, uses: f.uses.filter((u) => u !== "src/x/d.ts") })) };
    expect(isSame(sinceDrawn(l, map, of(l), now))).toBe(true);
    expect(sinceDrawn(l, map, of(l), { ...now, whole: true }).left).toHaveLength(1);
  });
});
