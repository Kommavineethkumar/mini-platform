import { describe, expect, it } from "vitest";
import { conversion, matchesShape, readRoom, type Coords } from "../src/collab";
import type { BoxShape as Shape, Connector } from "../src/model";

const shape = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 10, h: 10, rot: 0, fill: "accent", stroke: "accent", ...o });
/** A room's entries as [id, value, seq], and its marker. */
const room = (entries: [string, Shape, number, true?][], coords?: Coords) => ({
  entries: () => entries.map(([id, value, seq, pending]) => ({ id, value, seq, by: "usr_a", at: 1, ...(pending ? { pending } : {}) })),
  arrangement: (): Record<string, Coords> => (coords ? { coords } : {}),
});
const inner = (o: Partial<Shape>) => shape({ ...o, parent: { id: "f:2", pos: "V" } });

describe("coordinates the first Canvas wrote", () => {
  // A frame at (50, 0) holding one at (100, 100) on the canvas, which holds two shapes at (130, 120) and (140, 130).
  const legacy: [string, Shape, number][] = [
    ["f:1", shape({ kind: "frame", x: 50, y: 0, w: 500, h: 500 }), 1],
    ["f:2", shape({ kind: "frame", x: 100, y: 100, w: 200, h: 200, parent: { id: "f:1", pos: "V" } }), 2],
    ["c:1", inner({ x: 130, y: 120 }), 3],
    ["c:2", inner({ x: 140, y: 130 }), 4],
  ];
  const want = { "f:1": { x: 50, y: 0 }, "f:2": { x: 50, y: 100 }, "c:1": { x: 30, y: 20 }, "c:2": { x: 40, y: 30 } };

  it("without a marker every entry is in canvas coordinates; the app holds them relative to their frame", () => {
    const r = readRoom(room(legacy));
    expect(Object.fromEntries([...r.doc].map(([id, s]) => [id, { x: (s as Shape).x, y: (s as Shape).y }]))).toEqual(want);
    expect([...r.stale.keys()]).toEqual(["f:2", "c:1", "c:2"]);
    expect(r.stale.get("c:1")).toMatchObject({ x: 130, y: 120 });
  });

  it("reads a half-converted room right: entries written after the marker's seq are relative", () => {
    const half: [string, Shape, number][] = [legacy[0]!, ["f:2", shape({ kind: "frame", x: 50, y: 100, w: 200, h: 200, parent: { id: "f:1", pos: "V" } }), 6], legacy[2]!, ["c:2", inner({ x: 40, y: 30 }), 7]];
    const r = readRoom(room(half, { relativeAfter: 4 }));
    expect(Object.fromEntries([...r.doc].map(([id, s]) => [id, { x: (s as Shape).x, y: (s as Shape).y }]))).toEqual(want);
    expect([...r.stale.keys()]).toEqual(["c:1"]);
  });

  it("converts once: the marker first, then each stale entry from the value it read; nothing when done", () => {
    const ops = conversion(room(legacy));
    expect(ops[0]).toEqual({ op: "arr", key: "coords", value: { relativeAfter: 4 } });
    expect(ops.slice(1)).toEqual([
      { op: "set", id: "f:2", value: expect.objectContaining({ x: 50, y: 100 }), base: legacy[1]![1] },
      { op: "set", id: "c:1", value: expect.objectContaining({ x: 30, y: 20 }), base: legacy[2]![1] },
      { op: "set", id: "c:2", value: expect.objectContaining({ x: 40, y: 30 }), base: legacy[3]![1] },
    ]);
    // Opened half-way through: only what is left, and no second marker.
    const half: [string, Shape, number][] = [legacy[0]!, ["f:2", shape({ kind: "frame", x: 50, y: 100, w: 200, h: 200, parent: { id: "f:1", pos: "V" } }), 6], legacy[2]!, ["c:2", inner({ x: 40, y: 30 }), 7]];
    expect(conversion(room(half, { relativeAfter: 4 })).map((o) => (o.op === "set" ? o.id : o.op))).toEqual(["c:1"]);
    expect(conversion(room([legacy[0]!, ...half.slice(1).map(([id, v]): [string, Shape, number] => [id, v, 9])], { relativeAfter: 4 }))).toEqual([]);
  });

  it("never reads a write still on its way as absolute, and an empty room just gets the marker", () => {
    const mine = room([...legacy.slice(0, 3), ["c:9", inner({ x: 5, y: 5 }), 4.5, true]]);
    expect(readRoom(mine).doc.get("c:9")).toMatchObject({ x: 5, y: 5 });
    expect(conversion(mine)[0]).toEqual({ op: "arr", key: "coords", value: { relativeAfter: 3 } });
    expect(conversion(room([]))).toEqual([{ op: "arr", key: "coords", value: { relativeAfter: 0 } }]);
  });
});

describe("matchesShape", () => {
  const line = (): Connector => ({ kind: "connector", parent: { id: "root", pos: "a" }, from: { shape: "s:1", side: "right" }, to: { shape: "s:2", side: "left" },
    route: "elbow", stroke: "accent", fromHead: "none", toHead: "arrow" } as Connector);
  it("treats a connector the room handed back as a fresh copy as the same shape", () => {
    expect(matchesShape(line(), line())).toBe(true);
  });
  it("still sees a moved end", () => {
    expect(matchesShape(line(), { ...line(), to: { shape: "s:3", side: "left" } } as Connector)).toBe(false);
  });
});
