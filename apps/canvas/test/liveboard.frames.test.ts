// Frames of different tasks on one board (liveboard.ts, `planApply`): a frame that grows after another was placed beside it
// moves clear of it, with its shapes (they are relative to it), and never touches the other task's shapes.
import { describe, expect, it } from "vitest";
import { FRAME_GAP, planApply, stamp, writtenIds, type LiveBoardDoc, type Stamp, type TaskEntry } from "../src/liveboard";
import { isBox, transact, type BoxShape, type Doc, type ShapeId } from "../src/model";

import { boxBounds, localMatrix } from "../src/transform";

class Board {
  doc: Doc = new Map();
  entries = new Map<string, TaskEntry>();
  private n = 0;
  private seq = 0;
  private stamps = new Map<ShapeId, Stamp>();
  apply(d: LiveBoardDoc) {
    const others = new Map([...this.entries].filter(([k]) => k !== d.task));
    const plan = planApply(d, [], { board: this.doc, entry: this.entries.get(d.task), others, nextId: () => `t:${++this.n}` as ShapeId, now: 1 });
    if (!plan.ok) throw new Error(plan.message);
    const t = transact(this.doc, plan.ops);
    this.doc = t.doc;
    for (const op of t.applied) if (op.op !== "delete") this.stamps.set(op.id, { seq: ++this.seq, by: "agent", at: 1 });
    this.entries.set(d.task, stamp(plan.entry, new Set(t.applied.map((o) => o.id)), this.doc, (id) => this.stamps.get(id)));
  }
  frame(task: string): BoxShape {
    const id = this.entries.get(task)?.frame[0];
    const s = id ? this.doc.get(id) : undefined;
    if (!isBox(s)) throw new Error(`no frame for ${task}`);
    return s;
  }
  drawn(task: string) {
    const e = this.entries.get(task);
    return e ? [...writtenIds(e)].sort().map((id) => JSON.stringify(this.doc.get(id))) : [];
  }
}
const doc = (task: string, texts: string[], more: Partial<LiveBoardDoc> = {}): LiveBoardDoc =>
  ({ v: 1, task, title: task, status: "active", steps: texts.map((text, i) => ({ id: "abc"[i], text, status: "todo" })), ...more });
const apart = (a: BoxShape, b: BoxShape) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;

describe("two tasks' frames on one board", () => {
  it("leaves room beside a teammate's rotated top-level shape when placing a task", () => {
    const b = new Board();
    const teammateId = "peer:1" as ShapeId;
    const teammate: BoxShape = {
      kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 40, h: 320,
      rot: Math.PI / 2, fill: "accent", stroke: "none",
    };
    b.doc = new Map([[teammateId, teammate]]);
    const bounds = boxBounds(localMatrix(teammate), teammate.w, teammate.h);

    b.apply(doc("run_a", ["A1", "A2", "A3"]));
    expect(b.frame("run_a").x).toBeCloseTo(bounds.x + bounds.w + FRAME_GAP);
    expect(b.doc.get(teammateId)).toEqual(teammate);
  });

  it("a frame that grows over the one placed beside it moves clear, and the other task's shapes are not written", () => {
    const b = new Board();
    b.apply(doc("run_a", ["A1", "A2", "A3"]));
    b.apply(doc("run_b", ["B1", "B2", "B3"]));
    expect(apart(b.frame("run_a"), b.frame("run_b"))).toBe(true);
    const beside = b.frame("run_b").x;
    const mineB = b.drawn("run_b");

    // A's steps get much wider: its frame now reaches where B stands.
    b.apply(doc("run_a", ["A1 with a long description of what is to be done", "A2 with a long description of what is to be done", "A3 with a long description"]));
    expect(b.frame("run_a").w).toBeGreaterThan(beside - b.frame("run_a").x);
    expect(apart(b.frame("run_a"), b.frame("run_b"))).toBe(true);
    expect(b.frame("run_b").x).toBe(beside);
    expect(b.drawn("run_b")).toEqual(mineB);
    // A frame that stays clear does not move on later writes.
    const at = { x: b.frame("run_a").x, y: b.frame("run_a").y };
    b.apply(doc("run_a", ["A1 with a long description of what is to be done", "A2 with a long description of what is to be done", "A3 with a long description"], { status: "complete" }));
    expect({ x: b.frame("run_a").x, y: b.frame("run_a").y }).toEqual(at);
  });
});
