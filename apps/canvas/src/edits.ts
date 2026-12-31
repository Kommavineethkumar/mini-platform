// The room owns the optimistic document. History only owns inverses of writes that hold: the ones the portal confirmed, and
// the ones made without a connection, which wait on this device until it is back.
import { matchesShape, roomOps, type CanvasWrite, type CanvasRoom } from "./collab";
import { mergeTables, tableOf } from "./table";
import { attached, buildTree, emptyHistory, isConnector, record, sameEnd, transact, type BoxShape, type Connector, type Doc, type DocOp, type End, type Shape, type ShapeId } from "./model";

type Direction = "undo" | "redo";
/** `waiting`: all of it is kept, and at least a part waits on this device until the connection is back. */
export type EditConfirmation = "not-started" | "confirmed" | "waiting" | "unconfirmed";
export const isKept = (c: EditConfirmation): boolean => c === "confirmed" || c === "waiting";
/** Said after what was added, when it waits. */
export const SENT_LATER = "The others see it when you are back online.";
/** An exact single-shape edit, not a merge against a newer revision. */
export interface EditRevision { id: ShapeId; seq: number; current(): boolean }
export interface IncompleteEdit { confirmed: number; missing: ShapeId[] }
/** Same edit's numbered receipts only, never its contents or later replica state. */
export interface EditReceipt { confirmed: number; total: number; /** How many wait on this device until the connection is back. */ waiting?: number }
interface Board {
  doc(): Doc;
  roomFor(before: Doc, after: Doc): boolean;
  current(): boolean;
  changed(undo: number, redo: number): void;
  failed(error: unknown): void;
  incomplete(edit: IncompleteEdit): void;
  /** What of an edit may be written on this board (shapeSource.ts): asked once, before anything is applied or kept for Undo. */
  prepare?(ops: DocOp[]): DocOp[];
  replaced?(): void;
  /** An Undo or Redo went through, but for this many shapes that stay as someone else has made them since. */
  kept?(dir: Direction, shapes: number): void;
}

/** Children must be confirmed gone before removing their frame. Restore parents before children.
 * Independent shapes at the same depth still share a batch and the normal SDK request limit. */
function stages(writes: CanvasWrite[], before: Doc, after: Doc): CanvasWrite[][] {
  const deleting = writes.every((op) => op.op === "del");
  if (writes.length < 2) return [writes];
  if (!deleting && !writes.every((op) => op.op === "set" && op.ifSeq === 0)) return mixedStages(writes, before, after);
  const tree = buildTree(deleting ? before : after);
  const ids = new Set<string>(writes.map((op) => op.id));
  const depth = new Map<string, number>();
  for (const id of tree.order) {
    if (!ids.has(id)) continue;
    const parent = tree.parents.get(id) ?? "root";
    depth.set(id, (depth.get(parent) ?? -1) + 1);
  }
  const groups: CanvasWrite[][] = [];
  for (const op of writes) {
    const level = depth.get(op.id) ?? 0;
    groups[level] ??= [];
    groups[level].push(op);
  }
  return deleting ? groups.reverse() : groups;
}

/** A step that both adds or removes a frame and changes other shapes (Trail's board update, a frame put round shapes) would
 * otherwise go as one batch, which can't restore a child with its new frame or remove a frame before
 * its child. Only those steps are split: parents first, then changes, then children before frames. */
function mixedStages(writes: CanvasWrite[], before: Doc, after: Doc): CanvasWrite[][] {
  const made = new Set(writes.filter((op) => op.op === "set" && op.ifSeq === 0).map((op) => op.id));
  const gone = new Set(writes.filter((op) => op.op === "del").map((op) => op.id));
  const nested = (ids: Set<string>, doc: Doc) => [...ids].some((id) => {
    const parent = doc.get(id as ShapeId)?.parent.id;
    return parent !== undefined && ids.has(parent);
  });
  // A shape moved out of a frame that goes in the same step (Undo of a frame put round shapes, framing.ts, or taking
  // one off) has to have left it first, or the frame is refused as one whose contents changed.
  const leaving = writes.some((op) => {
    const parent = made.has(op.id) || gone.has(op.id) ? undefined : before.get(op.id as ShapeId)?.parent.id;
    return parent !== undefined && parent !== "root" && gone.has(parent);
  });
  if (!leaving && !nested(made, after) && !nested(gone, before)) return [writes];
  const levels = (ids: Set<string>, doc: Doc) => {
    const tree = buildTree(doc), depth = new Map<string, number>();
    for (const id of tree.order) {
      if (!ids.has(id)) continue;
      const parent = tree.parents.get(id) ?? "root";
      depth.set(id, (depth.get(parent) ?? -1) + 1);
    }
    return depth;
  };
  const up = levels(made, after), down = levels(gone, before);
  const adds: CanvasWrite[][] = [], removes: CanvasWrite[][] = [], changes: CanvasWrite[] = [];
  for (const op of writes) {
    const into = made.has(op.id) ? adds : gone.has(op.id) ? removes : null;
    if (!into) { changes.push(op); continue; }
    const level = (into === adds ? up : down).get(op.id) ?? 0;
    into[level] ??= [];
    into[level].push(op);
  }
  const parts = adds.filter(Boolean);
  if (changes.length) {
    if (parts.length) parts[parts.length - 1]?.push(...changes);
    else parts.push(changes);
  }
  return [...parts, ...removes.filter(Boolean).reverse()];
}

function historyValue<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing Canvas edit history.");
  return value;
}

/**
 * An Undo in a table that a teammate has typed in since: only what this step changed goes back, and their cells stay (table.ts
 * `mergeTables`). Null when nobody did, or when both changed the same cell: the step is then taken, or refused, as any other.
 */
function besideOthers(step: DocOp[], values: ReadonlyMap<ShapeId, Shape>, doc: Doc): { step: DocOp[]; values: Map<ShapeId, Shape> } | null {
  const next = new Map(values);
  let changed = false;
  const ops = step.map((op): DocOp => {
    if (op.op !== "update" || !("table" in op.patch)) return op;
    const was = values.get(op.id) as BoxShape | undefined, now = doc.get(op.id) as BoxShape | undefined;
    if (!was || !now || !tableOf(now) || matchesShape(now, was, { table: true } as Partial<Shape>)) return op;
    const table = mergeTables(was.table, op.patch.table, now.table);
    if (table === null) return op;
    changed = true;
    next.set(op.id, { ...was, table: now.table } as Shape);
    return { ...op, patch: { ...op.patch, table } as Partial<Shape> };
  });
  return changed ? { step: ops, values: next } : null;
}

/**
 * The shapes of an Undo or Redo step that stay as they are: `changed` (someone changed them since), and what going on without
 * those, or without what is gone from the board, would leave wrong. A frame stays while something stays in it and a shape while
 * a line that stays holds to it (one drawn to it since goes with the shape, strays.ts); nothing goes into a frame that is gone (its place there is not one on the board), and
 * no line is brought back or tied to a shape that is gone, where nobody would see it.
 */
function staying(step: readonly DocOp[], changed: Iterable<ShapeId>, doc: Doc): Set<ShapeId> {
  const stay = new Set(changed), ops = new Map(step.map((op) => [op.id, op]));
  const going = (id: ShapeId) => !stay.has(id) && ops.get(id)?.op === "delete";
  /** The shape as the step would leave it. */
  const after = (id: ShapeId): Shape | undefined => {
    const op = stay.has(id) ? undefined : ops.get(id), now = doc.get(id);
    return op?.op === "delete" ? undefined : op?.op === "create" ? now ?? op.shape : op && now ? { ...now, ...op.patch } as Shape : now;
  };
  const missing = (e: End | undefined) => !!e && attached(e) && !after(e.shape);
  const holding = (e: End) => attached(e) && going(e.shape) ? [e.shape] : [];
  for (let was = -1; was !== stay.size;) {
    was = stay.size;
    if (step.some((op) => op.op === "delete")) for (const id of doc.keys()) {
      const s = after(id);
      if (!s) continue;
      if (s.parent.id !== "root" && going(s.parent.id)) stay.add(s.parent.id);
      if (stay.has(id) && isConnector(s)) for (const end of [...holding(s.from), ...holding(s.to)]) stay.add(end);
    }
    for (const op of step) {
      if (stay.has(op.id) || op.op === "delete") continue;
      if (op.op === "create") { if (isConnector(op.shape) && (missing(op.shape.from) || missing(op.shape.to))) stay.add(op.id); continue; }
      const now = doc.get(op.id), { parent, from, to } = op.patch as Partial<Connector>;
      if (parent && parent.id !== "root" && parent.id !== now?.parent.id && after(parent.id)?.kind !== "frame") stay.add(op.id);
      if (isConnector(now) && ((from && !sameEnd(from, now.from) && missing(from)) || (to && !sameEnd(to, now.to) && missing(to)))) stay.add(op.id);
    }
  }
  return stay;
}

export function boardEdits(room: CanvasRoom, board: Board) {
  let history = emptyHistory(), pending = 0, staged = false, extendable = false;
  const requested: Direction[] = [];
  // A recreated shape may have identical values. Undo a creation only at our last confirmed revision.
  const acknowledged = new Map<ShapeId, number | "waits">();
  // Of a write that waited for the connection nobody told us the revision: it is still ours while the shape is as this person left it.
  const ours = (id: ShapeId): boolean => {
    const at = acknowledged.get(id), entry = room.get(id);
    return at === "waits" ? !!entry && (!!entry.pending || entry.by === room.scope.self?.id) : at === entry?.seq;
  };
  /** The last write of each shape from here. */
  const newest = new Map<string, CanvasWrite>();
  /**
   * Which of these writes wait on this device for the portal. One that a later write of the same shape took over, before it was put
   * away, goes with that one: without a connection it is no less kept, though the room only tells of the last.
   */
  const waiting = (part: CanvasWrite[]): CanvasWrite[] => {
    const kept = new Set((room.waiting?.() ?? []).map((w) => `${w.op} ${w.id}`)), away = room.status === "offline" && !!room.waiting;
    return part.filter((op) => kept.has(`${op.op} ${op.id}`) || (away && newest.get(op.id) !== op));
  };
  // Keep only the shapes touched by this step. A later edit to an unrelated property may survive undo.
  const expected = new WeakMap<DocOp[], Map<ShapeId, Shape>>();
  // Steps that were refused, with a message, because the frame their shapes go back into is gone.
  const told = new WeakSet<DocOp[]>();
  const homeless = (step: DocOp[], doc: Doc) => step.some((op) => op.op === "create" && op.shape.parent.id !== "root" && doc.get(op.shape.parent.id)?.kind !== "frame" &&
    !step.some((o) => o.op === "create" && o.id === op.shape.parent.id));
  const changed = () => board.changed(history.undo.length, history.redo.length);
  const writable = () => board.current() && !room.readOnly;
  let generation = 0;
  /** What was done while a step with a frame in it was still being saved, part after part: written right after it. */
  const later: ((go: boolean) => void)[] = [];
  const goOn = (go: boolean) => { while (later.length && !(go && staged)) later.shift()?.(go); };
  // This controller lives as long as the open room. A replacement at the same address
  // may reuse every shape and sequence number, so no previous inverse is still safe.
  room.subscribe("replaced", () => {
    generation++;
    history = emptyHistory();
    pending = 0;
    staged = extendable = false;
    requested.length = 0;
    acknowledged.clear();
    newest.clear();
    goOn(false);
    if (board.current()) { changed(); board.replaced?.(); }
  });

  function remember(inverse: DocOp[], after: Doc, dir: Direction | undefined, extend: boolean, kept: Set<ShapeId>) {
    const previous = extend ? history.undo.at(-1) : undefined;
    const values = new Map<ShapeId, Shape>(previous && expected.get(previous));
    for (const { id } of inverse) {
      const shape = after.get(id);
      if (shape) values.set(id, shape);
      else values.delete(id);
    }
    if (dir) {
      const source = historyValue(history[dir].pop());
      const remaining = source.filter((op) => !kept.has(op.id));
      if (remaining.length) {
        // A partially successful undo can be retried for the original edits that remain.
        history[dir].push(remaining);
        expected.set(remaining, historyValue(expected.get(source)));
      }
      history[dir === "undo" ? "redo" : "undo"].push(inverse);
      expected.set(inverse, values);
    } else {
      history = record(history, inverse, extend);
      expected.set(historyValue(history.undo.at(-1)), values);
    }
    changed();
  }

  function start(ops: DocOp[], extend: boolean, dir?: Direction, revision?: EditRevision, receipt?: { current?: EditReceipt }, stayed = 0): Promise<"confirmed" | "waiting" | "unconfirmed"> | undefined {
    const before = board.doc(), t = transact(before, ops);
    if (!t.applied.length || !board.roomFor(before, t.doc)) return;
    let writes: CanvasWrite[];
    try {
      writes = roomOps(before, t.doc, t.applied.map((op) => op.id), room);
    } catch (e) {
      board.failed(e);
      return;
    }
    if (!writes.length) return;
    if (revision) {
      // A caller relying on one confirmed version must neither merge nor rebase. Check here and
      // at the Portal: an intervening write, even to a different field, invalidates the edit.
      const write = writes[0], seen = room.get(revision.id);
      if (!room.writeNow || !revision.current() || writes.length !== 1 || write?.op !== "set" || write.id !== revision.id || !write.base ||
        !seen || seen.pending || !seen.seq || seen.seq !== revision.seq || !matchesShape(seen.value, write.base)) return;
    }
    // A lost reply can leave us with receipts for the children but none for their deleted frame.
    // The room treats missing parents as the root, which would shift every restored child.
    if (dir && writes.some((op) => op.op === "set" && op.ifSeq === 0 && op.value.parent.id !== "root" &&
        t.doc.get(op.value.parent.id)?.kind !== "frame")) {
      board.failed(new Error("The original frame is missing. Restore it before bringing back its contents."));
      return;
    }
    const parts = stages(writes, before, t.doc);
    for (const op of writes) newest.set(op.id, op);
    const started = generation;
    pending++;
    if (parts.length > 1) staged = true;

    async function save(): Promise<"confirmed" | "waiting" | "unconfirmed"> {
      const confirmed = new Set<ShapeId>(), kept = new Set<ShapeId>();
      let error: unknown;
      try {
        for (const part of parts) {
          if (started !== generation || !writable()) break;
          // The room may have received another child while we were waiting for a previous stage.
          if (part.some((op) => op.op === "del" && before.get(op.id)?.kind === "frame")) {
            const tree = buildTree(board.doc());
            if (part.some((op) => tree.children.get(op.id)?.length)) throw new Error("The frame contents changed. Review them before deleting it.");
          }
          if (dir && part.some((op) => {
            if (op.op !== "set" || op.ifSeq !== 0 || op.value.parent.id === "root") return false;
            const parent = room.get(op.value.parent.id);
            // A frame an earlier step put back without a connection waits here, as these shapes will: they are sent after it.
            return !parent || (parent.pending && !kept.has(op.value.parent.id as ShapeId) && acknowledged.get(op.value.parent.id as ShapeId) !== "waits") || parent.value.kind !== "frame";
          })) throw new Error("The original frame changed. Review it before bringing back its contents.");
          const onApplied = (i: number, seq: number) => {
            if (started !== generation) return;
            const op = part[i];
            if (!op) throw new Error("Unexpected Canvas edit acknowledgement.");
            confirmed.add(op.id); kept.add(op.id);
            if (newest.get(op.id) === op) newest.delete(op.id);
            if (op.op === "del") acknowledged.delete(op.id);
            else acknowledged.set(op.id, seq);
          };
          if (revision) {
            const write = part[0];
            if (!room.writeNow || write?.op !== "set") break;
            const seq = await room.writeNow({ op: "set", id: write.id, value: write.value, ifSeq: revision.seq }, revision.current);
            onApplied(0, seq);
          } else await room.batch(part, { onApplied });
          if (started === generation && part.some((op) => !kept.has(op.id))) for (const op of waiting(part)) {
            if (kept.has(op.id)) continue;
            kept.add(op.id);
            if (op.op === "del") acknowledged.delete(op.id); else acknowledged.set(op.id, "waits");
          }
          if (part.some((op) => !kept.has(op.id))) break;
        }
      } catch (e) { error = e; }
      if (started !== generation || !board.current()) { if (started === generation) goOn(false); return "unconfirmed"; }
      pending--;
      if (parts.length > 1) staged = false;
      const complete = kept.size === writes.length;
      if (receipt) receipt.current = { confirmed: confirmed.size, total: writes.length, ...(kept.size > confirmed.size ? { waiting: kept.size - confirmed.size } : {}) };
      if (kept.size) remember(t.inverse.filter((op) => kept.has(op.id)), t.doc, dir, extend && extendable && complete, kept);
      extendable = complete && !dir;
      if (!complete) {
        // An undo that was asked for meanwhile must never fall through to an unrelated earlier gesture after a failure.
        requested.length = 0;
        if (error && !kept.size) board.failed(error);
        if (kept.size || !error || writes.length > 1) {
          const missing = writes.map((op) => op.id).filter((id) => !kept.has(id));
          board.incomplete({ confirmed: kept.size, missing });
        }
        if (!staged) goOn(true);
        return "unconfirmed";
      }
      if (dir && stayed) board.kept?.(dir, stayed);
      if (!staged) goOn(true);
      const next = pending ? undefined : requested.shift();
      if (next) travel(next);
      return confirmed.size === writes.length ? "confirmed" : "waiting";
    }
    return save();
  }

  /**
   * The step to take next. One that waits for a frame somebody else removed, and has said so, lets the steps made before it
   * through, but for those that are only about its own shapes. It keeps its place, for when the frame is back.
   */
  function stepFor(dir: Direction, doc: Doc): DocOp[] | undefined {
    const steps = history[dir], waits = new Set<ShapeId>();
    for (let i = steps.length - 1; i >= 0; i--) {
      const step = historyValue(steps[i]);
      if (!(told.has(step) && homeless(step, doc)) && !(waits.size && step.every((op) => waits.has(op.id)))) {
        if (i < steps.length - 1) steps.push(...steps.splice(i, 1));
        return step;
      }
      for (const op of step) waits.add(op.id);
    }
    return steps.at(-1);
  }

  function travel(dir: Direction) {
    if (!writable()) return;
    // A restore can safely use ifSeq: 0 only after the preceding delete has been acknowledged.
    if (pending) { requested.push(dir); return; }
    const doc = board.doc(), last = stepFor(dir, doc);
    if (!last) { requested.length = 0; return; }
    const held = historyValue(expected.get(last)), beside = besideOthers(last, held, doc);
    let { step, values } = beside ?? { step: last, values: held };
    const changedSince = step.filter((op) => {
      const current = doc.get(op.id), was = values.get(op.id);
      const replaced = op.op === "delete" && was && !ours(op.id);
      const matches = was ? current && matchesShape(current, was, op.op === "update" ? op.patch : undefined) : !current;
      return replaced || !matches;
    }).map((op) => op.id);
    // One shape someone else has changed since stays as it is, and the rest of the step still goes back.
    const stay = staying(step, changedSince, doc);
    if (stay.size) step = step.filter((op) => !stay.has(op.id));
    if (!step.length) {
      requested.length = 0;
      history[dir].pop();
      changed();
      board.failed(new Error(changedSince.length ? "This shape changed since your edit. The newer change was kept." : "Something was put in this frame since. The frame was kept."));
      return;
    }
    if (beside || stay.size) { history[dir][history[dir].length - 1] = step; expected.set(step, values); }
    if (!start(step, false, dir, undefined, undefined, stay.size)) {
      requested.length = 0;
      if (homeless(step, doc)) told.add(step);
    }
  }

  function begin(ops: DocOp[], extend: boolean, revision?: EditRevision, receipt?: { current?: EditReceipt }): Promise<"confirmed" | "waiting" | "unconfirmed"> | undefined {
    if (!writable() || !ops.length) return;
    // An exact edit of one revision is made now or not at all.
    if (staged && revision) { board.failed(new Error("The frame is still saving. Try again in a moment.")); return; }
    requested.length = 0;
    const write = () => start(board.prepare ? board.prepare(ops) : ops, extend, undefined, revision, receipt);
    if (!staged) return write();
    return new Promise((done) => { later.push((go) => { const saving = go && writable() ? write() : undefined; if (saving) saving.then(done); else done("unconfirmed"); }); });
  }
  function commit(ops: DocOp[], extend = false, onSettled?: (receipt: EditReceipt | null) => void) {
    const receipt: { current?: EditReceipt } | undefined = onSettled ? {} : undefined;
    const saving = begin(ops, extend, undefined, receipt);
    if (saving && onSettled) void saving.then(() => onSettled(receipt?.current ?? null), () => onSettled(null));
    return !!saving;
  }
  async function commitConfirmed(ops: DocOp[], extend = false): Promise<EditConfirmation> {
    return await (begin(ops, extend) ?? "not-started");
  }
  async function commitAtRevision(ops: DocOp[], revision: EditRevision): Promise<EditConfirmation> {
    return await (begin(ops, false, revision) ?? "not-started");
  }
  /**
   * What the board does by itself to keep in step with something (a copy of a part follows its original, parts.ts): written like
   * an edit, but no step of Undo and no notice. The steps already there stay good: what they know of a shape is brought up to
   * what it is now, and one that would take a shape away takes along what was put inside it. False while a write is on its way.
   */
  async function settle(ops: DocOp[]): Promise<boolean> {
    if (!writable() || pending || staged || !ops.length) return false;
    const before = board.doc(), t = transact(before, ops);
    if (!t.applied.length || !board.roomFor(before, t.doc)) return false;
    let parts: CanvasWrite[][];
    try {
      const writes = roomOps(before, t.doc, t.applied.map((op) => op.id), room);
      if (!writes.length) return false;
      parts = stages(writes, before, t.doc);
    } catch { return false; }
    for (const part of parts) for (const op of part) newest.set(op.id, op);
    const started = generation, done = new Set<ShapeId>();
    pending++; staged = true;
    try {
      for (const part of parts) {
        if (started !== generation || !writable()) break;
        await room.batch(part, { onApplied: (i, seq) => {
          const op = part[i];
          if (started !== generation || !op) return;
          done.add(op.id);
          if (op.op === "del") acknowledged.delete(op.id); else acknowledged.set(op.id, seq);
          if (newest.get(op.id) === op) newest.delete(op.id);
        } });
        for (const op of waiting(part)) {
          if (done.has(op.id)) continue;
          done.add(op.id);
          if (op.op === "del") acknowledged.delete(op.id); else acknowledged.set(op.id, "waits");
        }
      }
    } catch { /* someone else was first, or it was refused: the next look at the board sees what is there */ }
    if (started !== generation || !board.current()) { if (started === generation) goOn(false); return false; }
    pending--; staged = false;
    for (const op of t.applied) if (done.has(op.id)) follow(op, before.get(op.id), t.doc.get(op.id));
    goOn(true);
    const next = pending ? undefined : requested.shift();
    if (next) travel(next);
    return done.size > 0;
  }
  /** One shape changed by `settle`: the steps of Undo and Redo go on from there. */
  function follow(op: DocOp, was: Shape | undefined, now: Shape | undefined) {
    for (const step of [...history.undo, ...history.redo]) {
      const values = expected.get(step);
      if (!values) continue;
      if (op.op === "create") {
        const parent = now?.parent.id;
        if (now && parent && parent !== "root" && step.some((x) => x.op === "delete" && x.id === parent) && !step.some((x) => x.id === op.id)) { step.push({ op: "delete", id: op.id }); values.set(op.id, now); }
        continue;
      }
      // A line that went after its shape (strays.ts) comes back with it.
      if (op.op === "delete" && isConnector(was) && !step.some((x) => x.id === op.id) &&
        [was.from, was.to].some((e) => attached(e) && step.some((x) => x.op === "create" && x.id === e.shape))) { step.push({ op: "create", id: op.id, shape: was }); continue; }
      const known = values.get(op.id);
      if (!known || !was) continue;
      if (!now) { values.delete(op.id); for (let i = step.length - 1; i >= 0; i--) if (step[i]?.id === op.id) step.splice(i, 1); continue; }
      if (op.op === "update") { const at = { ...known } as Record<string, unknown>; for (const k of Object.keys(op.patch)) { const v = (now as unknown as Record<string, unknown>)[k]; if (v === undefined) delete at[k]; else at[k] = v; } values.set(op.id, at as unknown as Shape); }
    }
  }
  return { commit, commitConfirmed, commitAtRevision, travel, settle };
}
