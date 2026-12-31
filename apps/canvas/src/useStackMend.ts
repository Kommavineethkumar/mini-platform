// Two people change one stack at the same moment: each writes where everything goes as they see it, and once both have arrived two
// items stand in one place and the frame is too small for them. Whoever changed the stack puts it right, as the board does by itself
// (`settle` in edits.ts): no step of Undo, and the same places whoever writes them. A stack nobody here changed is left as it is, so
// what an older Canvas, which knows no stacks, did in one stays. A mind map two people add to at once is put right the same way, but
// only when it was tidy as this person left it: branches somebody laid on each other stay.
import { useEffect, useRef } from "preact/hooks";
import { isStack, mendOps } from "./autoStack";
import { crowded, mapMendOps } from "./mindOps";
import { isMindNode, mindForest, subtreeOf } from "./mindTree";
import type { Doc, DocOp, ShapeId } from "./model";
import type { Layout } from "./spatial";

/** How long after a change of ours to a stack somebody else's may still arrive that was made without knowing of it. */
export const MEND_FOR_MS = 15_000;
/** The board waits this long, and a little more that differs from device to device, so that mostly one of them writes. */
const MEND_WAIT_MS = 350;

export interface StackMendHost {
  doc: Doc;
  /** The board can be written to now, and is connected. */
  ready: boolean;
  layout(): Layout;
  /** Nothing is in hand on the board. */
  idle(): boolean;
  /** This entry is still on its way. */
  pending(id: ShapeId): boolean;
  settle(ops: DocOp[]): Promise<boolean>;
  glide(ids: readonly ShapeId[]): void;
}

const rootOf = (doc: Doc, id: ShapeId): ShapeId => mindForest(doc).nodes.get(id)?.root ?? id;

/** Gives back what to call after each change of this person's own, with the shapes it wrote and the board as it was before. */
export function useStackMend(host: StackMendHost): (ids: Iterable<ShapeId>, before: Doc) => void {
  const h = useRef(host);
  h.current = host;
  const touched = useRef(new Map<ShapeId, number>()), timer = useRef<ReturnType<typeof setTimeout>>(), stuck = useRef({ sig: "", n: 0 });
  const later = (ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(() => { void step.current().catch(() => {}); }, ms); };
  const wait = () => MEND_WAIT_MS + Math.random() * MEND_WAIT_MS;
  const step = useRef(async () => {});
  step.current = async () => {
    const { ready, layout, idle, pending, settle, glide } = h.current, { doc, tree } = layout();
    const inside = (id: ShapeId) => isMindNode(doc.get(id)) ? subtreeOf(mindForest(doc), rootOf(doc, id)) : tree.children.get(id) ?? [];
    const sending = (id: ShapeId) => pending(id) || inside(id).some(pending);
    for (const id of [...touched.current.keys()]) {
      if (!isStack(doc.get(id)) && !isMindNode(doc.get(id))) touched.current.delete(id);
      // Made offline, or still on its way: the others have yet to hear of it.
      else if (sending(id)) touched.current.set(id, Date.now());
      else if (Date.now() - (touched.current.get(id) ?? 0) > MEND_FOR_MS) touched.current.delete(id);
    }
    // Not connected: this runs again when it is.
    if (!touched.current.size || !ready) return;
    if (!idle() || [...touched.current.keys()].some(sending)) { later(1000); return; }
    const all = [...touched.current.keys()], maps = new Set(all.filter((id) => isMindNode(doc.get(id))).map((id) => rootOf(doc, id)));
    const ops = [...mendOps(doc, all), ...[...maps].flatMap((root) => mapMendOps(doc, tree, root))];
    if (!ops.length) return;
    // The same answer over and over is one that cannot be written: leave it.
    const sig = JSON.stringify(ops);
    stuck.current = { sig, n: stuck.current.sig === sig ? stuck.current.n + 1 : 0 };
    if (stuck.current.n > 3) return;
    glide(ops.map((op) => op.id));
    if (!(await settle(ops))) later(1000);
  };
  useEffect(() => { if (touched.current.size) later(wait()); }, [host.doc, host.ready]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (ids, before) => {
    const { doc, tree } = h.current.layout(), maps = new Set<ShapeId>();
    for (const id of ids) {
      if (isMindNode(doc.get(id))) maps.add(rootOf(doc, id));
      const was = before.get(id)?.parent.id;
      for (const x of [id, was, tree.parents.get(id)]) if (x && x !== "root" && isStack(doc.get(x))) touched.current.set(x, Date.now());
    }
    for (const root of maps) {
      if (!crowded(doc, root)) touched.current.set(root, Date.now());
      // Laid on each other by this very change: that is how they are to stay. Two people's nodes that met there before it are still put right.
      else if (!before.has(root) || !crowded(before, root)) touched.current.delete(root);
    }
    stuck.current = { sig: "", n: 0 };
    if (touched.current.size) later(wait());
  };
}
