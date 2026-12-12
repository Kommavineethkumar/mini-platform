import { describe, expect, it } from "vitest";
import { SPRINGS, springAnimator, springAtRest, springSettleTime, stepSpring, type SpringValue } from "./spring";

/** A frame clock the test advances by hand. */
function clock() {
  let t = 0, id = 0;
  const queue = new Map<number, (t: number) => void>();
  return {
    raf: (cb: (t: number) => void) => { queue.set(++id, cb); return id; },
    caf: (n: number) => { queue.delete(n); },
    frame(ms = 1000 / 60) { t += ms; const cbs = [...queue.values()]; queue.clear(); for (const cb of cbs) cb(t); },
    run(frames: number) { for (let i = 0; i < frames; i++) this.frame(); },
    get pending() { return queue.size; },
  };
}

describe("stepSpring", () => {
  it("moves toward the target and comes to rest there", () => {
    let s: SpringValue = { x: 0, v: 0 };
    for (let i = 0; i < 240; i++) s = stepSpring(s, 100, SPRINGS.glide, 1 / 60);
    expect(s.x).toBeCloseTo(100, 2);
    expect(springAtRest(s, 100, { ...SPRINGS.glide, restDelta: 0.01, restSpeed: 0.1 })).toBe(true);
  });
  it("overshoots a little with the glide spring, never with the settle spring", () => {
    const peak = (cfg: typeof SPRINGS.glide | typeof SPRINGS.settle) => {
      let s: SpringValue = { x: 0, v: 0 }, max = 0;
      for (let i = 0; i < 600; i++) { s = stepSpring(s, 1, cfg, 1 / 120); max = Math.max(max, s.x); }
      return max;
    };
    expect(peak(SPRINGS.glide)).toBeGreaterThan(1.001);
    expect(peak(SPRINGS.glide)).toBeLessThan(1.05);
    expect(peak(SPRINGS.settle)).toBeLessThanOrEqual(1.0001);
  });
  it("a long frame is stepped in small steps, so it does not blow up", () => {
    const s = stepSpring({ x: 0, v: 0 }, 1, SPRINGS.glide, 0.5);
    expect(Number.isFinite(s.x)).toBe(true);
    expect(Math.abs(s.x)).toBeLessThan(2);
  });
  it("settles in well under a second", () => {
    expect(springSettleTime(SPRINGS.glide)).toBeLessThan(0.8);
    expect(springSettleTime(SPRINGS.glide)).toBeGreaterThan(0.1);
  });
});

describe("springAnimator", () => {
  it("draws each frame until every value is at its target, then calls onRest once", () => {
    const c = clock();
    const drawn: number[][] = [];
    let rested = 0;
    const a = springAnimator([0, 1], SPRINGS.glide, (v) => drawn.push([...v]), { raf: c.raf, caf: c.caf, reduced: () => false, tolerance: [0.5, 0.0005] });
    a.to([300, 0.5], () => { rested++; });
    expect(a.moving).toBe(true);
    c.run(120);
    expect(rested).toBe(1);
    expect(a.moving).toBe(false);
    expect(a.values).toEqual([300, 0.5]);
    expect(drawn.at(-1)).toEqual([300, 0.5]);
    expect(drawn.length).toBeGreaterThan(5);
  });
  it("keeps its speed when the target changes mid-flight", () => {
    const c = clock();
    const a = springAnimator([0], SPRINGS.glide, () => {}, { raf: c.raf, caf: c.caf, reduced: () => false });
    a.to([100]);
    c.run(6);
    const before = a.values[0]!;
    a.to([200]);
    c.frame();
    expect(a.values[0]!).toBeGreaterThan(before); // still moving forward, not restarted from rest
  });
  it("jumps to the target with reduced motion, drawing once", () => {
    const c = clock();
    const drawn: number[][] = [];
    let rested = false;
    const a = springAnimator([0], SPRINGS.glide, (v) => drawn.push([...v]), { raf: c.raf, caf: c.caf, reduced: () => true });
    a.to([42], () => { rested = true; });
    expect(drawn).toEqual([[42]]);
    expect(rested).toBe(true);
    expect(c.pending).toBe(0);
  });
  it("stop drops a pending onRest; jump puts the values somewhere still", () => {
    const c = clock();
    let rested = false;
    const a = springAnimator([0], SPRINGS.glide, () => {}, { raf: c.raf, caf: c.caf, reduced: () => false });
    a.to([10], () => { rested = true; });
    c.run(3);
    a.stop();
    c.run(60);
    expect(rested).toBe(false);
    a.jump([5]);
    expect(a.values).toEqual([5]);
    expect(a.moving).toBe(false);
  });
});
