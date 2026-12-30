// The board after a change is placed step by step (`Layout.update`), and must always stand as one placed from nothing.
import { describe, expect, it } from "vitest";
import {
  BOX_KINDS, FILLS, moveOps, patchDoc, removeOps, transact, type BoxShape, type Doc, type DocOp, type Shape, type ShapeId, type Side,
} from "../src/model";
import { Layout, hitTest } from "../src/spatial";
import { connector, rect } from "./fixtures/boards";

/** The same numbers in the same order for the same seed (mulberry32). */
function numbers(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("a board placed step by step", () => {
  it("runs a line to the new outline as soon as its shape is changed to another", () => {
    const a = "me1:1" as ShapeId, b = "me1:2" as ShapeId, c = "me1:3" as ShapeId;
    const doc: Doc = new Map<ShapeId, Shape>([[a, rect({ w: 120, h: 90 })], [b, rect({ x: 400, w: 120, h: 90 })], [c, connector({ from: { shape: a, side: "right" }, to: { shape: b, side: "auto" } })]]);
    const layout = new Layout(doc);
    const was = layout.path(c)?.points[0];
    layout.update(transact(doc, [{ op: "update", id: a, patch: { kind: "triangle" } }]).doc);
    expect(layout.path(c)?.points[0]).toEqual(new Layout(layout.doc).path(c)?.points[0]);
    expect(layout.path(c)?.points[0]).not.toEqual(was);
  });

  it("stands as one placed from nothing, whatever changed", () => {
    for (let seed = 1; seed <= 150; seed++) {
      const r = numbers(seed);
      const pick = <T,>(of: readonly T[]): T => of[Math.floor(r() * of.length)] as T;
      const whole = (n: number) => Math.round(r() * n);
      const pos = () => pick(["V", "W", "X", "Y", "a", "b", "VV", "WV"]);
      let doc: Doc = new Map(), n = 0;
      const layout = new Layout(doc);
      const made = (ids: readonly ShapeId[], id: ShapeId): Shape => {
        const parent = { id: r() < 0.4 && ids.length ? pick(ids) : ("root" as const), pos: pos() }, others = ids.filter((x) => x !== id);
        if (r() < 0.25 && others.length > 2) {
          const from = pick(others), to = r() < 0.8 ? { shape: pick(others), side: pick<Side | "auto">(["auto", "top", "left"]) } : { x: whole(500), y: whole(500) };
          if (!("shape" in to) || to.shape !== from) return connector({ parent, from: { shape: from, side: "auto" }, to, route: pick(["elbow", "straight"] as const), ...(r() < 0.3 ? { text: "yes" } : {}), ...(r() < 0.3 ? { curve: true } : {}) });
        }
        return rect({ kind: r() < 0.4 ? "frame" : pick(BOX_KINDS), parent, x: whole(800) - 400, y: whole(800) - 400, w: whole(300), h: whole(300), rot: r() < 0.2 ? r() * 6 : 0, fill: pick(FILLS), ...(r() < 0.2 ? { clip: true } : {}), ...(r() < 0.1 ? { hidden: true } : {}), ...(r() < 0.1 ? { mind: { folded: r() < 0.5 } } : {}) });
      };
      const change = (ids: readonly ShapeId[]): DocOp[] => {
        const k = r(), id = pick(ids), of = () => pick(ids);
        if (k < 0.45 || ids.length < 4) return Array.from({ length: 1 + whole(3) }, () => { const next = `me1:${++n}` as ShapeId; return { op: "create", id: next, shape: made(ids, next) }; });
        if (k < 0.55) return removeOps(doc, layout.tree, [id]);
        if (k < 0.62) return [{ op: "delete", id }];
        if (k < 0.7) return [{ op: "delete", id }, { op: "create", id, shape: made(ids, id) }];
        if (k < 0.82) return moveOps(layout, [id, of()], whole(200) - 100, whole(200) - 100, r() < 0.5);
        if (doc.get(id)?.kind === "connector") return [{ op: "update", id, patch: { toMark: "diamond", weight: "heavy", text: "no" } }];
        const patch = pick<Partial<BoxShape>>([{ kind: pick(BOX_KINDS) }, { fill: pick(FILLS) }, { hidden: true }, { hidden: undefined }, { clip: true }, { clip: undefined }, { w: whole(300), rot: r() * 6 }, { parent: { id: of(), pos: pos() } }]);
        return [{ op: "update", id, patch }];
      };
      for (let step = 0; step < 25; step++) {
        const mine = transact(doc, change([...doc.keys()])).doc, was = doc;
        // As one's own edit, or as the room tells of someone else's.
        doc = r() < 0.6 ? mine : patchDoc(was, [...mine].filter(([id, s]) => was.get(id) !== s).map(([id, value]) => ({ id, value })), [...was.keys()].filter((id) => !mine.has(id)));
        layout.update(doc);
        const fresh = new Layout(doc), at = `seed ${seed}, step ${step}`;
        const told = (l: Layout) => [...doc.keys()].map((id) => {
          const slot = l.index.slotOf(id) ?? -1;
          return { id, bounds: l.bounds(id), m: l.transform(id), line: l.path(id), clips: l.clipOf(id), shown: l.visible(id), look: slot < 0 ? null : [l.flags[slot], l.fillStroke[slot], l.rankArr[slot]] };
        });
        expect(told(layout), at).toEqual(told(fresh));
        for (let i = 0; i < 10; i++) { const x = whole(800) - 400, y = whole(800) - 400; expect(hitTest(layout, x, y), at).toBe(hitTest(fresh, x, y)); }
      }
    }
  });
});
