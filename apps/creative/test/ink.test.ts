// Draw together (Labs, ink.ts): strokes are read strictly and kept small, the pen smooths and tapers, the eraser and its
// Undo keep other people's later strokes, live strokes piece together from presence and let go once kept, and deleting a
// card takes its drawings with it.
import { describe, expect, it } from "vitest";
import {
  eraseOps, follow, GHOST_FADE_MS, inkId, inkIdProblem, inkLab, inkLabel, inkProblem, ingestInk, isStroke, keepPressure, liveInk, LIVE_HOLD_MS,
  linePath, newOn, newPadOn, nibOf, penPath, POINTS_EACH, pruneInk, quantise, restoreStrokes, simplify, speedPressure, STROKE_POINTS, STROKES_EACH,
  strokesByCard, touches, whoKey, withStroke, type Ink, type LiveDrawing, type Stroke,
} from "../src/ink";
import { removalOf, validEntry, type Item } from "../src/model";

const ann = { id: "ann", name: "Ann Lee" };
const ben = { id: "ben", name: "Ben" };
const stroke = (k: string, p: number[] = [10, 10, 5, 50, 40, 5, 90, 20, 5], extra: Partial<Stroke> = {}): Stroke => ({ k, c: "graphite", w: 2, p, ...extra });
const ink = (card: string, by: typeof ann, strokes: Stroke[], at = 1): Ink => ({ t: "ink", card, by, at, strokes });

describe("the lab switch", () => {
  it("is on only when the setting is exactly true", () => {
    expect(inkLab({ labsDraw: true })).toBe(true);
    expect(inkLab({ labsDraw: "true" })).toBe(false);
    expect(inkLab({})).toBe(false);
    expect(inkLab(null)).toBe(false);
  });
});

describe("what is kept", () => {
  it("reads a stroke strictly", () => {
    expect(isStroke(stroke("abc123"))).toBe(true);
    expect(isStroke(stroke("abc123", undefined, { m: true }))).toBe(true);
    expect(isStroke(stroke("ABC123"))).toBe(false);
    expect(isStroke({ ...stroke("abc123"), c: "gold" })).toBe(false);
    expect(isStroke({ ...stroke("abc123"), w: 4 })).toBe(false);
    expect(isStroke({ ...stroke("abc123"), extra: 1 })).toBe(false);
    expect(isStroke(stroke("abc123", [10, 10]))).toBe(false);
    expect(isStroke(stroke("abc123", [1001, 10, 5]))).toBe(false);
    expect(isStroke(stroke("abc123", [10, 10, 0]))).toBe(false);
    expect(isStroke(stroke("abc123", [10.5, 10, 5]))).toBe(false);
    expect(isStroke(stroke("abc123", Array(STROKE_POINTS * 3 + 3).fill(5)))).toBe(false);
  });

  it("refuses a drawing that is unreadable or too large", () => {
    expect(inkProblem(ink("c1", ann, [stroke("abc123")]) as unknown as Record<string, unknown>)).toBeNull();
    expect(inkProblem({ ...ink("c1", ann, []), card: "" } as unknown as Record<string, unknown>)).toMatch(/which card/);
    expect(inkProblem({ ...ink("c1", ann, []), more: 1 } as unknown as Record<string, unknown>)).toMatch(/cannot be read/);
    const many = Array.from({ length: STROKES_EACH + 1 }, (_, i) => stroke(`k${String(i).padStart(5, "0")}`));
    expect(inkProblem(ink("c1", ann, many) as unknown as Record<string, unknown>)).toMatch(/cannot be read/);
    const big = Array.from({ length: 8 }, (_, i) => stroke(`k${String(i).padStart(5, "0")}`, Array(STROKE_POINTS * 3).fill(5)));
    expect(inkProblem(ink("c1", ann, big) as unknown as Record<string, unknown>)).toMatch(/too large/);
  });

  it("keeps each person's drawing on a card under its own id, which holds nothing else", () => {
    const value = ink("c1", ann, [stroke("abc123")]);
    const id = inkId("c1", "ann");
    expect(id).toBe(`ink:c1:${whoKey("ann")}`);
    expect(whoKey("ann")).toBe(whoKey("ann"));
    expect(whoKey("ann")).not.toBe(whoKey("ben"));
    expect(validEntry(id, value)).toBeNull();
    expect(inkIdProblem(inkId("c1", "ben"), value)).not.toBeNull();
    expect(validEntry(inkId("c2", "ann"), value)).not.toBeNull();
    expect(validEntry("c1", value)).not.toBeNull();
    expect(validEntry(id, { t: "card", text: "Hi", lane: "a", by: ann, at: 1 })).not.toBeNull();
    // `by` is checked like every other entry.
    expect(validEntry(id, { ...value, by: { id: "ann" } })).not.toBeNull();
  });

  it("adds a stroke, dropping the person's oldest when full", () => {
    let now: Ink | undefined;
    for (let i = 0; i < STROKES_EACH + 2; i++) now = withStroke(now, "c1", ann, stroke(`k${String(i).padStart(5, "0")}`), 5) ?? now;
    expect(now?.strokes).toHaveLength(STROKES_EACH);
    expect(now?.strokes[0]?.k).toBe("k00002");
    expect(withStroke(undefined, "c1", ann, { ...stroke("abc123"), c: "gold" as never }, 1)).toBeNull();
    let points = 0;
    let big: Ink | undefined;
    for (let i = 0; i < 10; i++) big = withStroke(big, "c1", ann, stroke(`b${String(i).padStart(5, "0")}`, Array(STROKE_POINTS * 3).fill(5)), 1) ?? big;
    for (const s of big?.strokes ?? []) points += s.p.length / 3;
    expect(points).toBeLessThanOrEqual(POINTS_EACH);
  });

  it("deletes a card's drawings with the card", () => {
    const entries = [
      { id: "c1", value: { t: "card", text: "Hi", lane: "a", by: ann, at: 1 } as Item, seq: 1 },
      { id: inkId("c1", "ann"), value: ink("c1", ann, [stroke("abc123")]) as Item, seq: 2 },
      { id: inkId("c2", "ann"), value: ink("c2", ann, [stroke("abc123")]) as Item, seq: 3 },
    ];
    expect(removalOf(entries as never, "c1").map((o) => o.id)).toEqual(["c1", inkId("c1", "ann")]);
    expect(removalOf(entries.values() as never, "c1").map((o) => o.id)).toEqual(["c1", inkId("c1", "ann")]);
  });
});

describe("what a card shows", () => {
  it("puts everyone's strokes together, markers under pens, oldest drawer first", () => {
    const by = strokesByCard([
      { id: "x", value: ink("c1", ben, [stroke("bbbbb1"), stroke("mmmmm1", undefined, { m: true })], 5) },
      { id: "y", value: ink("c1", ann, [stroke("aaaaa1")], 2) },
      { id: "z", value: { t: "card" } },
    ]);
    expect(by.get("c1")?.map((s) => s.stroke.k)).toEqual(["mmmmm1", "aaaaa1", "bbbbb1"]);
    expect(inkLabel(by.get("c1") ?? [])).toBe("Sketch by Ann Lee and Ben");
    expect(inkLabel([])).toBe("Sketch");
  });
});

describe("the pen", () => {
  it("follows the pointer part of the way, more for a marker", () => {
    expect(follow(null, 10, 10, 0.5, 0.4)).toEqual([10, 10, 0.5]);
    const [x] = follow([0, 0, 0.5], 100, 0, 0.5, 0.4);
    expect(x).toBeCloseTo(60);
  });

  it("thins a fast stroke and fills a slow one, gently", () => {
    const fast = speedPressure(1, 10), slow = speedPressure(0.2, 0);
    expect(fast).toBeLessThan(1);
    expect(fast).toBeGreaterThan(0.18);
    expect(slow).toBeGreaterThan(0.2);
    expect(keepPressure(0)).toBe(1);
    expect(keepPressure(1)).toBe(9);
  });

  it("keeps points whole and on the sketch", () => {
    expect(quantise([[-5, 700, 0.5], [10.4, 20.6, 1]])).toEqual([0, 600, 5, 10, 21, 9]);
  });

  it("thins a straight run of points and caps a long stroke", () => {
    const line: number[] = [];
    for (let i = 0; i <= 100; i++) line.push(i * 5, 100, 5);
    expect(simplify(line)).toEqual([0, 100, 5, 500, 100, 5]);
    const wiggle: number[] = [];
    for (let i = 0; i < 2000; i++) wiggle.push(Math.round(i / 2) % 1000, Math.round(300 + 200 * Math.sin(i / 7)), 5);
    expect(simplify(wiggle, 100).length / 3).toBeLessThanOrEqual(100);
  });

  it("draws a pen stroke as a closed, tapered shape, and a dot for a tap", () => {
    const d = penPath([10, 10, 5, 100, 10, 5, 200, 10, 5], 2);
    expect(d.startsWith("M")).toBe(true);
    expect(d.endsWith("Z")).toBe(true);
    expect(penPath([50, 50, 5], 2)).toMatch(/a/);
    expect(linePath([0, 0, 5, 10, 10, 5, 20, 0, 5])).toMatch(/^M0 0Q/);
    expect(penPath([], 2)).toBe("");
  });

  it("erases what it touches", () => {
    const s = stroke("abc123", [100, 100, 5, 300, 100, 5]);
    expect(touches(s, 200, 105)).toBe(true);
    expect(touches(s, 200, 200)).toBe(false);
  });
});

describe("the eraser and its Undo", () => {
  it("writes each person's drawing again without the erased strokes, or removes it", () => {
    const a = ink("c1", ann, [stroke("aaaaa1"), stroke("aaaaa2")]);
    const b = ink("c1", ben, [stroke("bbbbb1")]);
    const read = (id: string) => (id === "a" ? a : id === "b" ? b : undefined);
    const ops = eraseOps(new Map([["a", new Set(["aaaaa1"])], ["b", new Set(["bbbbb1"])]]), read) as { op: string; id: string; value?: Ink }[];
    expect(ops[0]).toEqual({ op: "set", id: "a", value: { ...a, strokes: [a.strokes[1]] } });
    expect(ops[1]).toEqual({ op: "del", id: "b" });
  });

  it("puts strokes back in their place and keeps strokes drawn meanwhile", () => {
    const was = ink("c1", ann, [stroke("aaaaa1"), stroke("aaaaa2"), stroke("aaaaa3")]);
    const now = ink("c1", ann, [stroke("aaaaa2"), stroke("aaaaa4")]);
    expect(restoreStrokes(now, was).strokes.map((s) => s.k)).toEqual(["aaaaa1", "aaaaa2", "aaaaa3", "aaaaa4"]);
    expect(restoreStrokes(undefined, was)).toBe(was);
  });
});

describe("live strokes", () => {
  const d = (): LiveDrawing => ({ on: "c1", id: "ben", name: "Ben", hue: 1, strokes: [], seen: 0 });

  it("reads a peer's live ink strictly", () => {
    expect(liveInk({ "creative.ink": { on: "c1", s: 0, from: 0, c: "blue", w: 2, pts: [1, 2, 3], done: 0 } })).toMatchObject({ on: "c1", pts: [1, 2, 3] });
    expect(liveInk({ "creative.ink": { on: "c1", s: 0, from: 0, c: "gold", w: 2, pts: [], done: 0 } })).toBeNull();
    expect(liveInk({})).toBeNull();
    // Points past the first bad one are left out.
    expect(liveInk({ "creative.ink": { on: "c1", s: 0, from: 0, c: "blue", w: 2, pts: [1, 2, 3, 5000, 1, 1, 4, 5, 6], done: 0 } })?.pts).toEqual([1, 2, 3]);
  });

  it("pieces a stroke together without repeating points, and lets it go once kept", () => {
    const drawing = d();
    expect(ingestInk(drawing, { on: "c1", s: 0, from: 0, c: "blue", w: 2, pts: [1, 1, 5, 2, 2, 5], done: 0 }, 0)).toBe(true);
    expect(ingestInk(drawing, { on: "c1", s: 0, from: 1, c: "blue", w: 2, pts: [2, 2, 5, 3, 3, 5], done: 0 }, 10)).toBe(true);
    expect(drawing.strokes[0]?.p).toEqual([1, 1, 5, 2, 2, 5, 3, 3, 5]);
    expect(nibOf(drawing)).toEqual({ x: 3, y: 3 });
    // The stroke finishes: the next beat says one is done and carries no points.
    ingestInk(drawing, { on: "c1", s: 1, from: 0, c: "blue", w: 2, pts: [], done: 1 }, 100);
    expect(drawing.strokes).toHaveLength(1);
    expect(drawing.strokes[0]?.ended).toBe(100);
    expect(nibOf(drawing)).toBeNull();
    expect(pruneInk(drawing, 100 + LIVE_HOLD_MS - 1)).toBe(true);
    expect(pruneInk(drawing, 100 + LIVE_HOLD_MS)).toBe(false);
  });

  it("keeps a new card's sketch whole while drawn, and fades it when the person stops", () => {
    const on = newPadOn("ideas", "abc123");
    expect(newOn(on)).toEqual({ lane: "ideas", pad: "abc123" });
    expect(newOn("c1")).toBeNull();
    const drawing = { ...d(), on };
    ingestInk(drawing, { on, s: 0, from: 0, c: "blue", w: 2, pts: [1, 1, 5], done: 0 }, 0);
    ingestInk(drawing, { on, s: 1, from: 0, c: "blue", w: 2, pts: [], done: 1 }, 10);
    expect(pruneInk(drawing, 10_000)).toBe(true);
    expect(drawing.strokes).toHaveLength(1);
    drawing.gone = 10_000;
    expect(pruneInk(drawing, 10_000 + GHOST_FADE_MS)).toBe(false);
  });
});
