import { describe, expect, it } from "vitest";
import { bends, fitInk, INK_LIVE_CHARS, INK_MAX_CHARS, inkDistance, lengthOf, readInk, rubbed, strokeOf, thin, touches, type InkPt } from "../../src/ink/ink";

const wave = (n: number, press = false): InkPt[] => Array.from({ length: n }, (_, i) => ({ x: 100 + i * 2, y: 50 + Math.sin(i / 9) * 30, ...(press ? { p: 0.3 + 0.4 * Math.abs(Math.sin(i / 20)) } : {}) }));

describe("a stroke as it is stored", () => {
  it("comes back where it was drawn, in a few hundred bytes", () => {
    const pts = wave(400), s = strokeOf(pts, 4)!, back = readInk(s.ink)!;
    expect(JSON.stringify(s.ink).length).toBeLessThan(700);
    expect(back.pts.length).toBeLessThan(150);
    for (const p of pts) expect(inkDistance({ ...back, nib: 0.01 }, { x: p.x - s.x, y: p.y - s.y })).toBeLessThan(0.7);
    expect([back.w, back.h]).toEqual([s.w, s.h]);
  });
  it("holds the whole of its ink in its box, a highlighter's square ends included", () => {
    const s = strokeOf([{ x: 0, y: 0 }, { x: 40, y: 40 }], 20, { marker: true })!;
    expect(s.x).toBeLessThanOrEqual(-14);
    expect(s.x + s.w).toBeGreaterThanOrEqual(54);
  });
  it("keeps how hard the pen was pressed only when it changed, and never for a highlighter", () => {
    expect(readInk(strokeOf(wave(60, true), 4)!.ink)!.pts.some((p) => p.p !== undefined)).toBe(true);
    expect(strokeOf(wave(60).map((p) => ({ ...p, p: 0.5 })), 4)!.ink.press).toBeUndefined();
    expect(strokeOf(wave(60, true), 20, { marker: true })!.ink.press).toBeUndefined();
  });
  it("never grows past its limit, however long the scribble, nor in presence", () => {
    const long = Array.from({ length: 30000 }, (_, i) => ({ x: Math.sin(i * 1.7) * 900 + i / 10, y: Math.cos(i * 2.3) * 900 }));
    expect(strokeOf(long, 4)!.ink.d.length).toBeLessThanOrEqual(INK_MAX_CHARS);
    const live = strokeOf(long, 4, { most: INK_LIVE_CHARS })!;
    expect(live.ink.d.length).toBeLessThanOrEqual(INK_LIVE_CHARS);
    expect(readInk(live.ink)).not.toBeNull();
  });
  it("is a dot when the pen only touched the board", () => {
    const s = strokeOf([{ x: 5, y: 5 }], 8)!;
    expect(readInk(s.ink)!.pts).toHaveLength(1);
    expect(touches(fitInk({ w: s.w, h: s.h, ink: s.ink })!, { x: 4, y: 4 }, { x: 4, y: 4 }, 1)).toBe(true);
  });
  it("is refused, without a throw, when it does not read", () => {
    const good = strokeOf(wave(20), 4)!.ink;
    for (const bad of [null, 1, "x", {}, { ...good, v: 2 }, { ...good, d: "" }, { ...good, d: "!!" }, { ...good, d: "g" }, { ...good, d: "D" }, { ...good, s: 0 }, { ...good, nib: Number.NaN }, { ...good, w: 1 }, { ...good, d: "A".repeat(INK_MAX_CHARS + 2) }]) {
      expect(readInk(bad)).toBeNull();
    }
  });
  it("stretches with its box, its line growing with it", () => {
    const s = strokeOf(wave(50), 4)!, big = fitInk({ w: s.w * 2, h: s.h * 2, ink: s.ink })!, was = fitInk({ w: s.w, h: s.h, ink: s.ink })!;
    expect(big.nib).toBeCloseTo(8);
    expect(big.pts[3]!.x).toBeCloseTo(was.pts[3]!.x * 2);
  });
});

describe("the smooth line", () => {
  it("passes through every point and stays by a straight part", () => {
    const pts = [{ x: 0, y: 0 }, { x: 5, y: 6 }, { x: 300, y: 6 }, { x: 306, y: 0 }], b = bends(pts);
    expect(b.map((p) => [p.x, p.y])).toEqual(pts.slice(1).map((p) => [p.x, p.y]));
    for (const c of b) for (const y of [c.ay, c.by]) { expect(y).toBeGreaterThan(-4); expect(y).toBeLessThan(12); }
  });
  it("keeps a sharp corner sharp", () => {
    const [first, second] = bends([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 0, y: 5 }]);
    expect([first!.bx, first!.by]).toEqual([50, 0]);
    expect([second!.ax, second!.ay]).toEqual([50, 0]);
  });
  it("leaves out only what is on the way", () => {
    expect(thin([{ x: 0, y: 0 }, { x: 5, y: 0.1 }, { x: 10, y: 0 }], 0.3)).toHaveLength(2);
    expect(thin([{ x: 0, y: 0 }, { x: 5, y: 3 }, { x: 10, y: 0 }], 0.3)).toHaveLength(3);
  });
});

describe("rubbing out part of a stroke", () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 0 }];
  it("cuts it in two, each part ending clear of the eraser", () => {
    const parts = rubbed(line, 4, { x: 50, y: -20 }, { x: 50, y: 20 }, 8);
    expect(parts).toHaveLength(2);
    expect(parts[0]!.at(-1)!.x).toBeCloseTo(40, 1);
    expect(parts[1]![0]!.x).toBeCloseTo(60, 1);
  });
  it("shortens an end, takes the whole when it is all rubbed, and hands back the same points when it was not touched", () => {
    const end = rubbed(line, 4, { x: 100, y: 0 }, { x: 95, y: 0 }, 8);
    expect(end).toHaveLength(1);
    expect(lengthOf(end[0]!)).toBeCloseTo(85, 0);
    expect(rubbed(line, 4, { x: 0, y: 0 }, { x: 100, y: 0 }, 8)).toEqual([]);
    expect(rubbed([{ x: 3, y: 3 }], 4, { x: 0, y: 0 }, { x: 1, y: 1 }, 8)).toEqual([]);
    expect(rubbed(line, 4, { x: 50, y: 30 }, { x: 60, y: 30 }, 8)[0]).toBe(line);
  });
  it("cuts a bar the eraser jumped right over between two moves", () => {
    expect(rubbed([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 1000, y: 0 }], 2, { x: 500, y: -400 }, { x: 500, y: 400 }, 3)).toHaveLength(2);
  });
});
