// Clipping in what is drawn and what is exported: the canvas cut once for each run of shapes under the same frames
// (render.ts draw), and the SVG and the picture's bounds for each scope (exportSvg.ts, exportScope.ts). Boards are small
// and every number is worked out from the boxes in the comment above it.
import { describe, expect, it } from "vitest";
import { EXPORT_PAD, exportScene, pngSize } from "../src/exportScope";
import { exportSvg, type SvgOptions } from "../src/exportSvg";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";
import { draw, type Palette, type Scene } from "../src/render";
import { Layout } from "../src/spatial";
import type { TextMeasure } from "../src/textLayout";

const id = (n: number) => `s:${n}` as ShapeId;
const shape = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 50, rot: 0, fill: "neutral", stroke: "neutral", ...o });
const under = (parent: ShapeId, pos: string, o: Partial<BoxShape> = {}): Partial<BoxShape> => ({ parent: { id: parent, pos }, ...o });
const docOf = (entries: [ShapeId, Shape][]): Doc => new Map(entries);
/** Every character 8 wide at the text size of 16, 6 at 12. */
const text: TextMeasure = { width: (t, px) => t.length * px * 0.5, ascent: 0.8, descent: 0.25 };
const palette: Palette = {
  ground: "#101010", ink: "#111111", muted: "#777777", accent: "blue", sel: "lightblue", font: '"Inter", sans-serif',
  fills: {
    neutral: { fill: "#eeeeee", stroke: "#999999" }, accent: { fill: "#0000ff", stroke: "#000099" }, ok: { fill: "#00ff00", stroke: "#009900" },
    progress: { fill: "#ffff00", stroke: "#999900" }, danger: { fill: "#ff000080", stroke: "#990000" }, private: { fill: "#ff00ff", stroke: "#990099" },
    none: { fill: "transparent", stroke: "transparent" },
  },
  peers: [],
};
const opts: SvgOptions = { palette, text, pad: 0 };
type Scope = Parameters<typeof exportSvg>[1];
const svg = (doc: Doc, scope: Scope = { kind: "board" }) => exportSvg(doc, scope, opts) ?? "";
/** The element lines of a document, without the `<svg>` wrapper. */
const body = (doc: string) => doc.trim().split("\n").slice(1, -1);
const head = (doc: string) => doc.split("\n")[0] ?? "";
const frame = (o: Partial<BoxShape>): BoxShape => shape({ kind: "frame", fill: "none", clip: true, ...o });

const R0 = id(1), A = id(2), C1 = id(3), C2 = id(4), Z = id(5);
/**
 * A rect at the root (R0, canvas 0..40), the frame "Plan" (A, canvas 100..300, clipping unless told not to), two
 * rects in it, and a rect above them all (Z, canvas x 0..50, y 400..450). C1 is local 150..250 by 50..150: canvas
 * x 250..350, y 150..250, so 250..300 shows. C2 is canvas 400..420: outside the frame.
 */
const board = (clip: boolean | "absent" = true): Doc => docOf([
  [R0, shape({ w: 40, h: 40 })],
  [A, frame({ x: 100, y: 100, w: 200, h: 200, text: "Plan", stroke: "neutral", parent: { id: "root", pos: "b" }, ...(clip === "absent" ? { clip: undefined } : { clip }) })],
  [C1, shape(under(A, "a", { x: 150, y: 50, h: 100 }))],
  [C2, shape(under(A, "b", { x: 300, y: 300, w: 20, h: 20 }))],
  [Z, shape({ x: 0, y: 400, w: 50, h: 50, parent: { id: "root", pos: "c" } })],
]);
const matrix = (x: number, y: number) => `matrix(1 0 0 1 ${x} ${y})`;

describe("the SVG of a board", () => {
  it("writes what a clipping frame holds inside a group cut to the frame's box, after the frame and before what follows", () => {
    const lines = body(svg(board()));
    const g = lines.findIndex((l) => l.startsWith("<g clip-path="));
    expect(g).toBeGreaterThan(0);
    // The clip is the frame's box: 200 by 200, placed at its corner (100, 100).
    expect(lines[g - 1]).toBe(`<clipPath id="frame1"><rect width="200" height="200" transform="${matrix(100, 100)}"/></clipPath>`);
    expect(lines[g]).toBe('<g clip-path="url(#frame1)">');
    // One shape in the group, written whole at its own place: it is the browser that cuts it.
    expect(lines[g + 1]).toBe('<rect x="250" y="150" width="100" height="100" fill="#eeeeee" stroke="#999999" stroke-width="1"/>');
    expect(lines[g + 2]).toBe("</g>");
    // The frame itself and R0 come before, outside it; Z after.
    expect(lines.slice(0, g - 1).some((l) => l.includes('width="200" height="200" fill="none"'))).toBe(true);
    expect(lines[0]).toBe('<rect x="0" y="0" width="40" height="40" fill="#eeeeee" stroke="#999999" stroke-width="1"/>');
    expect(lines[lines.length - 1]).toBe('<rect x="0" y="400" width="50" height="50" fill="#eeeeee" stroke="#999999" stroke-width="1"/>');
    expect(lines.filter((l) => l === "</g>")).toHaveLength(1);
  });

  it("leaves out a shape the frame hides altogether", () => {
    const out = svg(board());
    expect(out).not.toContain('x="400"'); // C2
    expect(svg(board(false))).toContain('x="400"');
  });

  it("does not widen the picture for the parts a clipping frame hides", () => {
    // Drawn: R0 at 0, the frame's right edge at 300, Z down to 450; C1 would reach 350 and C2 420 without the clip.
    expect(head(svg(board()))).toContain('viewBox="0 0 300 450"');
    expect(head(svg(board(false)))).toContain('viewBox="0 0 420 450"');
  });

  it("a frame with no `clip` is written exactly as before: no group, no clip path", () => {
    const expected = [
      '<rect x="0" y="0" width="40" height="40" fill="#eeeeee" stroke="#999999" stroke-width="1"/>',
      '<rect x="100" y="100" width="200" height="200" fill="none" stroke="#999999" stroke-width="1"/>',
      '<text x="100" y="93" font-family="&quot;Inter&quot;, sans-serif" font-size="12" fill="#777777" xml:space="preserve">Plan</text>',
      '<rect x="250" y="150" width="100" height="100" fill="#eeeeee" stroke="#999999" stroke-width="1"/>',
      '<rect x="400" y="400" width="20" height="20" fill="#eeeeee" stroke="#999999" stroke-width="1"/>',
      '<rect x="0" y="400" width="50" height="50" fill="#eeeeee" stroke="#999999" stroke-width="1"/>',
    ];
    for (const clip of ["absent", false] as const) {
      const out = svg(board(clip));
      expect(body(out)).toEqual(expected);
      expect(out).not.toMatch(/<g|clipPath|clip-path/);
    }
  });

  it("nests the groups for a clipping frame in a clipping frame, one clip path each, turned as the frame is", () => {
    // A is 0..200. B is local (50, 50) 100 by 100 turned 45° about its centre (100, 100): its matrix is
    // [cos, sin, -sin, cos, 100, 100 - 50*sqrt(2)] = [0.707107, 0.707107, -0.707107, 0.707107, 100, 29.29]. LEAF fills B
    // and more; GONE is far outside both.
    const [a, b, leaf, gone] = [id(1), id(2), id(3), id(4)];
    const lines = body(svg(docOf([
      [a, frame({ w: 200, h: 200, text: "Outer" })],
      [b, frame({ ...under(a, "a", { x: 50, y: 50, w: 100, h: 100, rot: Math.PI / 4 }), text: "Inner" })],
      [leaf, shape(under(b, "a", { x: -20, y: -20, w: 140, h: 140 }))],
      [gone, shape(under(b, "b", { x: 10_000, y: 0, w: 10, h: 10 }))],
    ])));
    const at = (re: RegExp) => lines.findIndex((l) => re.test(l));
    const g1 = at(/^<g clip-path="url\(#frame1\)">$/), g2 = at(/^<g clip-path="url\(#frame2\)">$/);
    expect(lines[g1 - 1]).toBe(`<clipPath id="frame1"><rect width="200" height="200" transform="${matrix(0, 0)}"/></clipPath>`);
    expect(lines[g2 - 1]).toBe('<clipPath id="frame2"><rect width="100" height="100" transform="matrix(0.707107 0.707107 -0.707107 0.707107 100 29.29)"/></clipPath>');
    // Order: the outer group opens, then the inner frame (inside the outer cut only), then the inner group, then the leaf, then both close.
    const innerFrame = at(/^<g transform="matrix\(0\.707107 0\.707107 -0\.707107 0\.707107 100 29\.29\)">$/);
    expect(g1).toBeGreaterThanOrEqual(0);
    expect(innerFrame).toBeGreaterThan(g1);
    expect(innerFrame).toBeLessThan(g2 - 1);
    const leafAt = at(/width="140" height="140"/);
    expect(leafAt).toBeGreaterThan(g2);
    // The leaf is turned with its frame, so it has a group of its own besides the two cuts.
    expect(lines.slice(leafAt + 1)).toEqual(["</g>", "</g>", "</g>"]);
    expect(lines.some((l) => l.includes("10000"))).toBe(false);
  });

  it("shapes under the same frames share one group, and a shape above them is outside it", () => {
    const [a, k1, k2, k3, top] = [id(1), id(2), id(3), id(4), id(5)];
    const lines = body(svg(docOf([
      [a, frame({ w: 200, h: 200 })],
      [k1, shape(under(a, "a", { x: 10, y: 10, w: 20, h: 20 }))],
      [k2, shape(under(a, "b", { x: 50, y: 10, w: 20, h: 20 }))],
      [k3, shape(under(a, "c", { x: 90, y: 10, w: 20, h: 20 }))],
      [top, shape({ x: 10, y: 150, w: 20, h: 20, parent: { id: "root", pos: "b" } })],
    ])));
    expect(lines.filter((l) => l.startsWith("<g ")).length).toBe(1);
    const g = lines.findIndex((l) => l.startsWith("<g "));
    expect(lines.slice(g + 1, g + 4).every((l) => l.startsWith("<rect"))).toBe(true);
    expect(lines[g + 4]).toBe("</g>");
    expect(lines[g + 5]).toContain('y="150"');
  });
});

describe("the SVG of a selection and of one frame", () => {
  it("a selection of the frame and what it holds is cut as the board is", () => {
    const out = svg(board(), { kind: "selection", ids: [A] });
    expect(out).toContain(`<clipPath id="frame1"><rect width="200" height="200" transform="${matrix(100, 100)}"/></clipPath>`);
    expect(out).not.toContain('x="400"');
    expect(out).not.toContain('y="400"'); // Z and C2 are not in the selection
    // The picture is the frame and its name: x 100..300, y 84 (the name, 12 + 4 above) .. 300. C1 does not widen it.
    expect(head(out)).toContain('viewBox="100 84 200 216"');
  });

  it("the child of a clipping frame, picked without the frame, is still cut by it, and the picture is the part that shows", () => {
    const out = svg(board(), { kind: "selection", ids: [C1] });
    expect(body(out)).toEqual([
      `<clipPath id="frame1"><rect width="200" height="200" transform="${matrix(100, 100)}"/></clipPath>`,
      '<g clip-path="url(#frame1)">',
      '<rect x="250" y="150" width="100" height="100" fill="#eeeeee" stroke="#999999" stroke-width="1"/>',
      "</g>",
    ]);
    // 250..300 across, 150..250 down.
    expect(head(out)).toContain('viewBox="250 150 50 100"');
    expect(head(out)).toContain('width="50" height="100"');
  });

  it("a selection that holds only what the frame hides is nothing to draw", () => {
    expect(exportSvg(board(), { kind: "selection", ids: [C2] }, opts)).toBeNull();
    expect(exportSvg(board(), { kind: "selection", ids: [C1, C2] }, opts)).not.toBeNull();
  });

  it("a deep shape picked alone is cut by every frame above it", () => {
    // A is 0..300; B is canvas 50..250; LEAF is canvas 20..120 so 50..120 shows.
    const [a, b, leaf] = [id(1), id(2), id(3)];
    const doc = docOf([
      [a, frame({ w: 300, h: 300 })],
      [b, frame(under(a, "a", { x: 50, y: 50, w: 200, h: 200 }))],
      [leaf, shape(under(b, "a", { x: -30, y: -30, w: 100, h: 100 }))],
    ]);
    const out = svg(doc, { kind: "selection", ids: [leaf] });
    const lines = body(out);
    expect(lines.filter((l) => l.startsWith("<clipPath"))).toEqual([
      `<clipPath id="frame1"><rect width="300" height="300" transform="${matrix(0, 0)}"/></clipPath>`,
      `<clipPath id="frame2"><rect width="200" height="200" transform="${matrix(50, 50)}"/></clipPath>`,
    ]);
    expect(lines.slice(-3)).toEqual(['<rect x="20" y="20" width="100" height="100" fill="#eeeeee" stroke="#999999" stroke-width="1"/>', "</g>", "</g>"]);
    expect(head(out)).toContain('viewBox="50 50 70 70"');
  });

  it("one frame's picture is the frame and its name, cut inside, and unchanged by what the clip hides", () => {
    const out = svg(board(), { kind: "frame", id: A });
    expect(head(out)).toContain('viewBox="100 84 200 216"');
    expect(out).toContain('<g clip-path="url(#frame1)">');
    expect(out).not.toContain('x="400"');
    // Without clipping the picture is the same crop (the single-frame picture is cut at its edge), with C2 in it.
    expect(head(svg(board(false), { kind: "frame", id: A }))).toContain('viewBox="100 84 200 216"');
  });
});

describe("the picture's bounds", () => {
  it("the whole board is drawn bounds: the clipped parts do not count", () => {
    expect(exportScene(board(), { kind: "board" }, text, 0)?.bounds).toEqual({ x: 0, y: 0, w: 300, h: 450 });
    expect(exportScene(board(false), { kind: "board" }, text, 0)?.bounds).toEqual({ x: 0, y: 0, w: 420, h: 450 });
  });

  it("the PNG is as large as what shows: two pixels a unit of the cut board, not of the whole one", () => {
    const need = (s: ReturnType<typeof exportScene>) => { if (!s) throw new Error("nothing to export"); return s.bounds; };
    expect(pngSize(need(exportScene(board(), { kind: "board" }, text, 0)))).toEqual({ w: 600, h: 900, scale: 2 });
    expect(pngSize(need(exportScene(board(false), { kind: "board" }, text, 0)))).toEqual({ w: 840, h: 900, scale: 2 });
  });

  it("a selection of the child alone has the part that shows, and the padding round it", () => {
    // 250..300 by 150..250, 16 round: x 234, y 134, to 316 and 266.
    expect(exportScene(board(), { kind: "selection", ids: [C1] }, text, EXPORT_PAD)?.bounds).toEqual({ x: 234, y: 134, w: 82, h: 132 });
    expect(exportScene(board(), { kind: "selection", ids: [C2] }, text)).toBeNull();
  });

  it("a frame turned a quarter cuts to its turned box, and the bounds are of that", () => {
    // The frame is 200 by 100 about its centre (100, 50), turned 90°: it covers x 50..150, y -50..150. K is 100 square
    // at local (150, 0): in the frame's own space x 150..250 reaches past its width 200, so only 150..200 shows; after
    // the turn (dx, dy) from the centre goes to (-dy, dx), so that strip is x 50..150 across, y 100..150 down.
    const [f, k] = [id(1), id(2)];
    const doc = docOf([[f, frame({ w: 200, h: 100, rot: Math.PI / 2, text: "" })], [k, shape(under(f, "a", { x: 150, y: 0, w: 100, h: 100 }))]]);
    const b = exportScene(doc, { kind: "selection", ids: [k] }, text, 0)?.bounds;
    expect(b).toEqual({ x: 50, y: 100, w: 100, h: 50 });
  });
});

describe("drawing on the canvas", () => {
  /** A canvas context that writes down what it is asked: each call, and each fill colour set. Depth is the nesting of save and restore. */
  function recorder() {
    const events: { name: string; depth: number; value?: unknown }[] = [];
    let depth = 0;
    const g = new Proxy({}, {
      get: (_t, k) => {
        if (k === "canvas") return { width: 400, height: 400 };
        if (k === "measureText") return (t: string) => ({ width: 7 * String(t).length });
        return (..._a: unknown[]) => {
          const name = String(k);
          if (name === "restore") depth--;
          events.push({ name, depth });
          if (name === "save") depth++;
        };
      },
      set: (_t, k, v) => { if (k === "fillStyle") events.push({ name: "fillStyle", depth, value: v }); return true; },
    }) as unknown as CanvasRenderingContext2D;
    return { g, events, depth: () => depth };
  }
  const scene = (layout: Layout, moved: Scene["moved"] = new Map()): Scene => ({ layout, moved, selection: [], peers: [], marquee: null, draft: null, editing: null, handles: false });
  const paint = (layout: Layout, moved?: Scene["moved"]) => {
    const r = recorder();
    draw(r.g, scene(layout, moved), { x: 0, y: 0, zoom: 1 }, { w: 400, h: 400, dpr: 1 }, palette);
    return r;
  };
  const fills = (events: { name: string; depth: number; value?: unknown }[]) => events.filter((e) => e.name === "fillStyle").map((e) => [e.value, e.depth]);

  // A clips 0..200 and holds three rects of different colours; Z, above them, is on the root. HIDDEN is in A, outside it.
  const A = id(1), K1 = id(2), K2 = id(3), K3 = id(4), HIDDEN = id(5), TOP = id(6);
  const doc = (): Doc => docOf([
    [A, frame({ w: 200, h: 200, text: "" })],
    [K1, shape(under(A, "a", { x: 10, y: 10, w: 50, h: 50, fill: "accent" }))],
    [K2, shape(under(A, "b", { x: 70, y: 10, w: 50, h: 50, fill: "ok" }))],
    [K3, shape(under(A, "c", { x: 130, y: 10, w: 50, h: 50, fill: "progress" }))],
    [HIDDEN, shape(under(A, "d", { x: 300, y: 300, w: 20, h: 20, fill: "private" }))],
    [TOP, shape({ x: 220, y: 10, w: 50, h: 50, fill: "danger", parent: { id: "root", pos: "b" } })],
  ]);

  it("cuts the canvas once for a run of siblings, and restores it before what comes after", () => {
    const r = paint(new Layout(doc()));
    expect(r.events.filter((e) => e.name === "clip")).toHaveLength(1);
    // Saves: the frame, the cut, three rects, the shape above. A cut a shape would add three more.
    expect(r.events.filter((e) => e.name === "save")).toHaveLength(6);
    expect(r.depth()).toBe(0);
    // The ground first; the frame's name is outside the cut (depth 1: its own save), the three rects inside it (the cut and their own), the shape above outside again.
    expect(fills(r.events)).toEqual([["#101010", 0], ["#777777", 1], ["#0000ff", 2], ["#00ff00", 2], ["#ffff00", 2], ["#ff000080", 1]]);
  });

  it("draws nothing for a shape the frame hides altogether", () => {
    const r = paint(new Layout(doc()));
    expect(fills(r.events).map(([v]) => v)).not.toContain("#ff00ff");
  });

  it("two clipping frames, one in the other, make two cuts under one save", () => {
    const [a, b, k] = [id(1), id(2), id(3)];
    const r = paint(new Layout(docOf([
      [a, frame({ w: 300, h: 300, text: "" })],
      [b, frame(under(a, "a", { x: 50, y: 50, w: 200, h: 200, text: "" }))],
      [k, shape(under(b, "a", { x: 10, y: 10, w: 50, h: 50, fill: "ok" }))],
    ])));
    expect(r.events.filter((e) => e.name === "clip")).toHaveLength(3); // A's cut for B's frame, then A and B for the rect
    expect(r.depth()).toBe(0);
    expect(fills(r.events).at(-1)).toEqual(["#00ff00", 2]); // the rect inside one cut (both clips under one save) and its own save
  });

  it("a frame with no clipping makes no cut at all", () => {
    const d = new Map(doc()).set(A, frame({ w: 200, h: 200, text: "", clip: undefined }));
    const r = paint(new Layout(d));
    expect(r.events.filter((e) => e.name === "clip")).toHaveLength(0);
    expect(r.events.filter((e) => e.name === "save")).toHaveLength(6); // the frame and the five shapes, each its own save and nothing around them
  });

  it("a shape in a hand is drawn outside the cut and the ones beside it inside", () => {
    const l = new Layout(doc());
    const k1 = doc().get(K1) as BoxShape;
    const r = paint(l, l.preview(new Map([[K1, { ...k1, x: 300 }]])));
    expect(r.depth()).toBe(0);
    expect(fills(r.events).slice(2)).toEqual([["#0000ff", 1], ["#00ff00", 2], ["#ffff00", 2], ["#ff000080", 1]]);
  });
});
