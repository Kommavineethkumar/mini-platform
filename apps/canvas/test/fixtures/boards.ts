// Boards and stand-ins shared by the tests that pin what Canvas draws and stores. Everything here is fixed: no
// theme, no font metrics and no default of the app is read, so a pinned picture changes only when drawing does.
import type { BoxKind, BoxShape, Connector, Fill, Shape, ShapeId } from "../../src/model";
import type { Palette, Scene } from "../../src/render";
import type { Layout } from "../../src/spatial";
import type { TextMeasure } from "../../src/textLayout";

const FILL_NAMES: readonly Fill[] = ["neutral", "accent", "ok", "progress", "danger", "private", "none"];

export const FIXED_PALETTE: Palette = {
  ground: "white", ink: "black", muted: "gray", accent: "blue", sel: "lightblue", font: "sans-serif",
  fills: Object.fromEntries(FILL_NAMES.map((f) => [f, { fill: "white", stroke: "black" }])) as Palette["fills"],
  peers: [],
};

export const FIXED_MEASURE: TextMeasure = { width: (t, px) => t.length * px * 0.5, ascent: 0.8, descent: 0.2 };

export const rect = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

export const connector = (o: Partial<Connector> = {}): Connector => ({ kind: "connector", parent: { id: "root", pos: "V" }, from: { x: 0, y: 0 }, to: { x: 100, y: 100 }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral", ...o });

/** The nine box kinds in the order the app lists them, each with the fill and stroke the app gives a new one. */
const KINDS: readonly [BoxKind, Fill, Fill][] = [
  ["rect", "accent", "accent"], ["ellipse", "ok", "ok"], ["text", "none", "none"],
  ["frame", "neutral", "neutral"], ["diamond", "progress", "progress"], ["pill", "accent", "accent"],
  ["hexagon", "private", "private"], ["cylinder", "neutral", "neutral"], ["sticky", "progress", "none"],
];
const pos = (i: number) => "ABCDEFGHIJK".charAt(i);
const id = (n: number) => `f:${n}` as ShapeId;

/**
 * One box of each of the nine kinds (`f:1`..`f:9`, three to a row, each showing its own kind as text) and two
 * connectors: `f:10` straight from the rectangle to the ellipse with an arrow at the head, and `f:11` an elbow from
 * the diamond to the pill.
 */
export function allKindsDoc(): Map<ShapeId, Shape> {
  const doc = new Map<ShapeId, Shape>();
  KINDS.forEach(([kind, fill, stroke], i) => {
    doc.set(id(i + 1), rect({ kind, parent: { id: "root", pos: pos(i) }, x: 40 + (i % 3) * 200, y: 40 + Math.floor(i / 3) * 150, w: 120, h: 80, fill, stroke, text: kind }));
  });
  doc.set(id(10), connector({ parent: { id: "root", pos: pos(9) }, from: { shape: id(1), side: "auto" }, to: { shape: id(2), side: "auto" }, route: "straight", fromHead: "none", toHead: "arrow" }));
  doc.set(id(11), connector({ parent: { id: "root", pos: pos(10) }, from: { shape: id(5), side: "auto" }, to: { shape: id(6), side: "auto" }, route: "elbow", fromHead: "none", toHead: "none" }));
  return doc;
}

/**
 * `allKindsDoc` and two elements of a kind this build does not know: `p:1` has a usable box and is drawn as a
 * placeholder, `h:1` has none and is kept but never drawn.
 */
export function allKindsDocWithOpaque(): Map<ShapeId, Shape> {
  const doc = allKindsDoc();
  doc.set("p:1" as ShapeId, { kind: "sparkle", parent: { id: "root", pos: "L" }, x: 600, y: 300, w: 80, h: 40 } as unknown as Shape);
  doc.set("h:1" as ShapeId, { kind: "sparkle", parent: { id: "root", pos: "M" } } as unknown as Shape);
  return doc;
}

/** A 2D context that records what is drawn: every call, and every property set as `=name`. */
export function recorder(): { g: CanvasRenderingContext2D; calls: { op: string; args: unknown[] }[] } {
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
  return { g: g as unknown as CanvasRenderingContext2D, calls };
}

/** A scene with nothing going on (no selection, drag, peers or editing) over `layout`. */
export const sceneOf = (layout: Layout, over: Partial<Scene> = {}): Scene => ({
  layout, moved: new Map(), selection: [], peers: [], marquee: null, draft: null, editing: null, handles: false, ...over,
});
