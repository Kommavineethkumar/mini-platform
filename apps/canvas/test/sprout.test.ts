// Sprout (Labs): one selected shape shows a "+" outside each side; the one under the pointer shows a ghost of the shape a
// click would add, placed by the same quick-add the click runs, and the painter draws the buttons and the ghost.
import { describe, expect, it } from "vitest";
import { quickAddOps } from "../src/connectorOps";
import { isBox, type BoxShape, type ShapeId } from "../src/model";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { SPROUT_HIT, SPROUT_MIN_ZOOM, SPROUT_OFFSET, sproutAt, sproutButtons, sproutFor, sproutFrom, sproutGhost, sproutLab } from "../src/sprout";
import { FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

const id = (s: string) => s as ShapeId;
const need = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("expected a value"); return v; };
const board = (shapes: Record<string, Partial<BoxShape>>) => new Layout(new Map(Object.entries(shapes).map(([k, s]) => [id(k), rect(s)])));

describe("sprout", () => {
  it("is on only for an explicit true", () => {
    expect(sproutLab({ labsSprout: true })).toBe(true);
    expect(sproutLab({ labsSprout: 1 })).toBe(false);
    expect(sproutLab(undefined)).toBe(false);
  });

  it("puts one button outside the middle of each side, the same distance on screen at any zoom", () => {
    const at1 = sproutButtons({ x: 0, y: 0, w: 100, h: 60 }, 1);
    expect(at1.map((b) => [b.dir, b.at.x, b.at.y])).toEqual([
      ["up", 50, -SPROUT_OFFSET], ["right", 100 + SPROUT_OFFSET, 30], ["down", 50, 60 + SPROUT_OFFSET], ["left", -SPROUT_OFFSET, 30],
    ]);
    expect(sproutButtons({ x: 0, y: 0, w: 100, h: 60 }, 2)[0].at.y).toBe(-SPROUT_OFFSET / 2);
  });

  it("finds the button under the pointer within its reach, which a finger can widen", () => {
    const buttons = sproutButtons({ x: 0, y: 0, w: 100, h: 100 }, 1);
    expect(sproutAt(buttons, { x: 100 + SPROUT_OFFSET + SPROUT_HIT - 1, y: 50 }, 1)).toBe("right");
    expect(sproutAt(buttons, { x: 100 + SPROUT_OFFSET + SPROUT_HIT + 2, y: 50 }, 1)).toBeNull();
    expect(sproutAt(buttons, { x: 100 + SPROUT_OFFSET + SPROUT_HIT + 2, y: 50 }, 1, 22)).toBe("right");
    expect(sproutAt(buttons, { x: 50, y: 50 }, 1)).toBeNull();
  });

  it("sprouts from one selected shape only, never a frame, and not zoomed far out", () => {
    const layout = board({ "a:1": {}, "a:2": { x: 300, parent: { id: "root", pos: "W" } }, "f:1": { kind: "frame", x: 600, parent: { id: "root", pos: "X" } } });
    expect(sproutFrom(layout, [id("a:1")])).toBe("a:1");
    expect(sproutFrom(layout, [id("a:1"), id("a:2")])).toBeNull();
    expect(sproutFrom(layout, [id("f:1")])).toBeNull();
    expect(sproutFrom(layout, [id("gone")])).toBeNull();
    expect(need(sproutFor(layout, [id("a:1")], 1)).buttons).toHaveLength(4);
    expect(sproutFor(layout, [id("a:1")], SPROUT_MIN_ZOOM / 2)).toBeNull();
  });

  it("shows the ghost exactly where the click's quick-add puts the new shape", () => {
    const layout = board({ "a:1": { x: 10, y: 20, w: 120, h: 80 } });
    for (const dir of ["up", "right", "down", "left"] as const) {
      const ghost = need(sproutGhost(layout, id("a:1"), dir));
      const ops = need(quickAddOps(layout, id("a:1"), dir, { shape: id("n:1"), line: id("n:2") }));
      const made = ops.find((o) => o.op === "create" && o.id === "n:1");
      const s = made && made.op === "create" ? made.shape : undefined;
      if (!isBox(s)) throw new Error("expected a new box shape");
      expect([ghost.shape.x, ghost.shape.y, ghost.shape.w, ghost.shape.h]).toEqual([s.x, s.y, s.w, s.h]);
      expect([ghost.m[4], ghost.m[5]]).toEqual([s.x, s.y]);
    }
  });

  it("draws four buttons, and a dashed ghost with its line only for the button under the pointer", () => {
    const layout = board({ "a:1": {} });
    const buttons = need(sproutFor(layout, [id("a:1")], 1)).buttons;
    const vp = { x: -200, y: -200, zoom: 1 }, size = { w: 800, h: 800, dpr: 1 };
    const quiet = recorder();
    draw(quiet.g, sceneOf(layout, { selection: [id("a:1")], sprout: { buttons, hot: null, ghost: null } }), vp, size, FIXED_PALETTE);
    expect(quiet.calls.filter((c) => c.op === "arc" && c.args[2] === 9)).toHaveLength(4);
    expect(quiet.calls.some((c) => c.op === "setLineDash" && (c.args[0] as number[]).length > 0)).toBe(false);
    const hot = recorder();
    const ghost = need(sproutGhost(layout, id("a:1"), "right"));
    draw(hot.g, sceneOf(layout, { selection: [id("a:1")], sprout: { buttons, hot: "right", ghost } }), vp, size, FIXED_PALETTE);
    expect(hot.calls.filter((c) => c.op === "arc" && c.args[2] === 9)).toHaveLength(3);
    expect(hot.calls.filter((c) => c.op === "arc" && c.args[2] === 11)).toHaveLength(1);
    expect(hot.calls.some((c) => c.op === "setLineDash" && (c.args[0] as number[]).length > 0)).toBe(true);
    expect(hot.calls.some((c) => c.op === "=globalAlpha" && c.args[0] === 0.55)).toBe(true);
  });

  it("draws nothing extra when the scene has no sprout", () => {
    const layout = board({ "a:1": {} });
    const r = recorder();
    draw(r.g, sceneOf(layout, { selection: [id("a:1")] }), { x: -200, y: -200, zoom: 1 }, { w: 800, h: 800, dpr: 1 }, FIXED_PALETTE);
    expect(r.calls.filter((c) => c.op === "arc" && (c.args[2] === 9 || c.args[2] === 11))).toHaveLength(0);
  });
});
