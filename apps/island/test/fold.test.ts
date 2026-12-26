import { describe, expect, it } from "vitest";
import { Fold, layersAt, orbAt, place, waveSpan } from "../src/ui/fold";

describe("layers", () => {
  it("at the stage: night and stage words, no bar", () => {
    expect(layersAt(0, false)).toMatchObject({ night: 1, aurora: 0, barUi: 0, stageUi: 1, orbX: 0, orbY: 0 });
  });
  it("at the bar: aurora and bar words, no night", () => {
    expect(layersAt(1, false)).toMatchObject({ night: 0, aurora: 1, barUi: 1, stageUi: 0, orbX: 1, orbY: 1 });
  });
  it("the orb rises before it slides (y leads x) and the night holds until the end", () => {
    const l = layersAt(0.5, false);
    expect(l.orbY).toBeGreaterThan(l.orbX);
    expect(l.night).toBe(1);
    expect(layersAt(0.95, false).night).toBeLessThan(1);
  });
  it("Reduce Motion: nothing travels, the orb fades out and back where it is going", () => {
    const mid = layersAt(0.5, true);
    expect(mid.orbA).toBe(0);
    expect(layersAt(0.2, true).orbX).toBe(0);
    expect(layersAt(0.8, true).orbX).toBe(1);
    expect(layersAt(0, true).orbA).toBe(1);
    expect(layersAt(1, true).orbA).toBe(1);
  });
  it("clamps", () => {
    expect(layersAt(-3, false).e).toBe(0);
    expect(layersAt(7, false).e).toBe(1);
  });
});

describe("orb placement", () => {
  const p = place(1000, 700, 80);
  it("is the stage orb at 0 and the bar orb at 1", () => {
    expect(orbAt(p, layersAt(0, false))).toEqual({ x: p.stage.x, y: p.stage.y, d: p.stage.d });
    const bar = orbAt(p, layersAt(1, false));
    expect(bar.x).toBeCloseTo(p.bar.x, 6);
    expect(bar.y).toBeCloseTo(p.bar.y, 6);
    expect(bar.d).toBeCloseTo(p.bar.d, 6);
  });
  it("keeps the bar orb inside the strip and clear of the traffic lights", () => {
    expect(p.bar.x - p.bar.d / 2).toBeGreaterThanOrEqual(80);
    expect(p.bar.y + p.bar.d / 2).toBeLessThanOrEqual(48);
  });
  it("keeps the stage orb below the bar even in a small window", () => {
    const small = place(500, 320, 14);
    expect(small.stage.y - small.stage.d / 2).toBeGreaterThanOrEqual(48);
  });
});

describe("Fold", () => {
  it("runs from where it is to the target on the shell's curve, without overshoot", () => {
    const f = new Fold(1);
    f.start(0, 540, false, 1000);
    expect(f.moving).toBe(true);
    let prev = 1;
    for (let t = 1000; t <= 1540; t += 20) {
      const e = f.tick(t);
      expect(e).toBeLessThanOrEqual(prev + 1e-9);
      expect(e).toBeGreaterThanOrEqual(0);
      prev = e;
    }
    expect(f.tick(1541)).toBe(0);
    expect(f.moving).toBe(false);
  });
  it("retargets from the current position instead of jumping", () => {
    const f = new Fold(1);
    f.start(0, 540, false, 0);
    const mid = f.tick(150);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    f.start(1, 540, false, 150);
    expect(f.tick(150)).toBeCloseTo(mid, 9);
    expect(f.tick(150 + 20)).toBeGreaterThanOrEqual(mid);
  });
  it("a zero duration lands at once; settle sets it exactly", () => {
    const f = new Fold(1);
    f.start(0, 0, false, 0);
    expect(f.e).toBe(0);
    f.start(1, 300, false, 0);
    f.settle(1);
    expect(f.tick(10)).toBe(1);
    expect(f.moving).toBe(false);
  });
  it("Reduce Motion fades linearly", () => {
    const f = new Fold(0);
    f.start(1, 160, true, 0);
    expect(f.tick(80)).toBeCloseTo(0.5, 6);
  });
});

describe("the wave in the bar", () => {
  it("lies between the words and the Mic in use chip, clear of both, and is not there without room", () => {
    const { left, width } = waveSpan(320, 700);
    expect(left).toBeGreaterThan(320);
    expect(left + width).toBeLessThan(700);
    expect(width).toBeGreaterThan(300);
    expect(waveSpan(640, 700).width).toBe(0);
    expect(waveSpan(900, 700).width).toBe(0);
  });
});
