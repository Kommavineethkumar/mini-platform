// @vitest-environment happy-dom
// When a mind map or a stack is put right after two people's changes met in it (useStackMend.ts): what a change of one's own in the
// meantime does to that. The two people themselves are in mindmap.team.ui.test.tsx and stacksTogether.team.ui.test.tsx.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { addChildOps, crowded, newMapOps, type MindEdit } from "../src/mindOps";
import { buildTree, transact, type BoxShape, type Doc, type DocOp, type ShapeId } from "../src/model";
import { Layout } from "../src/spatial";
import { useStackMend } from "../src/useStackMend";

let doc: Doc, n: number, touched: (ids: Iterable<ShapeId>, before: Doc) => void;
const el = document.createElement("div");
const box = (id: ShapeId) => doc.get(id) as BoxShape;
function Probe() {
  touched = useStackMend({ doc, ready: true, layout: () => new Layout(doc), idle: () => true, pending: () => false, settle: async (ops) => { doc = transact(doc, ops).doc; return true; }, glide: () => {} });
  return null;
}
const show = () => act(() => render(<Probe />, el));
const arrives = async (ops: DocOp[]) => { doc = transact(doc, ops).doc; await show(); };
const mine = async (ops: DocOp[]) => { const before = doc; await arrives(ops); act(() => touched(ops.map((o) => o.id), before)); };
const make = (edit: (ctx: { doc: Doc; tree: ReturnType<typeof buildTree>; nextId(): ShapeId }) => MindEdit | null): { id: ShapeId; ops: DocOp[] } => {
  const e = edit({ doc, tree: buildTree(doc), nextId: () => `1:${++n}` as ShapeId });
  if (!e) throw new Error("no edit");
  return { id: (e.select ?? e.edit) as ShapeId, ops: e.ops };
};

let root: ShapeId, a: ShapeId, b: ShapeId;
beforeEach(async () => {
  vi.useFakeTimers();
  doc = new Map(); n = 0;
  const r = make((c) => newMapOps(c, "root", { x: 0, y: 0 })); root = r.id; doc = transact(doc, r.ops).doc;
  const one = make((c) => addChildOps(c, root)); a = one.id; doc = transact(doc, one.ops).doc;
  await show();
  const two = make((c) => addChildOps(c, root)); b = two.id;
  await mine(two.ops);
  expect(crowded(doc, root)).toBe(false);
});
afterEach(() => { act(() => render(null, el)); vi.useRealTimers(); });

it("a small change in a map where two people's nodes met still leaves them beside each other", async () => {
  await arrives([{ op: "update", id: a, patch: { x: box(b).x, y: box(b).y } }]);
  expect(crowded(doc, root)).toBe(true);
  await mine([{ op: "update", id: root, patch: { fill: "accent" } }]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(crowded(doc, root)).toBe(false);
});

it("a branch a person lays on another themself stays there", async () => {
  await mine([{ op: "update", id: a, patch: { x: box(b).x, y: box(b).y } }]);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(crowded(doc, root)).toBe(true);
});
