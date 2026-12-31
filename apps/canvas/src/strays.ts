// A shape put into a frame that a teammate deleted at that moment, or while this person had no connection: the frame is gone, so its
// place, which is kept from the frame's corner, would be read from the board's and the shape would jump away. It stays where it was
// seen instead: whoever deleted the frame, or put the shape there, writes its place on the board once.
//
// And a line joined to a shape at the moment a teammate deleted that shape: it has nothing to join, is drawn nowhere, and would stay
// on the board for good, where nobody can see or pick it. It goes as it would have a moment later, with the shape, and comes back
// with it when the deletion is undone (edits.ts `follow`).
//
// And two frames that two people put into each other at the same moment: neither is on the board then, and both would jump to its
// corner. The one that was put away last stays on the board where it was dropped, and holds the other.
import type { CanvasRoom } from "./collab";
import { attached, isBox, isConnector, type BoxShape, type Connector, type Doc, type DocOp, type End, type Shape, type ShapeId, type World } from "./model";
import { apply, localMatrix, multiply, placementOf, type Mat } from "./transform";

/** Frames remembered after they went: a teammate's change made without a connection can come much later. */
const FRAMES_MAX = 200;
const GONE_MAX = 2000;
const AGAIN_MS = 400;

/** The write that keeps a shape where the frame it sat in had it. Null for one that has no place of its own, or that this build does not know. */
export function onBoard(id: ShapeId, s: Shape, frame: Mat): DocOp | null {
  const parent = { id: "root" as const, pos: s.parent.pos };
  if (isConnector(s)) {
    const end = (e: End): End => { if (attached(e)) return e; const p = apply(frame, e); return { x: Math.round(p.x), y: Math.round(p.y) }; };
    return { op: "update", id, patch: { parent, from: end(s.from), to: end(s.to) } as Partial<Connector> };
  }
  if (!isBox(s)) return null;
  const at = placementOf(multiply(frame, localMatrix(s)), s.w, s.h);
  return { op: "update", id, patch: { parent, x: Math.round(at.x), y: Math.round(at.y), ...(Math.abs(at.rot - s.rot) > 1e-9 ? { rot: at.rot } : {}) } as Partial<BoxShape> };
}

export interface StrayHost {
  layout(): World;
  /** Nothing of the board is in a person's hand. */
  idle(): boolean;
  /** Written without a step of Undo (edits.ts `settle`). False when it could not be written now. */
  settle(ops: DocOp[]): Promise<boolean>;
}

/** The frames that `id` sits in, up to itself, when frames were put into each other; else null. */
function ringOf(doc: Doc, id: ShapeId): ShapeId[] | null {
  const ring: ShapeId[] = [id], seen = new Set(ring);
  for (let p = doc.get(id)?.parent.id; p && p !== "root"; p = doc.get(p)?.parent.id) {
    if (p === id) return ring;
    if (seen.has(p) || doc.get(p)?.kind !== "frame") return null;
    seen.add(p); ring.push(p);
  }
  return null;
}

export function keepStrays(room: CanvasRoom, host: StrayHost) {
  const frames = new Map<ShapeId, Mat>();
  /** Shapes seen to go while this board is open: what is only not here yet is not gone. */
  const gone = new Set<ShapeId>();
  let timer: ReturnType<typeof setTimeout> | undefined, tries = 0;
  const me = room.scope.self?.id;
  const remember = (id: ShapeId) => {
    const m = host.layout().transform(id);
    if (!m) return;
    frames.delete(id); frames.set(id, m);
    const [oldest] = frames.keys();
    if (frames.size > FRAMES_MAX && oldest) frames.delete(oldest);
  };
  /** Of frames put into each other, the one that goes back on the board: whose place was written last. One still on its way is later than all that was heard. */
  const last = (ring: readonly ShapeId[]): ShapeId | undefined => {
    const at = (id: ShapeId) => { const e = room.get(id); return !e || e.pending ? Infinity : e.seq; };
    return [...ring].sort((a, b) => at(b) - at(a) || (a < b ? -1 : 1))[0];
  };
  const found = (): DocOp[] => {
    const { doc } = host.layout(), out: DocOp[] = [], here = new Set(room.presence().map((p) => p.id));
    for (const [id, s] of doc) {
      const lost = isConnector(s) ? [s.from, s.to].flatMap((e) => (attached(e) && gone.has(e.shape) && !doc.has(e.shape) ? [e.shape] : []))[0] : undefined;
      if (lost) {
        // Whoever deleted the shape has the step that brings it back, so it is theirs to take along; its writer's when they are not here.
        const by = room.removedBy?.(lost)?.by;
        if (by && (by === me || (room.get(id)?.by === me && !here.has(by)))) out.push({ op: "delete", id });
        continue;
      }
      const ring = s.kind === "frame" && s.parent.id !== "root" ? ringOf(doc, id) : null;
      if (ring) {
        const at = s.parent.id === "root" ? undefined : frames.get(s.parent.id), by = room.get(id)?.by;
        // Its writer puts it right, or somebody else who wrote one of them when they are not here.
        const mine = by === me || (!!by && !here.has(by) && ring.some((x) => room.get(x)?.by === me));
        const op = at && mine && last(ring) === id ? onBoard(id, s, at) : null;
        if (op) out.push(op);
        continue;
      }
      const frame = s.parent.id === "root" || doc.has(s.parent.id) ? undefined : frames.get(s.parent.id);
      if (!frame || (room.get(id)?.by !== me && room.removedBy?.(s.parent.id)?.by !== me)) continue;
      const op = onBoard(id, s, frame);
      if (op) out.push(op);
    }
    return out;
  };
  const look = () => {
    timer = undefined;
    if (room.readOnly || room.status === "closed") return;
    const ops = found();
    if (!ops.length) { tries = 0; return; }
    // Refused again and again means that it cannot be written here: the next change of the board has another look.
    const later = () => { if (++tries < 20) timer = setTimeout(look, AGAIN_MS); };
    if (!host.idle()) { later(); return; }
    void host.settle(ops).then((done) => { if (done) tries = 0; else later(); }, later);
  };
  const changed = () => { if (gone.size || frames.size) { tries = 0; timer ??= setTimeout(look, 0); } };
  // What somebody who has left would have done is for those who are still here.
  const off = room.subscribe("presence", (e) => { if (e.left.length) changed(); });
  return {
    /** Before the board forgets what a teammate, or this person, took away, or put into another frame: where its frames stood. */
    leaving(removed: readonly string[], moved: readonly { id: string; value: Shape }[] = []) {
      const { doc } = host.layout();
      for (const { id, value } of moved as readonly { id: ShapeId; value: Shape }[]) {
        const was = value.kind === "frame" && value.parent.id !== "root" ? doc.get(id) : undefined;
        if (was && was.parent.id !== value.parent.id && !ringOf(doc, id)) remember(id);
      }
      for (const id of removed as readonly ShapeId[]) {
        gone.delete(id);
        if (isBox(doc.get(id))) gone.add(id);
        const [first] = gone;
        if (gone.size > GONE_MAX && first) gone.delete(first);
        if (doc.get(id)?.kind === "frame") remember(id);
      }
    },
    /** After the board has changed. */
    changed,
    stop() { off(); clearTimeout(timer); timer = undefined; },
  };
}
