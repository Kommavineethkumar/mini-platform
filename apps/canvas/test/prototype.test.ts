// A board as a prototype (prototype.ts): links and the start as they are read and written, copied, checked and followed.
import { describe, expect, it } from "vitest";
import { duplicateOps } from "../src/connectorOps";
import { transact, validShape, type BoxShape, type DocOp, type ProtoLink, type Shape, type ShapeId } from "../src/model";
import { arrow, check, follow, goBack, linkOf, linkOps, linksOn, screenOf, screensOf, spotsOn, startOf, startOps, triggerWords, unlinkOps, type Playing } from "../src/prototype";
import { Layout } from "../src/spatial";

const id = (n: number) => `s1:${n}` as ShapeId, HOME = id(1), LIST = id(2), ITEM = id(3), BUTTON = id(4), LOOSE = id(5), ROW = id(6);
const box = (o: Partial<BoxShape>): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "a" }, x: 0, y: 0, w: 100, h: 40, rot: 0, fill: "neutral", stroke: "neutral", ...o });
const frame = (o: Partial<BoxShape>) => box({ kind: "frame", w: 300, h: 200, ...o });
const board = (extra: [ShapeId, Shape][] = []) => new Layout(new Map<ShapeId, Shape>([
  [HOME, frame({ text: "Home" })], [LIST, frame({ x: 400, text: "List", parent: { id: "root", pos: "b" } })], [ITEM, frame({ x: 800, text: "Item", parent: { id: "root", pos: "c" } })],
  [BUTTON, box({ parent: { id: HOME, pos: "a" }, x: 20, y: 20, text: "Open" })], [ROW, box({ parent: { id: LIST, pos: "a" }, x: 10, y: 10, text: "Row" })], [LOOSE, box({ y: 900, parent: { id: "root", pos: "d" } })], ...extra]));
const run = (l: Layout, ops: DocOp[]) => new Layout(transact(l.doc, ops).doc);
const linked = () => { let l = board(); l = run(l, linkOps(l, BUTTON, { to: LIST })); return run(l, linkOps(l, ROW, { to: ITEM, how: "push", from: "bottom" })); };
const link = (l: Layout, k: ShapeId) => linkOf(l.doc.get(k)) as ProtoLink;

describe("links", () => {
  it("lead from a shape on one frame to another frame, pressed and sliding over unless told otherwise", () => {
    const l = linked();
    expect(link(l, BUTTON)).toEqual({ v: 1, to: LIST, on: "press", how: "slide", from: "right", ms: 320 });
    expect(link(l, ROW)).toMatchObject({ to: ITEM, how: "push", from: "bottom" });
    for (const [k, s] of l.doc) expect(validShape(k, JSON.parse(JSON.stringify(s)))).toBeNull();
  });
  it("cannot leave a loose shape or lead to the screen they are on", () => {
    const l = board();
    expect(linkOps(l, LOOSE, { to: HOME })).toEqual([]);
    expect(linkOps(l, BUTTON, { to: HOME })).toEqual([]);
    expect(linkOps(l, BUTTON, {})).toEqual([]);
  });
  it("keep what was chosen when the target changes, and drop what a trigger or a change has no use for", () => {
    let l = linked();
    l = run(l, linkOps(l, ROW, { to: HOME }));
    expect(link(l, ROW)).toMatchObject({ to: HOME, how: "push", from: "bottom" });
    l = run(l, linkOps(l, ROW, { how: "none", on: "after" }));
    expect(link(l, ROW)).toEqual({ v: 1, to: HOME, on: "after", after: 1500, how: "none" });
    expect(triggerWords(link(l, ROW))).toBe("After 1.5 s");
    l = run(l, linkOps(l, ROW, { on: "key", key: "ArrowRight" }));
    expect(link(l, ROW)).toEqual({ v: 1, to: HOME, on: "key", key: "ArrowRight", how: "none" });
    expect(linkOps(l, ROW, { on: "key" })).toEqual([]);
    expect(linkOf(run(l, unlinkOps(l.doc, [ROW, BUTTON])).doc.get(ROW))).toBeUndefined();
  });
  it("a whole screen goes on by itself after a while", () => { const l = board(); expect(link(run(l, linkOps(l, HOME, { to: LIST })), HOME)).toMatchObject({ on: "after", after: 1500 }); });
  it("one that does not read is none, and the shape stands", () => {
    for (const proto of [null, 3, { v: 2 }, { v: 1, to: "nowhere", on: "press", how: "none" }, { v: 1, to: LIST, on: "shout", how: "none" }, { v: 1, to: LIST, on: "after", after: -1, how: "none" }, { v: 1, to: LIST, on: "key", key: "", how: "none" }]) {
      const s = box({ proto: proto as unknown as ProtoLink });
      expect(linkOf(s)).toBeUndefined();
      expect(validShape(BUTTON, s)).toBeNull();
    }
  });
  it("a copy leads to the copy of its frame when that came along, else to the same frame, and starts nothing", () => {
    let l = linked(), n = 0;
    l = run(l, startOps(l, HOME));
    const both = duplicateOps(l, [HOME, LIST], () => `d1:${++n}` as ShapeId), next = run(l, both.ops), [home, list] = both.ids as [ShapeId, ShapeId];
    const copy = next.tree.children.get(home)?.[0] as ShapeId, row = next.tree.children.get(list)?.[0] as ShapeId;
    expect(link(next, copy).to).toBe(list);
    expect(link(next, row).to).toBe(ITEM);
    expect((next.doc.get(home) as BoxShape).starts).toBeUndefined();
    expect(startOf(next)).toEqual({ id: HOME, chosen: true });
  });
});

describe("screens and what does not add up", () => {
  it("are the frames at the top of the board; one passed over in slides counts once it is linked", () => {
    const l = board([[id(9), frame({ skip: true, x: 1200, parent: { id: "root", pos: "e" } })], [id(10), frame({ w: 50, h: 50, parent: { id: HOME, pos: "z" } })]]);
    expect(screensOf(l)).toEqual([HOME, LIST, ITEM]);
    expect(screensOf(run(l, linkOps(l, BUTTON, { to: id(9) })))).toContain(id(9));
    expect(screenOf(l, id(10))).toBe(HOME);
    expect(screenOf(l, LOOSE)).toBeNull();
  });
  it("starts on the first until one is chosen, and only on one", () => {
    let l = board();
    expect(startOf(l)).toEqual({ id: HOME, chosen: false });
    l = run(l, startOps(l, HOME)); l = run(l, startOps(l, LIST));
    expect(startOf(l)).toEqual({ id: LIST, chosen: true });
    expect([...l.doc.values()].filter((s) => (s as BoxShape).starts)).toHaveLength(1);
    expect(startOps(l, BUTTON)).toEqual([]);
  });
  it("finds screens nobody can reach, links that lead nowhere, loose ones and dead ends", () => {
    let l = linked();
    expect(check(l)).toMatchObject({ lost: [], broken: [], loose: [], ends: [ITEM], links: 2 });
    expect(check(run(l, unlinkOps(l.doc, [ROW]))).lost).toEqual([ITEM]);
    l = run(l, [{ op: "delete", id: ITEM }, { op: "update", id: LOOSE, patch: { proto: link(l, BUTTON) } }]);
    expect(check(l)).toMatchObject({ broken: [{ id: ROW, screen: LIST }], loose: [LOOSE] });
    expect(check(board())).toMatchObject({ lost: [], ends: [], links: 0 });
  });
});

describe("playing", () => {
  it("goes on, and back the way it came turned round", () => {
    const l = linked(), first: Playing = { at: HOME, past: [] }, a = follow(l, first, link(l, BUTTON)), b = a && follow(l, a.to, link(l, ROW));
    expect(a).toMatchObject({ to: { at: LIST }, how: "slide", from: "right", ms: 320 });
    expect(b?.to.past.map((p) => p.at)).toEqual([HOME, LIST]);
    const back = b && goBack(l, b.to);
    expect(back).toMatchObject({ to: { at: LIST }, how: "push", from: "top" });
    expect(goBack(l, first)).toBeNull();
    expect(goBack(run(l, [{ op: "delete", id: LIST }]), b?.to as Playing)).toMatchObject({ to: { at: HOME } });
  });
  it("back, the start, and a frame that is gone", () => {
    const l = linked(), at: Playing = { at: ITEM, past: [{ at: LIST, link: null }] }, to = (t: ProtoLink["to"]) => follow(l, at, { v: 1, to: t, on: "press", how: "none" });
    expect(to("back")?.to).toEqual({ at: LIST, past: [] });
    expect(to("start")?.to).toEqual({ at: HOME, past: [] });
    expect(to(id(99))).toBeNull();
  });
  it("only what is pressed or pointed at is a place on the screen, hidden shapes are not", () => {
    let l = linked();
    expect(spotsOn(l, HOME)).toMatchObject([{ id: BUTTON, whole: false, box: { x: 20, y: 20, w: 100, h: 40 } }]);
    l = run(l, linkOps(l, HOME, { to: ITEM, on: "press" }));
    expect(spotsOn(l, HOME).map((s) => s.id)).toEqual([HOME, BUTTON]);
    l = run(l, [{ op: "update", id: BUTTON, patch: { hidden: true } }]);
    expect(linksOn(l, HOME).map((x) => x.id)).toEqual([HOME]);
  });
});

it("an arrow leaves by the side that faces the frame, and ends on its edge", () => {
  const a = { x: 0, y: 0, w: 100, h: 40 };
  expect(arrow(a, { x: 400, y: -50, w: 300, h: 200 })).toMatchObject({ start: { x: 100, y: 20 }, tip: { x: 400, y: 20 }, dir: { x: 1, y: 0 } });
  expect(arrow(a, { x: -20, y: 300, w: 300, h: 200 })).toMatchObject({ start: { x: 50, y: 40 }, tip: { x: 50, y: 300 }, dir: { x: 0, y: 1 } });
});
