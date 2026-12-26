// One board with the live board's bookkeeping beside it, for the tests of liveboard.ts: writes are numbered as the room numbers them.
import { detect, planApply, stamp, type ApplyPlan, type BoardEdit, type LiveBoardDoc, type LiveStep, type Resolve, type Stamp, type TaskEntry } from "../../src/liveboard";
import { attached, isBox, isConnector, transact, type BoxShape, type Connector, type Doc, type DocOp, type Shape, type ShapeId } from "../../src/model";

export const AGENT = "agent";
export const ANA = "usr_ana";

/** The value, or a failed test when it is missing. */
export function need<T>(v: T | null | undefined, what = "value"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

/** One board with the room's bookkeeping beside it: who wrote each shape last, and at which sequence number. */
export class Board {
  doc: Doc = new Map();
  entries = new Map<string, TaskEntry>();
  docs = new Map<string, LiveBoardDoc>();
  seq = 0;
  now = 1_000;
  private n = 0;
  private stamps = new Map<ShapeId, Stamp>();
  private removed = new Map<ShapeId, { by: string; at: number }>();
  nextId = (): ShapeId => `t:${++this.n}` as ShapeId;
  info = (id: ShapeId): Stamp | undefined => this.stamps.get(id);

  /** A write as the room would number it. */
  write(ops: DocOp[], by: string): DocOp[] {
    const t = transact(this.doc, ops);
    this.doc = t.doc;
    for (const op of t.applied) {
      if (op.op === "delete") { this.stamps.delete(op.id); this.removed.set(op.id, { by, at: this.now }); }
      else this.stamps.set(op.id, { seq: ++this.seq, by, at: this.now });
    }
    return t.applied;
  }

  /** `canvas.liveboard.apply.v1`, as the Agent's write. */
  apply(doc: LiveBoardDoc, resolves: Resolve[] = []): ApplyPlan {
    const others = new Map([...this.entries].filter(([k]) => k !== doc.task));
    const plan = planApply(doc, resolves, { board: this.doc, entry: this.entries.get(doc.task), others, nextId: this.nextId, now: this.now });
    if (!plan.ok) throw new Error(plan.message);
    const applied = this.write(plan.ops, AGENT);
    this.entries.set(doc.task, stamp(plan.entry, new Set(applied.map((o) => o.id)), this.doc, this.info));
    this.docs.set(doc.task, doc);
    return plan;
  }

  /** A look at the board for people's edits to one task; the entry keeps what was found. */
  look(task = "run_1"): BoardEdit[] {
    const d = detect(this.entry(task), {
      board: this.doc, info: this.info, gone: (id) => this.removed.get(id), now: this.now,
      name: (id) => (id === ANA ? "Ana" : id), last: this.docs.get(task),
    });
    if (d.changed) this.entries.set(task, d.entry);
    return d.fresh;
  }

  entry(task = "run_1"): TaskEntry { return need(this.entries.get(task), `entry for ${task}`); }
  shape(id: ShapeId): Shape { return need(this.doc.get(id), `shape ${id}`); }
  step(step: string, task = "run_1"): BoxShape { return this.shape(this.entry(task).steps[step][0]) as BoxShape; }
  boxes(): BoxShape[] { return [...this.doc.values()].filter(isBox); }
  lines(): Connector[] { return [...this.doc.values()].filter(isConnector); }
  /** Whether a connector joins these two steps, in this direction. */
  joined(from: string, to: string, task = "run_1"): boolean {
    const a = this.entry(task).steps[from]?.[0], b = this.entry(task).steps[to]?.[0];
    return this.lines().some((c) => attached(c.from) && attached(c.to) && c.from.shape === a && c.to.shape === b);
  }
}

export const step = (id: string, text: string, more: Partial<LiveStep> = {}): LiveStep => ({ id, text, status: "todo", ...more });
export const doc = (steps: LiveStep[], more: Partial<LiveBoardDoc> = {}): LiveBoardDoc =>
  ({ v: 1, task: "run_1", title: "Ship the report", owner: "Ana", status: "active", steps, ...more });
export const three = (): LiveStep[] => [step("a", "Gather the numbers", { status: "done" }), step("b", "Draft"), step("c", "Send")];
export const sticky = (id: ShapeId, parent: ShapeId | "root", text: string, at = { x: 20, y: 400 }): DocOp => ({
  op: "create", id,
  shape: { kind: "sticky", parent: { id: parent, pos: "a5" }, x: at.x, y: at.y, w: 160, h: 80, rot: 0, fill: "accent", stroke: "none", text } as BoxShape,
});
export const overlap = (a: BoxShape, b: BoxShape): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
