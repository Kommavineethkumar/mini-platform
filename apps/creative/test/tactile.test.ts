// Cards you can pick up (Labs, tactile.ts): the switch, and the springs and angles a carried card moves by.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FLY, HANG_MAX, hangTilt, PRESS, REST_MAX, restTilt, SHADE, springCurve, stepSpring, still, SWING, SWING_MAX, swingTilt, tactileLab } from "../src/tactile";

const manifest = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) as { settings?: { key: string; type: string; title: string; default: unknown }[] };

describe("Cards you can pick up switch", () => {
  it("is a boolean app setting, off by default, named in plain words", () => {
    const s = manifest.settings?.find((x) => x.key === "labsTactile");
    expect(s).toMatchObject({ type: "boolean", default: false, title: "Labs: Cards you can pick up" });
  });
  it("turns on only for an explicit true", () => {
    expect(tactileLab(undefined)).toBe(false);
    expect(tactileLab({ labsTactile: "yes" })).toBe(false);
    expect(tactileLab({ labsTactile: 1 })).toBe(false);
    expect(tactileLab({ labsTactile: true })).toBe(true);
  });
});

describe("a card's lean at rest", () => {
  const ids = Array.from({ length: 200 }, (_, i) => `card-${i}-${(i * 7919).toString(36)}`);
  it("is small, never straight, and the same every time for the same card", () => {
    for (const id of ids) {
      const t = restTilt(id);
      expect(Math.abs(t)).toBeGreaterThanOrEqual(0.25);
      expect(Math.abs(t)).toBeLessThanOrEqual(REST_MAX);
      expect(restTilt(id)).toBe(t);
    }
  });
  it("leans both ways across a board", () => {
    const left = ids.filter((id) => restTilt(id) < 0).length;
    expect(left).toBeGreaterThan(40);
    expect(left).toBeLessThan(160);
  });
});

describe("how a held card tips and swings", () => {
  it("tips away from where it is held, less when held low, and not at all when held in the middle", () => {
    expect(hangTilt(0, 0)).toBe(HANG_MAX);
    expect(hangTilt(1, 0)).toBe(-HANG_MAX);
    expect(Math.abs(hangTilt(0.5, 0.2))).toBe(0);
    expect(Math.abs(hangTilt(0, 1))).toBeLessThan(Math.abs(hangTilt(0, 0)));
    expect(hangTilt(-3, 0)).toBe(hangTilt(0, 0));
  });
  it("trails behind the way it is carried, within a limit", () => {
    expect(swingTilt(0)).toBe(0);
    expect(swingTilt(300)).toBeGreaterThan(0);
    expect(swingTilt(-300)).toBeLessThan(0);
    expect(swingTilt(1e6)).toBe(SWING_MAX);
    expect(swingTilt(-1e6)).toBe(-SWING_MAX);
  });
});

describe("springs", () => {
  const run = (s: { k: number; c: number }, seconds: number, dt = 1 / 60) => {
    let x = 0, v = 0, peak = 0;
    for (let t = 0; t < seconds; t += dt) { [x, v] = stepSpring(x, v, 1, dt, s); peak = Math.max(peak, x); }
    return { x, v, peak };
  };
  it("each comes to rest at its target within a second", () => {
    for (const s of [FLY, SWING, PRESS, SHADE]) {
      const { x, v } = run(s, 1.2);
      expect(still(x, v, 1)).toBe(true);
    }
  });
  it("the swing and the press overshoot, so the card bounces; the shadow does not", () => {
    expect(run(SWING, 1).peak).toBeGreaterThan(1.05);
    expect(run(PRESS, 1).peak).toBeGreaterThan(1.02);
    expect(run(SHADE, 1).peak).toBeLessThan(1.02);
  });
  it("stays steady through a long frame and moves the same at any frame rate", () => {
    const [x, v] = stepSpring(0, 0, 1, 5, FLY);
    expect(Number.isFinite(x) && Number.isFinite(v)).toBe(true);
    expect(Math.abs(x)).toBeLessThan(2);
    expect(Math.abs(run(FLY, 0.5, 1 / 30).x - run(FLY, 0.5, 1 / 144).x)).toBeLessThan(0.02);
  });
  it("a curve for CSS starts at 0 and ends at exactly 1", () => {
    const c = springCurve({ k: 380, c: 19 }, 0.6, 12);
    expect(c).toHaveLength(13);
    expect(c[0]).toBe(0);
    expect(c[12]).toBe(1);
    expect(Math.max(...c)).toBeGreaterThan(1);
  });
});
