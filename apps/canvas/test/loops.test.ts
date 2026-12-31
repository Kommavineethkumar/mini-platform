// Loops (Labs): which lines of a diagram go back to an earlier step, decided the same way on every board, and that the
// painter draws such a line dashed and quieter, with a turning-arrow mark instead of nothing at its middle.
import { describe, expect, it } from "vitest";
import { backsOver, LOOP_ALPHA, LOOP_BESIDE, LOOP_MARK, loopBacks, loopsLab } from "../src/loops";
import type { Connector, Doc, Rect, Shape, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { hitTest, Layout } from "../src/spatial";
import { FIXED_PALETTE, connector, recorder, rect, sceneOf } from "./fixtures/boards";

const id = (s: string) => s as ShapeId;
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
const line = (from: string, to: string, o: Partial<Connector> = {}) => connector({ from: { shape: id(from), side: "auto" }, to: { shape: id(to), side: "auto" }, ...o });
// A flow down the page: draft (a:1) → review (a:2) → done (a:3), and review sends work back to draft.
const flow = (back: Partial<Connector> = {}) => docOf([
  ["a:1", rect({ x: 0, y: 0 })], ["a:2", rect({ x: 0, y: 200 })], ["a:3", rect({ x: 0, y: 400 })],
  ["l:1", line("a:1", "a:2")], ["l:2", line("a:2", "a:3")], ["l:3", line("a:2", "a:1", back)],
]);
const boxes = (doc: Doc) => (s: ShapeId): Rect | undefined => { const r = doc.get(s); return r && "w" in r ? { x: r.x as number, y: r.y as number, w: r.w as number, h: r.h as number } : undefined; };

describe("loops", () => {
  it("is on only for an explicit true", () => {
    expect(loopsLab({ labsLoops: true })).toBe(true);
    expect(loopsLab({ labsLoops: "yes" })).toBe(false);
    expect(loopsLab(null)).toBe(false);
  });

  it("marks the line that goes back, not the forward ones", () => {
    const doc = flow();
    expect([...loopBacks(doc, boxes(doc))]).toEqual(["l:3"]);
  });

  it("reads an arrow at the start of a line as pointing back along it", () => {
    const doc = flow({ from: { shape: id("a:1"), side: "auto" }, to: { shape: id("a:2"), side: "auto" }, fromHead: "arrow", toHead: "none" });
    expect([...loopBacks(doc, boxes(doc))]).toEqual(["l:3"]);
  });

  it("ignores lines with no arrow or two, and lines to a free point", () => {
    expect(loopBacks(flow({ toHead: "none" }), () => undefined).size).toBe(0);
    expect(loopBacks(flow({ fromHead: "arrow" }), () => undefined).size).toBe(0);
    const loose = docOf([["a:1", rect()], ["l:1", connector({ from: { shape: id("a:1"), side: "auto" }, to: { x: 500, y: 0 } })]]);
    expect(loopBacks(loose, () => undefined).size).toBe(0);
  });

  it("with no start, begins at the shape top left, so every board agrees", () => {
    // A ring of three with no way in: the line back to the top shape closes it.
    const doc = docOf([
      ["a:7", rect({ x: 0, y: 400 })], ["a:5", rect({ x: 0, y: 0 })], ["a:6", rect({ x: 0, y: 200 })],
      ["l:9", line("a:7", "a:5")], ["l:8", line("a:6", "a:7")], ["l:7", line("a:5", "a:6")],
    ]);
    expect([...loopBacks(doc, boxes(doc))]).toEqual(["l:9"]);
    // The same doc built in another order gives the same answer.
    const shuffled = new Map([...doc].reverse());
    expect([...loopBacks(shuffled, boxes(shuffled))]).toEqual(["l:9"]);
  });

  it("walks a long chain without running out of stack", () => {
    const entries: [string, Shape][] = [];
    for (let i = 0; i < 1500; i++) entries.push([`a:${i}`, rect({ y: i * 10 })]);
    for (let i = 1; i < 1500; i++) entries.push([`l:${i}`, line(`a:${i - 1}`, `a:${i}`)]);
    entries.push(["l:0", line("a:1499", "a:0")]);
    const doc = docOf(entries);
    expect([...loopBacks(doc, boxes(doc))]).toEqual(["l:0"]);
  });

  it("draws a line that goes back dashed and quieter, with its turning arrow", () => {
    const doc = flow(), layout = new Layout(doc);
    const paint = (loops?: ReadonlySet<ShapeId>) => {
      const r = recorder();
      draw(r.g, sceneOf(layout, loops ? { loops } : {}), { x: 0, y: 0, zoom: 1 }, { w: 800, h: 800, dpr: 1 }, FIXED_PALETTE);
      return r.calls;
    };
    const plain = paint(), marked = paint(new Set([id("l:3")]));
    const dashes = (calls: { op: string; args: unknown[] }[]) => calls.filter((c) => c.op === "setLineDash" && (c.args[0] as number[]).length > 0).length;
    expect(dashes(marked)).toBe(dashes(plain) + 1);
    expect(marked.some((c) => c.op === "=globalAlpha" && c.args[0] === LOOP_ALPHA)).toBe(true);
    expect(marked.filter((c) => c.op === "arc" && c.args[2] === LOOP_MARK).length).toBe(1);
    expect(plain.filter((c) => c.op === "arc" && c.args[2] === LOOP_MARK).length).toBe(0);
  });

  it("draws the way back beside the way there when two shapes point at each other, and it is pressed where it is drawn", () => {
    const doc = flow(), layout = new Layout(doc), backs = loopBacks(doc, boxes(doc));
    const there = layout.path(id("l:1"))?.points ?? [], over = layout.path(id("l:3"))?.points ?? [];
    expect([...over].reverse()).toEqual(there);
    layout.beside = backsOver(doc, backs, (s) => layout.path(s), (s) => layout.bounds(s));
    expect([...layout.beside.keys()]).toEqual(["l:3"]);
    const back = layout.path(id("l:3"))?.points ?? [];
    expect(back.map((p) => Math.abs(p.x - (there[0]?.x ?? 0)))).toEqual([LOOP_BESIDE, LOOP_BESIDE]);
    expect(back.map((p) => p.y)).toEqual(over.map((p) => p.y));
    expect(layout.path(id("l:1"))?.points).toEqual(there);
    const mid = ((back[0]?.y ?? 0) + (back[1]?.y ?? 0)) / 2;
    expect(hitTest(layout, back[0]?.x ?? 0, mid)).toBe("l:3");
    expect(hitTest(layout, there[0]?.x ?? 0, mid)).toBe("l:1");
  });

  it("keeps the words of the way back off the line that goes there", () => {
    const doc = flow({ text: "needs changes" }), layout = new Layout(doc);
    layout.beside = backsOver(doc, loopBacks(doc, boxes(doc)), (s) => layout.path(s), (s) => layout.bounds(s));
    const there = layout.path(id("l:1"))?.points[0]?.x ?? 0, back = layout.path(id("l:3"));
    // Half of thirteen letters is far wider than the room between the two lines.
    expect(Math.abs((back?.mid.x ?? 0) - there)).toBeGreaterThan(50);
    expect(Math.sign((back?.mid.x ?? 0) - there)).toBe(Math.sign((back?.points[0]?.x ?? 0) - there));
  });

  it("leaves a way back that has a side of its own where it is", () => {
    const doc = flow({ from: { shape: id("a:2"), side: "right" }, to: { shape: id("a:1"), side: "right" } }), layout = new Layout(doc);
    expect(backsOver(doc, loopBacks(doc, boxes(doc)), (s) => layout.path(s), (s) => layout.bounds(s)).size).toBe(0);
  });
});
