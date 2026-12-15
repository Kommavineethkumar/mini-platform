import { expect, it } from "vitest";
import { draw } from "../src/render";
import { Layout } from "../src/spatial";
import { FRAME_LABEL } from "../src/textLayout";
import { FIXED_PALETTE, recorder, rect, sceneOf } from "./fixtures/boards";

function paint(x: number, y: number, zoom: number, names = ["Sam"], kind: "frame" | "rect" = "frame") {
  const id = "a:1" as const;
  const layout = new Layout(new Map([[id, rect({ kind, x, y, w: 180, text: "Plan" })]]));
  const peers = names.map((name, hue) => ({ name, hue, selection: [id] }));
  const { g, calls } = recorder();
  draw(g, sceneOf(layout, { peers }), { x: 0, y: 0, zoom }, { w: 360, h: 240, dpr: 1 }, { ...FIXED_PALETTE, peers: ["red", "blue", "gray"] });
  const badges = calls.filter(c => c.op === "fillRect").slice(1).map(c => c.args.map(Number));
  const text = calls.filter(c => c.op === "fillText").map(c => c.args[0]);
  return { badges, text };
}

it.each([0.15, 0.8, 1, 1.25])("keeps a teammate above the frame title at zoom %s", zoom => {
  const y = 100 / zoom;
  const { badges, text } = paint(40, y, zoom);
  expect(text).toEqual(["Plan", "Sam"]);
  const [, top, , height] = badges[0];
  expect(top).toBeGreaterThanOrEqual(0);
  expect(top + height).toBeLessThanOrEqual(y - (FRAME_LABEL.size + FRAME_LABEL.gap) / zoom);
});

it("keeps teammates side by side and visible by a frame at the upper right edge", () => {
  const { badges, text } = paint(330, 25, 1, ["Sam", "Jo", "Mae"]);
  expect(text).toEqual(["Plan", "Sam", "Jo", "Mae"]);
  expect(badges).toHaveLength(3);
  let right = 0;
  for (const [x, y, w, h] of badges) {
    expect(x).toBeGreaterThanOrEqual(right);
    expect(y).toBeGreaterThan(25 + 100);
    expect(y + h).toBeLessThanOrEqual(240);
    right = x + w;
  }
  expect(right).toBeLessThanOrEqual(360);
});

it("keeps a long name from crowding out another teammate at the left edge", () => {
  const { badges, text } = paint(-25, 90, 1, ["A".repeat(50), "Jo"]);
  expect(text).toContain("Jo");
  const [[left, , width], [next, , other]] = badges;
  expect(left).toBe(0);
  expect(next).toBeGreaterThan(left + width);
  expect(next + other).toBeLessThanOrEqual(360);
});

it("does not pull an offscreen frame's name tag into view", () => {
  expect(paint(400, 10, 1).text).toEqual([]);
});

it("keeps the original position for other shapes and when zoom hides titles", () => {
  expect(paint(40, 80, 1, ["Sam"], "rect").badges).toEqual([[36, 56, 31, 16]]);
  expect(paint(400, 800, 0.1)).toEqual({ badges: [[360, 560, 121, 160]], text: ["Sam"] });
});
