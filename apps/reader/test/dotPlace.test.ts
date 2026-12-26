// Where the round marks stand beside a passage's first line, on a page turned each way.
import { describe, expect, it } from "vitest";
import { turnBoxes } from "../src/study/model";
import { dotAt, runsDown, sameLine } from "../src/view/dotPlace";

const LINE = { x: 0.1, y: 0.2, w: 0.6, h: 0.02 }; // on the page as it is read
const at = (rot: 0 | 90 | 180 | 270, slot?: number) => {
  const page = rot % 180 ? { w: 800, h: 600 } : { w: 600, h: 800 }, line = turnBoxes([LINE], 0, rot)[0];
  if (!line) throw new Error("no line");
  const box = { left: line.x * page.w, right: (line.x + line.w) * page.w, top: line.y * page.h, bottom: (line.y + line.h) * page.h };
  return { page, line, box, dot: dotAt(line, page, rot, slot) };
};

describe("a teammate's mark", () => {
  it("stands past the end of the line, whichever way the page is turned", () => {
    const up = at(0, 0), right = at(90, 0), left = at(270, 0);
    expect(up.dot.x).toBeGreaterThan(up.box.right);
    // Turned right, the words run down the screen: the margin after them is below. Turned left, above.
    expect(right.dot.y).toBeGreaterThan(right.box.bottom);
    expect(left.dot.y).toBeLessThan(left.box.top);
    // On its own line, not on the ones beside it.
    for (const t of [right, left]) { expect(t.dot.x).toBeGreaterThan(t.box.left); expect(t.dot.x).toBeLessThan(t.box.right); }
    expect(up.dot.y).toBeGreaterThan(up.box.top);
    expect(up.dot.y).toBeLessThan(up.box.bottom);
  });
  it("stays on the page and makes room for the next one along the same line", () => {
    for (const rot of [0, 90, 180, 270] as const) {
      const one = at(rot, 0), two = at(rot, 1);
      const [a, b] = rot % 180 ? [one.dot.y, two.dot.y] : [one.dot.x, two.dot.x];
      expect(Math.abs(a - b)).toBe(18);
      for (const d of [one.dot, two.dot]) { expect(d.x).toBeGreaterThanOrEqual(0); expect(d.y).toBeGreaterThanOrEqual(0); expect(d.x).toBeLessThanOrEqual(one.page.w); expect(d.y).toBeLessThanOrEqual(one.page.h); }
    }
  });
});
it("puts the person's own mark at the start of the line, on the other side from a teammate's", () => {
  expect(at(0).dot.x).toBeLessThan(at(0).box.left);
  expect(at(90).dot.y).toBeLessThan(at(90).box.top);
  expect(at(270).dot.y).toBeGreaterThan(at(270).box.bottom);
});
it("knows two marks on one line, and text that was sideways on the page already", () => {
  const next = { ...LINE, y: 0.25 }, same = { ...LINE, x: 0.3, w: 0.2, y: 0.202 };
  for (const rot of [0, 90, 180, 270] as const) {
    const [a, b, c] = turnBoxes([LINE, next, same], 0, rot);
    if (!a || !b || !c) throw new Error("no boxes");
    expect([sameLine(a, b, rot), sameLine(a, c, rot)]).toEqual([false, true]);
  }
  expect(runsDown({ w: 0.5, h: 0.02 }, { w: 800, h: 600 }, 90)).toBe(false);
});

it("stands in the margin for a passage that starts in the middle of a line, not on the word before it", () => {
  const page = { w: 600, h: 800 }, first = { x: 0.5, y: 0.1, w: 0.4, h: 0.02 }, next = { x: 0.1, y: 0.125, w: 0.8, h: 0.02 };
  const dot = dotAt(first, page, 0, undefined, [first, next]);
  expect(dot).toEqual({ x: dotAt(next, page, 0).x, y: dotAt(first, page, 0).y });
  // A teammate's stands at the end of the line, wherever the passage goes on.
  expect(dotAt(first, page, 0, 0, [first, next])).toEqual(dotAt(first, page, 0, 0));
});
