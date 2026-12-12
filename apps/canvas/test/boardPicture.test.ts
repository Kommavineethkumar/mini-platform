// @vitest-environment happy-dom
// Comments to the Agent (Labs): the picture of the board that goes with a comment. Which part of the board it shows, and
// that it is drawn with each shape outlined and, with several, numbered as the message numbers them.
import { describe, expect, it, vi } from "vitest";
import { boardPicture, pictureView, PICTURE_MAX } from "../src/boardPicture";
import type { Palette } from "../src/render";
import type { BoxShape as Shape, Connector, ShapeId } from "../src/model";
import { Layout } from "../src/spatial";

const A = "s:1" as ShapeId, B = "s:2" as ShapeId;
const shape = (o: Partial<Shape>): Shape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 50, rot: 0, fill: "neutral", stroke: "neutral", ...o });
const layout = () => new Layout(new Map([[A, shape({ x: 100, y: 100 })], [B, shape({ x: 400, y: 100, parent: { id: "root", pos: "b" } })]]));
const pal: Palette = {
  ground: "white", ink: "black", muted: "gray", accent: "blue", sel: "lightblue", font: "sans-serif",
  fills: Object.fromEntries(["neutral", "accent", "ok", "progress", "danger", "private", "none"].map((f) => [f, { fill: "white", stroke: "black" }])) as Palette["fills"],
  peers: [],
};

describe("which part of the board the picture shows", () => {
  it("frames the shapes with room around them, at a zoom that fits, never above 2×", () => {
    const one = pictureView([{ x: 100, y: 100, w: 100, h: 50 }]);
    expect(one).toEqual({ vp: { x: 20, y: 20, zoom: 2 }, w: 520, h: 420 });
    const wide = pictureView([{ x: 0, y: 0, w: 6000, h: 100 }]);
    expect(wide?.w).toBeLessThanOrEqual(PICTURE_MAX.w);
    expect(wide?.vp.zoom).toBeLessThan(1);
    const two = pictureView([{ x: 100, y: 100, w: 100, h: 50 }, { x: 400, y: 100, w: 100, h: 50 }]);
    expect(two?.vp.x).toBeLessThan(100);
    expect((two?.vp.x ?? 0) + (two?.w ?? 0) / (two?.vp.zoom ?? 1)).toBeGreaterThan(500);
    expect(pictureView([])).toBeNull();
    expect(pictureView([{ x: Number.NaN, y: 0, w: 1, h: 1 }])).toBeNull();
  });
});

/** A 2D context that records what is drawn. */
function recorder() {
  const calls: { op: string; args: unknown[] }[] = [];
  const g = new Proxy({ canvas: { width: 0, height: 0 } } as Record<string, unknown>, {
    get(t, k: string) {
      if (k in t) return t[k];
      if (k === "measureText") return (s: string) => ({ width: s.length * 7 });
      if (k === "getImageData") return () => ({ data: [255, 255, 255, 255] });
      return (...args: unknown[]) => { calls.push({ op: k, args }); };
    },
    set(t, k: string, v) { t[k] = v; calls.push({ op: `=${k}`, args: [v] }); return true; },
  });
  return { g, calls };
}

describe("drawing the picture", () => {
  it("outlines a single shape without a number and hands back base64 PNG", () => {
    const { g, calls } = recorder();
    const spy = vi.spyOn(document, "createElement").mockImplementation(() => ({ width: 0, height: 0, getContext: () => g, toDataURL: () => "data:image/png;base64,iVBORw0KGgo=" }) as unknown as HTMLElement);
    try {
      expect(boardPicture(layout(), pal, [{ n: 1, shape: A }])).toEqual({ mediaType: "image/png", data: "iVBORw0KGgo=" });
      expect(calls.filter((c) => c.op === "strokeRect")).toHaveLength(1);
      expect(calls.filter((c) => c.op === "fillText").map((c) => c.args[0])).toEqual([]);
    } finally { spy.mockRestore(); }
  });

  it("numbers several shapes as the message does, side by side when two comments share a shape", () => {
    const { g, calls } = recorder();
    const spy = vi.spyOn(document, "createElement").mockImplementation(() => ({ width: 0, height: 0, getContext: () => g, toDataURL: () => "data:image/png;base64,AAAA" }) as unknown as HTMLElement);
    try {
      expect(boardPicture(layout(), pal, [{ n: 1, shape: A }, { n: 2, shape: B }, { n: 3, shape: B }])).not.toBeNull();
      const numbers = calls.filter((c) => c.op === "fillText" && /^\d$/.test(String(c.args[0])));
      expect(numbers.map((c) => c.args[0])).toEqual(["1", "2", "3"]);
      const [, two, three] = numbers.map((c) => c.args[1] as number);
      expect((three ?? 0) - (two ?? 0)).toBe(26);
    } finally { spy.mockRestore(); }
  });

  it("keeps the original message number when a teammate removed the other marked shape", () => {
    const { g, calls } = recorder();
    const spy = vi.spyOn(document, "createElement").mockImplementation(() => ({ getContext: () => g, toDataURL: () => "data:image/png;base64,AAAA" }) as unknown as HTMLElement);
    try {
      // The annotation still has two items in message order, but the live board only has the second shape.
      const latest = new Layout(new Map([[B, shape({ x: 400, y: 100 })]]));
      expect(boardPicture(latest, pal, [{ n: 1, shape: A }, { n: 2, shape: B }])).not.toBeNull();
      expect(calls.filter(c => c.op === "strokeRect")).toHaveLength(1);
      expect(calls.filter(c => c.op === "fillText").map(c => c.args[0])).toEqual(["2"]);
    } finally { spy.mockRestore(); }
  });

  it("draws a dashed connector dashed and a thick one twice as wide, and a plain one neither", () => {
    const C = "s:3" as ShapeId;
    const drawnWith = (line?: Connector["line"]) => {
      const c: Connector = { kind: "connector", parent: { id: "root", pos: "c" }, from: { shape: A, side: "right" }, to: { shape: B, side: "left" }, route: "straight", fromHead: "none", toHead: "none", stroke: "neutral", ...(line ? { line } : {}) };
      const { g, calls } = recorder();
      const spy = vi.spyOn(document, "createElement").mockImplementation(() => ({ width: 0, height: 0, getContext: () => g, toDataURL: () => "data:image/png;base64,AAAA" }) as unknown as HTMLElement);
      try {
        const doc = new Map<ShapeId, Shape | Connector>([[A, shape({ x: 100, y: 100 })], [B, shape({ x: 400, y: 100, parent: { id: "root", pos: "b" } })], [C, c]]);
        expect(boardPicture(new Layout(doc), pal, [{ n: 1, shape: A }])).not.toBeNull();
      } finally { spy.mockRestore(); }
      const dashes = calls.filter((x) => x.op === "setLineDash").map((x) => x.args[0] as number[]).filter((d) => d.length);
      return { dashes, widths: calls.filter((x) => x.op === "=lineWidth").map((x) => x.args[0] as number) };
    };
    const plain = drawnWith(), dashed = drawnWith("dashed"), thick = drawnWith("thick");
    expect(dashed.dashes.length).toBe(plain.dashes.length + 1);
    expect(thick.dashes).toEqual(plain.dashes);
    expect(dashed.widths).toEqual(plain.widths);
    const changed = thick.widths.map((w, i) => [plain.widths[i], w]).filter(([was, now]) => was !== now);
    expect(thick.widths).toHaveLength(plain.widths.length);
    expect(changed).toHaveLength(1);
    expect(changed[0]?.[1]).toBe((changed[0]?.[0] ?? 0) * 2);
  });

  it("gives nothing for shapes that are gone, an engine without a 2D canvas, or an export that fails", () => {
    expect(boardPicture(layout(), pal, [{ n: 1, shape: "s:9" as ShapeId }])).toBeNull();
    const none = vi.spyOn(document, "createElement").mockImplementation(() => ({ getContext: () => null }) as unknown as HTMLElement);
    try { expect(boardPicture(layout(), pal, [{ n: 1, shape: A }])).toBeNull(); } finally { none.mockRestore(); }
    const { g } = recorder();
    const bad = vi.spyOn(document, "createElement").mockImplementation(() => ({ getContext: () => g, toDataURL: () => { throw new Error("tainted"); } }) as unknown as HTMLElement);
    try { expect(boardPicture(layout(), pal, [{ n: 1, shape: A }])).toBeNull(); } finally { bad.mockRestore(); }
  });
});
