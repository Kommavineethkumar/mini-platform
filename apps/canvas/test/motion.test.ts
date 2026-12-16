// Motion that confirms an action: the easing curve, the view travelling to a zoom's destination, a placed shape
// settling in, a selection outline fading in, a shape taken off fading away and a snap guide fading once let go. Pure arithmetic, then what the painter does with it, and that a
// picture or export (a scene without any of it) is drawn exactly as before.
import { assert, describe, expect, it } from "vitest";
import {
  ARRIVE_FROM_SCALE, ARRIVE_MS, arrival, easeOutCubic, GUIDE_FADE_MS, guideFade, LEAVE_MS, LEAVE_TO_SCALE, leaving, sameView, SELECT_FADE_MS,
  selectionFade, tweenViewport, ZOOM_EASE_MS,
} from "../src/motion";
import type { BoxShape, Shape, ShapeId } from "../src/model";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

const A = "a:1" as ShapeId;
const SIZE = { w: 800, h: 600, dpr: 1 };
const VP = { x: 0, y: 0, zoom: 1 };

describe("easeOutCubic", () => {
  it("starts at 0, ends at 1, rises all the way and stays inside 0..1", () => {
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    let last = -1;
    for (let i = 0; i <= 20; i++) { const v = easeOutCubic(i / 20); expect(v).toBeGreaterThan(last); last = v; }
    expect([easeOutCubic(-1), easeOutCubic(2), easeOutCubic(Number.NaN)]).toEqual([0, 1, 1]);
  });

  it("is fast at first and gentle at the end", () => {
    expect(easeOutCubic(0.5)).toBeGreaterThan(0.8);
    expect(easeOutCubic(0.9) - easeOutCubic(0.8)).toBeLessThan(easeOutCubic(0.2) - easeOutCubic(0.1));
  });

  it("names short durations, a quarter second or less", () => {
    expect(ZOOM_EASE_MS).toBeGreaterThanOrEqual(180);
    expect(ZOOM_EASE_MS).toBeLessThanOrEqual(240);
    expect(ARRIVE_MS).toBeLessThanOrEqual(150);
    expect(SELECT_FADE_MS).toBeLessThanOrEqual(150);
  });
});

describe("tweenViewport", () => {
  const from = { x: 0, y: 0, zoom: 1 }, to = { x: 200, y: 150, zoom: 2 };

  it("is `from` at 0 and exactly `to` at 1", () => {
    expect(tweenViewport(from, to, 0, 800, 600)).toBe(from);
    expect(tweenViewport(from, to, 1, 800, 600)).toBe(to);
    expect(tweenViewport(from, to, 5, 800, 600)).toBe(to);
  });

  it("zooms by equal ratios, so half way from 1 to 4 is 2", () => {
    expect(tweenViewport(from, { x: 0, y: 0, zoom: 4 }, 0.5, 800, 600).zoom).toBeCloseTo(2, 10);
  });

  it("keeps the middle of the stage on the same world point through a zoom about the middle", () => {
    // `to` is a 2x zoom about the middle of an 800x600 stage from `from`: the world point (400, 300) stays put.
    for (const t of [0.1, 0.33, 0.5, 0.9]) {
      const v = tweenViewport(from, to, t, 800, 600);
      expect(v.x + 400 / v.zoom).toBeCloseTo(400, 9);
      expect(v.y + 300 / v.zoom).toBeCloseTo(300, 9);
    }
  });

  it("moves the middle in a straight line for a pan with a zoom", () => {
    const a = { x: 0, y: 0, zoom: 1 }, b = { x: 1000, y: 0, zoom: 0.5 };
    const mid = tweenViewport(a, b, 0.5, 800, 600);
    // Middles: (400, 300) and (1000 + 800, 0 + 600) = (1800, 600); half way is (1100, 450).
    expect(mid.x + 400 / mid.zoom).toBeCloseTo(1100, 9);
    expect(mid.y + 300 / mid.zoom).toBeCloseTo(450, 9);
  });

  it("sameView tells a sub-pixel difference from a real one", () => {
    expect(sameView(from, { x: 0.1, y: -0.1, zoom: 1 })).toBe(true);
    expect(sameView(from, { x: 2, y: 0, zoom: 1 })).toBe(false);
    expect(sameView(from, { x: 0, y: 0, zoom: 1.01 })).toBe(false);
  });
});

describe("arrival and selection fade", () => {
  it("a placed shape starts smaller and faint, grows to full, and is done after ARRIVE_MS", () => {
    expect(arrival(0)).toEqual({ scale: ARRIVE_FROM_SCALE, alpha: 0 });
    const mid = arrival(ARRIVE_MS / 2);
    assert.isNotNull(mid);
    expect(mid.scale).toBeGreaterThan(ARRIVE_FROM_SCALE);
    expect(mid.scale).toBeLessThan(1);
    expect(mid.alpha).toBeGreaterThan(0.5);
    expect(arrival(ARRIVE_MS)).toBeNull();
    expect(arrival(Number.NaN)).toBeNull();
  });

  it("a selection outline fades in and is done after SELECT_FADE_MS", () => {
    expect(selectionFade(0)).toBe(0);
    expect(selectionFade(SELECT_FADE_MS / 2)).toBeGreaterThan(0.5);
    expect(selectionFade(SELECT_FADE_MS)).toBeNull();
  });
});

describe("leaving and guide fade", () => {
  it("a shape taken off shrinks a little and fades, and is gone once the time is up", () => {
    expect(leaving(0)).toEqual({ scale: 1, alpha: 1 });
    const half = leaving(LEAVE_MS / 2);
    assert.isNotNull(half);
    expect(half.alpha).toBeGreaterThan(0);
    expect(half.alpha).toBeLessThan(1);
    expect(half.scale).toBeGreaterThan(LEAVE_TO_SCALE);
    expect(half.scale).toBeLessThan(1);
    expect(leaving(LEAVE_MS)).toBeNull();
    expect(leaving(Number.NaN)).toBeNull();
  });

  it("a guide let go of fades out over its time, then is gone", () => {
    expect(guideFade(0)).toBe(1);
    const half = guideFade(GUIDE_FADE_MS / 2);
    assert.isNotNull(half);
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(1);
    expect(guideFade(GUIDE_FADE_MS)).toBeNull();
  });
});

describe("drawing motion", () => {
  const board = () => new Layout(new Map<ShapeId, Shape>([[A, rect({ x: 100, y: 100, w: 100, h: 50 })]]));

  it("draws a settling shape smaller about its middle and fainter, then puts the alpha back", () => {
    const r = recorder();
    draw(r.g, sceneOf(board(), { arriving: new Map([[A, { scale: 0.5, alpha: 0.25 }]]) }), VP, SIZE, FIXED_PALETTE);
    const ops = r.calls.map((c) => c.op);
    const at = ops.indexOf("=globalAlpha");
    expect(r.calls[at]?.args).toEqual([0.25]);
    expect(ops.lastIndexOf("save", at)).toBeGreaterThan(-1);
    // Half size about the middle (150, 125): the box's own origin lands at (125, 112.5).
    const placed = r.calls.find((c) => c.op === "transform");
    expect(placed?.args).toEqual([0.5, 0, 0, 0.5, 125, 112.5]);
    expect(ops.indexOf("restore", at)).toBeGreaterThan(at);
  });

  it("fades a newly selected outline and its handles, and only that one", () => {
    const r = recorder();
    draw(r.g, sceneOf(board(), { selection: [A], handles: true, selectionAlpha: new Map([[A, 0.4]]) }), VP, SIZE, FIXED_PALETTE);
    const alphas = r.calls.filter((c) => c.op === "=globalAlpha").map((c) => c.args[0]);
    expect(alphas).toEqual([0.4]);
  });

  it("draws a scene without any motion exactly as before (pictures and exports never pass any)", () => {
    const plain = recorder(), empty = recorder();
    const scene = sceneOf(board(), { selection: [A], handles: true });
    draw(plain.g, scene, VP, SIZE, FIXED_PALETTE);
    draw(empty.g, { ...scene, arriving: new Map(), selectionAlpha: new Map() }, VP, SIZE, FIXED_PALETTE);
    expect(empty.calls).toEqual(plain.calls);
    expect(plain.calls.some((c) => c.op === "=globalAlpha")).toBe(false);
  });

  it("draws a shape fading away by its last transform, smaller about its middle, over the board", () => {
    const r = recorder(), shape = rect({ x: 0, y: 0, w: 100, h: 50 }) as BoxShape;
    const m = [1, 0, 0, 1, 300, 300] as const;
    draw(r.g, sceneOf(board(), { leaving: [{ shape, m: [...m], clips: [], scale: 0.5, alpha: 0.3 }] }), VP, SIZE, FIXED_PALETTE);
    const ops = r.calls.map((c) => c.op), at = ops.indexOf("=globalAlpha");
    expect(r.calls[at]?.args).toEqual([0.3]);
    // Half size about its middle (350, 325): its own origin lands at (325, 312.5).
    expect(r.calls.filter((c) => c.op === "transform").at(-1)?.args).toEqual([0.5, 0, 0, 0.5, 325, 312.5]);
    expect(ops.indexOf("restore", at)).toBeGreaterThan(at);
  });

  it("fades the snap guides by the alpha it is given", () => {
    const r = recorder();
    draw(r.g, sceneOf(board(), { guides: [{ x1: 0, y1: 10, x2: 200, y2: 10 }], guideAlpha: 0.5 }), VP, SIZE, FIXED_PALETTE);
    expect(r.calls.filter((c) => c.op === "=globalAlpha").map((c) => c.args[0])).toEqual([0.5]);
  });

  it("draws a scene with no shapes leaving exactly as before", () => {
    const plain = recorder(), empty = recorder();
    const scene = sceneOf(board(), { selection: [A], handles: true });
    draw(plain.g, scene, VP, SIZE, FIXED_PALETTE);
    draw(empty.g, { ...scene, leaving: [] }, VP, SIZE, FIXED_PALETTE);
    expect(empty.calls).toEqual(plain.calls);
  });
});
