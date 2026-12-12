// Circle it, the reading: where a stroke starts and ends comes before its shape. A loop and a strike stay in one pane, an
// arrow that ends in another pane is an arrow however flat, a scribble turns back across a seam, and the rest is not read.
import { describe, expect, it } from "vitest";
import { addPoints, cablesAcross, MAX_STROKE, panesVisited, readStroke, strokePath, toFrame, toWindow, turns, winding, type PaneBox, type Pt } from "./circleit";
import type { Cable } from "./cables";

// Two panes side by side with a 6 px seam, and a third under the first.
const NOTES: PaneBox = { item: "n1", app: "dev.mini.notes", x: 0, y: 0, w: 500, h: 400 };
const AGENT: PaneBox = { item: "a1", app: "dev.mini.agent", x: 506, y: 0, w: 500, h: 400 };
const LOW: PaneBox = { item: "l1", app: "dev.mini.browser", x: 0, y: 406, w: 500, h: 300 };
const PANES = [NOTES, AGENT, LOW];

const line = (a: Pt, b: Pt, n = 20): Pt[] => Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }));
const ellipse = (c: Pt, rx: number, ry: number, turnsAround = 1, n = 48): Pt[] => Array.from({ length: n + 1 }, (_, i) => {
  const t = (i / n) * 2 * Math.PI * turnsAround;
  return { x: c.x + rx * Math.cos(t), y: c.y + ry * Math.sin(t) };
});
const zigzag = (y: number, x0: number, x1: number, times: number): Pt[] => {
  const out: Pt[] = [];
  for (let i = 0; i <= times; i++) out.push(...line({ x: i % 2 ? x1 : x0, y: y + i * 3 }, { x: i % 2 ? x0 : x1, y: y + i * 3 + 3 }, 8));
  return out;
};

describe("readStroke", () => {
  it("reads a closed loop around a paragraph as a loop, centred on it", () => {
    const r = readStroke(ellipse({ x: 200, y: 120 }, 150, 30), PANES);
    expect(r).toEqual({ kind: "loop", pane: NOTES, at: { x: 200, y: 120 } });
  });

  it("reads a loop that does not quite close, and one that goes a little past its start", () => {
    expect(readStroke(ellipse({ x: 200, y: 120 }, 120, 30).slice(0, 46), PANES)?.kind).toBe("loop");
    expect(readStroke(ellipse({ x: 200, y: 120 }, 120, 30, 1.15, 56), PANES)?.kind).toBe("loop");
  });

  it("reads a line drawn out and back as a strike, never a loop, even through its own middle", () => {
    const outAndBack = [...line({ x: 50, y: 100 }, { x: 300, y: 130 }), ...line({ x: 300, y: 130 }, { x: 52, y: 102 })];
    expect(readStroke(outAndBack, PANES)?.kind).toBe("strike");
    const tallOutAndBack = [...line({ x: 50, y: 100 }, { x: 150, y: 200 }), ...line({ x: 150, y: 200 }, { x: 52, y: 102 })];
    expect(readStroke(tallOutAndBack, PANES)).toBeNull();
  });

  it("reads a flat stroke through a line as a strike, even a slightly slanted one", () => {
    expect(readStroke(line({ x: 40, y: 200 }, { x: 300, y: 204 }), PANES)).toEqual({ kind: "strike", pane: NOTES, at: { x: 170, y: 202 } });
    expect(readStroke(line({ x: 40, y: 200 }, { x: 300, y: 240 }), PANES)?.kind).toBe("strike");
    expect(readStroke(line({ x: 300, y: 200 }, { x: 40, y: 200 }), PANES)?.kind).toBe("strike");
  });

  it("reads a stroke that ends in another pane as an arrow, however flat, from where it starts", () => {
    const flat = line({ x: 300, y: 150 }, { x: 700, y: 152 });
    expect(readStroke(flat, PANES)).toEqual({ kind: "arrow", from: NOTES, to: AGENT, at: { x: 300, y: 150 } });
    const down = [...line({ x: 100, y: 300 }, { x: 140, y: 350 }), ...line({ x: 140, y: 350 }, { x: 120, y: 500 })];
    expect(readStroke(down, PANES)).toMatchObject({ kind: "arrow", from: NOTES, to: LOW });
    // An arrow with a hook at its head is still an arrow.
    const hooked = [...flat, ...line({ x: 700, y: 152 }, { x: 680, y: 140 }, 4)];
    expect(readStroke(hooked, PANES)?.kind).toBe("arrow");
  });

  it("reads a stroke that turns back across the seam three times as a scribble between those two panes", () => {
    expect(readStroke(zigzag(100, 460, 560, 4), PANES)).toEqual({ kind: "scribble", a: NOTES, b: AGENT });
    // Across the seam between stacked panes, the turns are counted up and down.
    const vertical: Pt[] = [];
    for (let i = 0; i <= 4; i++) vertical.push(...line({ x: 100 + i * 4, y: i % 2 ? 450 : 360 }, { x: 102 + i * 4, y: i % 2 ? 360 : 450 }, 8));
    expect(readStroke(vertical, PANES)).toEqual({ kind: "scribble", a: NOTES, b: LOW });
  });

  it("does not read a scribble inside one pane, a tap, or a stroke that starts off the panes or ends in the seam", () => {
    expect(readStroke(zigzag(100, 50, 250, 5), PANES)).toBeNull();
    expect(readStroke(line({ x: 100, y: 100 }, { x: 110, y: 104 }), PANES)).toBeNull();
    expect(readStroke(line({ x: 1200, y: 100 }, { x: 700, y: 100 }), PANES)).toBeNull();
    expect(readStroke(line({ x: 300, y: 100 }, { x: 503, y: 100 }), PANES)).toBeNull();
    expect(readStroke([{ x: 1, y: 1 }], PANES)).toBeNull();
    expect(readStroke(ellipse({ x: 200, y: 120 }, 150, 30), [])).toBeNull();
  });

  it("does not read a tall wavy stroke in one pane", () => {
    expect(readStroke(line({ x: 100, y: 50 }, { x: 160, y: 350 }), PANES)).toBeNull();
  });
});

describe("helpers", () => {
  it("counts turns along an axis, ignoring jitter", () => {
    expect(turns(line({ x: 0, y: 0 }, { x: 100, y: 0 }), "x")).toBe(0);
    expect(turns(zigzag(0, 0, 100, 4), "x")).toBe(4);
    expect(turns([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 0 }, { x: 2, y: 0 }], "x")).toBe(0);
  });

  it("measures how far a stroke goes around a point", () => {
    expect(Math.abs(winding(ellipse({ x: 0, y: 0 }, 50, 20), { x: 0, y: 0 }))).toBeCloseTo(2 * Math.PI, 3);
    expect(Math.abs(winding(line({ x: 10, y: 10 }, { x: 60, y: 10 }), { x: 0, y: 0 }))).toBeLessThan(Math.PI / 2);
  });

  it("lists the panes a stroke visits, in order", () => {
    expect(panesVisited(line({ x: 100, y: 100 }, { x: 900, y: 100 }), PANES).map((p) => p.item)).toEqual(["n1", "a1"]);
    expect(panesVisited(zigzag(100, 460, 560, 2), PANES).map((p) => p.item)).toEqual(["n1", "a1", "n1", "a1"]);
  });

  it("finds the cables across a seam either way", () => {
    const c = (id: string, a: string, b: string): Cable => ({ id, at: 0, from: { app: "x", item: a, port: "selection" }, to: { app: "y", item: b, port: "note-line" } });
    const list = [c("1", "n1", "a1"), c("2", "a1", "n1"), c("3", "n1", "l1")];
    expect(cablesAcross(list, "n1", "a1").map((k) => k.id)).toEqual(["1", "2"]);
    expect(cablesAcross(list, "a1", "l1")).toEqual([]);
  });

  it("moves points between a frame and the window, and keeps a long stroke short", () => {
    expect(toWindow({ x: 506, y: 40 }, [10, 20])).toEqual({ x: 516, y: 60 });
    expect(toFrame({ x: 506, y: 40 }, { x: 516.04, y: 60 })).toEqual({ x: 10, y: 20 });
    const many = Array.from({ length: MAX_STROKE }, (_, i) => ({ x: i, y: 0 }));
    const kept = addPoints(many, [{ x: -1, y: -1 }]);
    expect(kept.length).toBeLessThanOrEqual(MAX_STROKE);
    expect(kept[kept.length - 1]).toEqual({ x: -1, y: -1 });
    expect(strokePath([{ x: 1, y: 2 }, { x: 3.25, y: 4 }])).toBe("M1 2 L3.3 4");
  });
});
