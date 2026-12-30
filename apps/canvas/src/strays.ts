// A shape put into a frame that a teammate deleted at that moment, or while this person had no connection: the frame is gone, so its
// place, which is kept from the frame's corner, would be read from the board's and the shape would jump away. It stays where it was
// seen instead: whoever deleted the frame, or put the shape there, writes its place on the board once.
import type { CanvasRoom } from "./collab";
import { attached, isBox, isConnector, type BoxShape, type Connector, type DocOp, type End, type Shape, type ShapeId, type World } from "./model";
import { apply, localMatrix, multiply, placementOf, type Mat } from "./transform";

/** Frames remembered after they went: a teammate's change made without a connection can come much later. */
const FRAMES_MAX = 200;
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

export function keepStrays(room: CanvasRoom, host: StrayHost) {
  const frames = new Map<ShapeId, Mat>();
  let timer: ReturnType<typeof setTimeout> | undefined, tries = 0;
  const me = room.scope.self?.id;
  const found = (): DocOp[] => {
    const { doc } = host.layout(), out: DocOp[] = [];
    for (const [id, s] of doc) {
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
  return {
    /** Before the board forgets what a teammate, or this person, took away: where its frames stood. */
    leaving(removed: readonly string[]) {
      const { doc } = host.layout();
      for (const id of removed as readonly ShapeId[]) {
        const m = doc.get(id)?.kind === "frame" ? host.layout().transform(id) : undefined;
        if (!m) continue;
        frames.delete(id); frames.set(id, m);
        const [oldest] = frames.keys();
        if (frames.size > FRAMES_MAX && oldest) frames.delete(oldest);
      }
    },
    /** After the board has changed. */
    changed() { if (frames.size) { tries = 0; timer ??= setTimeout(look, 0); } },
    stop() { clearTimeout(timer); timer = undefined; },
  };
}
