// A teammate whose Canvas is from before timelines, pictures and cards of other apps' things edits a board that has them. Such a build
// keeps the fields it does not know (each edit is a patch of the ones it does), so what is tried here is what its own patches do to what
// those fields mean: a timeline made wider without its things, and "Change shape" on a picture or a card.
import { describe, expect, it } from "vitest";
import { exportSvg, type SvgOptions } from "../src/exportSvg";
import { applyOp, buildTree, transact, type BoxShape, type Doc, type DocOp, type ShapeId } from "../src/model";
import { pictureOf } from "../src/pictures";
import { reshapable } from "../src/reshape";
import { Layout } from "../src/spatial";
import { thingOf } from "../src/things";
import { daysOf, daysOps, makeOps, stretchOps, timelineFor, timelineOf, type Timeline } from "../src/timeline";
import { stretchPreview } from "../src/timelineAim";
import { timelineMarks } from "../src/timelineDraw";

const F = "f:1" as ShapeId, A = "a:1" as ShapeId, B = "b:1" as ShapeId, L = "l:1" as ShapeId;
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "sticky", parent: { id: F, pos: "V" }, x: 0, y: 200, w: 60, h: 100, rot: 0, fill: "accent", stroke: "none", ...o });
const run = (doc: Doc, ops: readonly DocOp[]): Doc => ops.reduce(applyOp, doc);
/** The whole of what the older build writes when a frame's side is pulled: nothing about what the frame holds. */
const olderResize = (doc: Doc, w: number): Doc => transact(doc, [{ op: "update", id: F, patch: { w } }]).doc;
const wide = (doc: Doc, w: number): Doc => run(doc, stretchOps(doc, buildTree(doc), [{ op: "update", id: F, patch: { w } }]));
const at = (doc: Doc, id: ShapeId) => doc.get(id) as BoxShape;

describe("a timeline made wider or narrower by an older build", () => {
  const plain: Doc = new Map([
    [F, box({ kind: "frame", parent: { id: "root", pos: "V" }, y: 0, w: 1400, h: 600, fill: "neutral", stroke: "neutral", text: "Launch" })],
    [A, box({ x: 310 })], [B, box({ x: 1010, w: 280, parent: { id: F, pos: "k" } })], [L, box({ kind: "text", x: 700, parent: { id: F, pos: "s" }, text: "Later", fill: "none" })],
  ]);
  const made = run(plain, makeOps(plain, buildTree(plain), F, timelineFor("days", "2027-01-04", 1), 1400));
  const days = (doc: Doc) => [A, B].map((id) => daysOf(doc, buildTree(doc), id));
  const were = [{ day: "2027-01-07", until: "2027-01-07" }, { day: "2027-01-14", until: "2027-01-16" }];

  it("keeps everything on its days", () => {
    expect(days(made)).toEqual(were);
    for (const w of [1700, 2800, 1100]) expect(days(olderResize(made, w)), `${w}`).toEqual(were);
  });
  it("is laid out over the whole frame again when this build next changes its width", () => {
    for (const w of [2800, 1100]) {
      const fixed = wide(olderResize(made, w), 2100);
      expect(days(fixed)).toEqual(were);
      expect([at(fixed, F).w, timelineOf(at(fixed, F))?.w]).toEqual([2100, 2100]);
      expect(at(fixed, A).x).toBeGreaterThanOrEqual(450);
      expect(at(fixed, L).x).toBe(Math.round(at(made, L).x * 1.5));
    }
  });
  it("shows the same while it is pulled as when it is let go", () => {
    const doc = olderResize(made, 1700), seen = new Map([[F, { ...at(doc, F), w: 2100 }]]) as Map<ShapeId, BoxShape>, after = wide(doc, 2100);
    stretchPreview(new Layout(doc), seen);
    for (const id of [F, A, B, L]) expect(seen.get(id), id).toEqual(at(after, id));
  });
  it("keeps the days when they are then changed to weeks", () => {
    const doc = olderResize(made, 2800), next = daysOps(doc, buildTree(doc), F, timelineFor("weeks", "2027-01-04", 1)), after = run(doc, next.ops);
    expect(next.left).toBe(0);
    expect(days(after)).toEqual([{ day: "2027-01-04", until: "2027-01-10" }, { day: "2027-01-11", until: "2027-01-17" }]);
  });
  it("draws each day over what stands on it, and nothing past the frame's side", () => {
    const t = timelineOf(at(made, F)) as Timeline, marks = (w: number, today = "2027-01-15") => timelineMarks({ w, h: 600 }, t, 1, today, (s, size) => s.length * size * 0.5);
    expect(marks(2800).lines.map((l) => l.x)).toEqual(marks(1400).lines.map((l) => l.x));
    expect(marks(2800).today).toBe(1100);
    const low = marks(1050);
    expect(low.today).toBeNull();
    for (const x of [...low.lines.map((l) => l.x), ...low.washes.map((r) => r.x + r.w), ...low.words.map((r) => r.x + r.text.length * r.size * 0.5)]) expect(x).toBeLessThanOrEqual(1050);
    // Saturday 9 and Sunday 10; half of Thursday 14 is the last there is room for.
    expect(low.washes).toEqual([{ x: 500, y: 64, w: 200, h: 536 }]);
  });
  it("goes by the frame's width for one written before the width was kept, and keeps it from then on", () => {
    const { w: _, ...bare } = timelineOf(at(made, F)) as Timeline, old = new Map(made).set(F, { ...at(made, F), timeline: bare });
    expect(days(old)).toEqual(were);
    const after = wide(old, 2100);
    expect(days(after)).toEqual(were);
    expect(days(olderResize(after, 1400))).toEqual(were);
  });
  it("reads no width that is not one", () => {
    const t = timelineOf(at(made, F));
    for (const w of [0, -5, Number.NaN, "1400", null]) expect(timelineOf({ ...at(made, F), timeline: { ...t, w } }), String(w)).toBeUndefined();
  });
});

describe("a picture or a card given another shape by an older build", () => {
  const picture = { src: "data:image/jpeg;base64,/9j/AAAA", w: 40, h: 30, tone: "#336699" }, thing = { kind: "task", id: "T-1", title: "Book the hall" };
  const board: Doc = new Map([
    [A, box({ kind: "rect", parent: { id: "root", pos: "V" }, fill: "neutral", text: "The hall", w: 200, h: 200, picture })],
    [B, box({ kind: "rect", parent: { id: "root", pos: "k" }, fill: "neutral", stroke: "neutral", text: "Book the hall", thing })],
  ]);
  it("still is what it was, and is offered no other shape", () => {
    for (const kind of ["ellipse", "diamond", "pill", "hexagon", "cylinder", "sticky"] as const) {
      const after = transact(board, [A, B].map((id): DocOp => ({ op: "update", id, patch: { kind, ...(kind === "sticky" ? { stroke: "none" } : {}) } }))).doc;
      expect(pictureOf(after.get(A)), kind).toEqual(picture);
      expect(thingOf(after.get(B), false), kind).toEqual(thing);
      expect([A, B].some((id) => reshapable(after.get(id)))).toBe(false);
    }
  });
  it("is exported as it was", () => {
    const fill = { fill: "#eeeeee", stroke: "#cccccc" }, fills = Object.fromEntries(["neutral", "accent", "ok", "progress", "danger", "private", "none"].map((k) => [k, fill]));
    const opts = { pad: 0, text: { width: (t: string, px: number) => t.length * px * 0.5, ascent: 0.8, descent: 0.2 }, palette: { ink: "#000000", muted: "#666666", ground: "#ffffff", accent: "#0000ff", font: "Inter", fills } } as unknown as SvgOptions;
    const said = (doc: Doc) => exportSvg(doc, { kind: "board" }, opts) ?? "", was = said(board);
    expect(was).toContain(`href="${picture.src}"`);
    for (const kind of ["ellipse", "cylinder"] as const) expect(said(run(board, [A, B].map((id): DocOp => ({ op: "update", id, patch: { kind } })))), kind).toBe(was);
  });
});
