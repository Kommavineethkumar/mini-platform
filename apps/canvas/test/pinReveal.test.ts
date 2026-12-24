// Seen on screen: Tab to the mark of a frame out of sight moved the layer of marks and not the board, so every mark stood away from its frame.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { viewWithPin } from "../src/pinReveal";

const stage = { left: 100, top: 50, right: 500, bottom: 450 }, v = { x: 10, y: 20, zoom: 2 };
const at = (left: number, top: number, w = 80, h = 20) => ({ left, top, right: left + w, bottom: top + h });

it("leaves the board where it is for a mark in sight", () => {
  expect(viewWithPin(at(120, 60), stage, v)).toBeNull();
});

it("moves the board just enough for a mark past an edge, at the same zoom", () => {
  expect(viewWithPin(at(480, 60), stage, v)).toEqual({ zoom: 2, x: 10 + (60 + 16) / 2, y: 20 });
  expect(viewWithPin(at(60, 460), stage, v)).toEqual({ zoom: 2, x: 10 - (40 + 16) / 2, y: 20 + (30 + 16) / 2 });
});

it("shows the start of a mark wider than the board", () => {
  expect(viewWithPin(at(200, 60, 600), stage, v)?.x).toBe(10 + (100 - 16) / 2);
});

it("does not let the browser scroll the marks away from the board", () => {
  const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");
  expect(css).toMatch(/\.canvas-app \.fb-pins \{[^}]*overflow: clip/);
});
