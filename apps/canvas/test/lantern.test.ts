// The lit grid (Labs): how a light falls off, how it follows and fades, and that the painter lights only the grid's
// dots near a light, in its colour, and nothing when the grid itself is not drawn.
import { describe, expect, it } from "vitest";
import { LANTERN_CHASE_MS, LANTERN_FADE_MS, chase, fadeToward, glow, lanternLab } from "../src/lantern";
import { LIT_GROW, draw, type Scene } from "../src/render";
import { Layout } from "../src/spatial";
import { FIXED_PALETTE, recorder, sceneOf } from "./fixtures/boards";

const empty = () => new Layout(new Map());
const paint = (over: Partial<Scene>, zoom = 1) => {
  const r = recorder();
  draw(r.g, sceneOf(empty(), { grid: true, ...over }), { x: 0, y: 0, zoom }, { w: 600, h: 400, dpr: 1 }, FIXED_PALETTE);
  return r.calls;
};
/** The radii of the dots drawn, in the order drawn. */
const radii = (calls: { op: string; args: unknown[] }[]) => calls.filter((c) => c.op === "arc").map((c) => c.args[2] as number);

describe("the lit grid", () => {
  it("is on only for an explicit true", () => {
    expect(lanternLab({ labsLantern: true })).toBe(true);
    expect(lanternLab({ labsLantern: "true" })).toBe(false);
    expect(lanternLab(null)).toBe(false);
  });

  it("falls off softly from the centre to nothing at its reach", () => {
    expect(glow(0, 100)).toBe(1);
    expect(glow(100, 100)).toBe(0);
    expect(glow(150, 100)).toBe(0);
    expect(glow(50, 100)).toBeGreaterThan(glow(70, 100));
    expect(glow(10, 0)).toBe(0);
  });

  it("follows with a short lag and fades at an even pace", () => {
    expect(chase(0, 100, LANTERN_CHASE_MS)).toBeCloseTo(100 * (1 - Math.exp(-1)));
    expect(chase(0, 100, Infinity)).toBe(100);
    expect(chase(Number.NaN, 100, 16)).toBe(100);
    expect(fadeToward(0, true, LANTERN_FADE_MS / 2)).toBeCloseTo(0.5);
    expect(fadeToward(1, false, LANTERN_FADE_MS * 2)).toBe(0);
    expect(fadeToward(0.4, true, 0)).toBe(1);
  });

  it("lights the dots near a light, larger nearer its centre, in its colour", () => {
    const plain = paint({});
    const lit = paint({ lanterns: [{ x: 300, y: 200, r: 110, colour: "orange", strength: 1 }] });
    expect(plain.some((c) => c.op === "=fillStyle" && c.args[0] === "orange")).toBe(false);
    expect(lit.some((c) => c.op === "=fillStyle" && c.args[0] === "orange")).toBe(true);
    // Every dot of the plain grid has radius 1; the lit ones grow, up to 1 + LIT_GROW at the centre.
    expect(Math.max(...radii(plain))).toBe(1);
    const grown = radii(lit).filter((r) => r > 1);
    expect(grown.length).toBeGreaterThan(10);
    expect(Math.max(...grown)).toBeCloseTo(1 + LIT_GROW);
    // Only dots within reach of the light.
    const far = lit.filter((c) => c.op === "arc" && (c.args[2] as number) > 1 && Math.hypot((c.args[0] as number) - 300, (c.args[1] as number) - 200) >= 110);
    expect(far).toEqual([]);
  });

  it("draws nothing for a light that is off, off the screen, or where the grid is not drawn", () => {
    const count = (o: Partial<Scene>, zoom?: number) => radii(paint(o, zoom)).filter((r) => r > 1).length;
    expect(count({ lanterns: [{ x: 300, y: 200, r: 110, colour: "orange", strength: 0 }] })).toBe(0);
    expect(count({ lanterns: [{ x: -500, y: 200, r: 110, colour: "orange", strength: 1 }] })).toBe(0);
    // Zoomed far out the grid is gone, and so is the light on it.
    expect(count({ lanterns: [{ x: 300, y: 200, r: 110, colour: "orange", strength: 1 }] }, 0.05)).toBe(0);
  });
});
