import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type Box, boxAt, faceAt, LANDED, LAP, LENGTH, PART, PARTS, partsOf, type UnfoldGeo, unfoldFrames } from "./unfoldShape";

const GEO: UnfoldGeo = { w: 360, h: 480, x: 336, below: false, r: 12, face: { x: 29, y: 29, size: 32 } };
const GEOS: UnfoldGeo[] = [GEO, { ...GEO, x: 180, h: 700 }, { ...GEO, x: 2, h: 200, r: 14 }, { ...GEO, x: 90, face: null }];
const FRAME = 1000 / 60;
const times = (to = LENGTH) => Array.from({ length: Math.floor(to / FRAME) + 1 }, (_, i) => i * FRAME);
const read = (t: unknown) => {
  const m = /^translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+), ([\d.]+)\)$/.exec(String(t));
  if (!m) throw new Error(`no place: ${String(t)}`);
  return m.slice(1).map(Number) as [number, number, number, number];
};

describe("the shape of the menu bar window as it opens", () => {
  it("stays inside the window, never smaller than its own corners, and is the window when it lands", () => {
    for (const geo of GEOS) {
      for (const ms of times()) {
        const b = boxAt(ms, geo);
        expect(Math.min(b.l, b.t)).toBeGreaterThanOrEqual(0);
        expect(b.r).toBeLessThanOrEqual(geo.w);
        expect(b.b).toBeLessThanOrEqual(geo.h);
        expect(Math.min(b.r - b.l, b.b - b.t)).toBeGreaterThanOrEqual(2 * geo.r - .01);
      }
      expect(boxAt(LANDED, geo)).toEqual({ l: 0, t: 0, r: geo.w, b: geo.h });
    }
  });

  it("goes in even steps: no edge jumps, and none waits on the way", () => {
    for (const geo of GEOS) {
      const boxes = times(LANDED).map((ms) => boxAt(ms, geo));
      for (const [edge, way] of [["l", geo.w], ["r", geo.w], ["b", geo.h]] as [keyof Box, number][]) {
        const steps = boxes.slice(1).map((b, i) => Math.abs(b[edge] - (boxes[i]?.[edge] ?? 0)));
        expect(Math.max(...steps)).toBeLessThan(way * .17);
        // From one step to the next the pace changes a little, never all at once.
        for (let i = 1; i < steps.length; i++) expect(Math.abs((steps[i] ?? 0) - (steps[i - 1] ?? 0))).toBeLessThan(way * .1);
      }
    }
  });

  it("is drawn without a gap and with corners that are never stretched", () => {
    for (const geo of GEOS) {
      for (const ms of times()) {
        const b = boxAt(ms, geo), p = partsOf(b, geo.r);
        const at = Object.fromEntries(PARTS.map((k) => [k, read(p[k])])) as Record<typeof PARTS[number], [number, number, number, number]>;
        for (const k of ["tl", "tr", "bl", "br"] as const) expect(at[k].slice(2)).toEqual([1, 1]);
        // An edge gets longer along itself only, so its line keeps its width.
        expect([at.top[3], at.bottom[3], at.left[2], at.right[2]]).toEqual([1, 1, 1, 1]);
        // It begins under one corner and ends under the other.
        expect(at.tl[0] + geo.r - at.top[0]).toBeCloseTo(LAP, 1);
        expect(at.top[0] + at.top[2] * PART - at.tr[0]).toBeCloseTo(LAP, 1);
        expect(at.left[1] + at.left[3] * PART - at.bl[1]).toBeCloseTo(LAP, 1);
        for (const [is, want] of [[at.tl[0], b.l], [at.tl[1], b.t], [at.br[0] + geo.r, b.r], [at.br[1] + geo.r, b.b]] as const) expect(is).toBeCloseTo(want, 1);
      }
    }
  });

  it("carries the face to its place in the head, inside the shape all the way", () => {
    for (const geo of GEOS) {
      for (const ms of times(LANDED)) {
        const f = faceAt(ms, geo), b = boxAt(ms, geo);
        expect(f.x).toBeGreaterThan(b.l);
        expect(f.x).toBeLessThan(b.r);
        expect(f.y).toBeGreaterThan(b.t);
        expect(f.y).toBeLessThan(b.b);
      }
    }
    const end = faceAt(LENGTH, GEO);
    expect([end.x, end.y, end.sx * 64, end.sy * 64]).toEqual([29, 29, 32, 32]);
  });

  it("rises out of a taskbar under the window as it falls out of a menu bar over it", () => {
    const down = unfoldFrames({ ...GEO, face: null }), up = unfoldFrames({ ...GEO, face: null, below: true });
    const mid = 8;
    const [, top] = read(down.tl[mid]?.transform), [, bottom] = read(up.bl[mid]?.transform);
    expect(bottom + GEO.r).toBeCloseTo(GEO.h - top, 0);
    // Its face still lands where the head is, which is at the top.
    const last = unfoldFrames({ ...GEO, below: true }).face.at(-1);
    expect(read(last?.transform).slice(0, 2)).toEqual([29, 29]);
  });

  it("stays flush to the icon edge and clips the warm wash strictly inside the hairline", () => {
    for (const geo of GEOS) {
      for (const ms of times()) expect(boxAt(ms, geo).t).toBe(0);
      const frames = unfoldFrames(geo).light;
      expect(frames.every((f) => typeof f.clipPath === "string" && f.clipPath.startsWith("inset(") && f.clipPath.includes(" round "))).toBe(true);
    }
  });

  it("lands at the moment the styles show the window under it", () => {
    const css = readFileSync(new URL("./unfold.css", import.meta.url), "utf8");
    const at = Math.ceil(LANDED / LENGTH * 100);
    expect(css).toMatch(new RegExp(`mu-under \\{[^}]*\\} ${at}%`));
    expect(css).toMatch(new RegExp(`mu-clear \\{[^}]*\\} 5%, ${at}%`));
  });
});

describe("outlines in the menu bar window", () => {
  const css = readFileSync(new URL("./menubar.css", import.meta.url), "utf8");
  it("keeps the ring of what reaches the scrolling middle's sides inside its own edge", () => {
    expect(css).toMatch(/\.mb-body :is\(\.mb-row, \.mb-tile, \.mb-app, \.mb-stat, \.chip, \.mk-swap-ib\):focus-visible \{\s*outline-offset: -2px/);
  });
  it("never scales the whole window with its hairlines, nor a ring", () => {
    expect(/@keyframes mb-drop \{.*\}/.exec(css)?.[0]).not.toMatch(/scale/);
    for (const [rule] of css.matchAll(/\.mb-(?:tile|app|send):active[^{]*\{/g)) expect(rule).toContain(":focus-visible");
  });
});
