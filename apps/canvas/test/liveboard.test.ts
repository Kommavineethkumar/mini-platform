// The live board's core (liveboard.ts): a task's doc becomes one frame of steps in one undoable change, a person's
// shapes are never written, each verdict settles its edit, a person's edit is told from the Agent's own writes, and a
// frame reads back as indented text.
import { describe, expect, it } from "vitest";
import { COLLAB_LIMITS } from "@mini/types";
import { ROOM_MAX } from "../src/collab";
import {
  EDITS_PER_CALL, UNKNOWN_PERSON, boardIsHere, detect, editBatches, focusKey, frameLabel, freeSpot, markSent, outline, planApply, readFrames, readResolves, stamp,
  stepLabel, taskKey, taskOfKey, unsent, validDoc, validEntry, writtenIds,
  type ApplyPlan, type BoardEdit, type LiveBoardDoc, type LiveStep, type Resolve, type Stamp, type TaskEntry,
} from "../src/liveboard";
import {
  attached, buildTree, isBox, isConnector, transact,
  type BoxShape, type Connector, type Doc, type DocOp, type Shape, type ShapeId,
} from "../src/model";

const AGENT = "agent";
const ANA = "usr_ana";

/** One board with the room's bookkeeping beside it: who wrote each shape last, and at which sequence number. */
/** The value, or a failed test when it is missing. */
function need<T>(v: T | null | undefined, what = "value"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

class Board {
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

const step = (id: string, text: string, more: Partial<LiveStep> = {}): LiveStep => ({ id, text, status: "todo", ...more });
const doc = (steps: LiveStep[], more: Partial<LiveBoardDoc> = {}): LiveBoardDoc =>
  ({ v: 1, task: "run_1", title: "Ship the report", owner: "Ana", status: "active", steps, ...more });
const three = (): LiveStep[] => [step("a", "Gather the numbers", { status: "done" }), step("b", "Draft"), step("c", "Send")];
const sticky = (id: ShapeId, parent: ShapeId | "root", text: string, at = { x: 20, y: 400 }): DocOp => ({
  op: "create", id,
  shape: { kind: "sticky", parent: { id: parent, pos: "a5" }, x: at.x, y: at.y, w: 160, h: 80, rot: 0, fill: "accent", stroke: "none", text } as BoxShape,
});
const overlap = (a: BoxShape, b: BoxShape): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("the contract", () => {
  it("takes a doc as section 10.3 writes it, and says why another is refused", () => {
    expect(validDoc(doc(three(), { focus: "b", ideas: [{ id: "i1", text: "Cache it", from: "a" }] }))).toBeNull();
    expect(validDoc({ ...doc(three()), v: 2 })).toBeTruthy();
    expect(validDoc(doc([step("a", "One"), step("a", "Again")]))).toBeTruthy();
    expect(validDoc(doc([step("a", "One", { after: [7 as never] })]))).toBeTruthy();
    expect(validDoc(doc([{ ...step("a", "One"), status: "soon" as never }]))).toBeTruthy();
    expect(validDoc(null)).toBeTruthy();
  });

  it("keeps the well-formed verdicts and drops the rest", () => {
    expect(readResolves([{ edit: "e1", verdict: "seen" }, { edit: "e2", verdict: "maybe" }, 3, { edit: "e3", verdict: "decline", note: "Costs more" }]))
      .toEqual([{ edit: "e1", verdict: "seen" }, { edit: "e3", verdict: "decline", note: "Costs more" }]);
    expect(readResolves(undefined)).toEqual([]);
  });

  it("knows whether a call names the board this Canvas has open", () => {
    const here = { workspace: "ws_1", project: null };
    expect(boardIsHere(undefined, here)).toBe(true);
    expect(boardIsHere({ ws: "ws_1" }, here)).toBe(true);
    expect(boardIsHere({ ws: "ws_2" }, here)).toBe(false);
    expect(boardIsHere({ ws: "ws_1", prj: "p1" }, here)).toBe(false);
    expect(boardIsHere({ ws: "ws_1", prj: "p1" }, { workspace: "ws_1", project: "p1" })).toBe(true);
  });

  it("keys a task's two entries by its run id, and refuses an entry that is not one", () => {
    expect(taskKey("run_1")).toBe("t:run_1");
    expect(focusKey("run_1")).toBe("c:run_1");
    expect(taskOfKey("t:run_1")).toBe("run_1");
    expect(taskOfKey("c:run_1")).toBeNull();
    const b = new Board();
    b.apply(doc(three()));
    expect(validEntry(taskKey("run_1"), b.entry())).toBeNull();
    expect(validEntry(focusKey("run_1"), { v: 1, kind: "focus", step: "a", at: 5 })).toBeNull();
    expect(validEntry(taskKey("run_1"), { v: 1, kind: "focus", step: "a", at: 5 })).toBeTruthy();
    expect(validEntry("x:run_1", b.entry())).toBeTruthy();
    expect(validEntry(taskKey("run_1"), { ...b.entry(), steps: { a: ["nope", 1, 2] } })).toBeTruthy();
  });
});

describe("the first apply", () => {
  it("draws a labelled frame holding one shape per step, joined in order", () => {
    const b = new Board();
    const plan = b.apply(doc(three()));
    const frame = b.shape(plan.frame) as BoxShape;
    expect(frame.kind).toBe("frame");
    expect(frame.text).toBe(frameLabel(doc(three())));
    expect(frame.text).toContain("Agent");
    expect(frame.text).toContain("Ship the report");
    expect(frame.text).toContain("Ana");
    expect(Object.keys(b.entry().steps)).toEqual(["a", "b", "c"]);
    for (const s of three()) {
      expect(b.step(s.id).text).toBe(stepLabel(s));
      expect(b.step(s.id).parent.id).toBe(plan.frame);
    }
    expect(b.joined("a", "b")).toBe(true);
    expect(b.joined("b", "c")).toBe(true);
    expect(b.joined("a", "c")).toBe(false);
    expect(b.lines()).toHaveLength(2);
  });

  it("ignores an `after` that names no step of the doc, as a step removed mid-update leaves one", () => {
    const b = new Board();
    b.apply(doc([step("a", "Start"), step("b", "Next", { after: ["gone"] })]));
    expect(b.lines()).toEqual([]);
    expect(Object.keys(b.entry().steps)).toEqual(["a", "b"]);
  });

  it("is one change that one undo takes back whole", () => {
    const b = new Board();
    const before = b.doc;
    const plan = planApply(doc(three()), [], { board: before, entry: undefined, others: new Map(), nextId: b.nextId, now: 1 });
    if (!plan.ok) throw new Error(plan.message);
    const t = transact(before, plan.ops);
    expect(t.applied).toHaveLength(plan.ops.length);
    expect(transact(t.doc, t.inverse).doc.size).toBe(0);
  });

  it("follows `after` instead of the order when a step names what it follows", () => {
    const b = new Board();
    b.apply(doc([step("a", "Start"), step("b", "Left"), step("c", "Right", { after: ["a"] }), step("d", "Join", { after: ["b", "c"] })]));
    expect(b.joined("a", "b")).toBe(true);
    expect(b.joined("a", "c")).toBe(true);
    expect(b.joined("b", "c")).toBe(false);
    expect(b.joined("b", "d")).toBe(true);
    expect(b.joined("c", "d")).toBe(true);
  });

  it("goes in free space beside what is already there, never on top of it", () => {
    const b = new Board();
    b.write([sticky("p:1" as ShapeId, "root", "Mine", { x: 0, y: 0 }), sticky("p:2" as ShapeId, "root", "Also mine", { x: 300, y: 200 })], ANA);
    const frame = b.shape(b.apply(doc(three())).frame) as BoxShape;
    for (const id of ["p:1", "p:2"] as ShapeId[]) expect(overlap(frame, b.shape(id) as BoxShape)).toBe(false);
    const again = b.shape(b.apply(doc(three(), { task: "run_2", title: "Another" })).frame) as BoxShape;
    expect(overlap(again, frame)).toBe(false);
  });

  it("finds a spot clear of every box, beside the one asked for when there is room", () => {
    const rects = [{ x: 0, y: 0, w: 100, h: 100 }, { x: 180, y: 0, w: 100, h: 100 }];
    const spot = freeSpot(rects, { w: 200, h: 100 }, rects[0]);
    for (const r of rects) expect(spot.x >= r.x + r.w || spot.x + 200 <= r.x || spot.y >= r.y + r.h || spot.y + 100 <= r.y).toBe(true);
    expect(freeSpot([], { w: 10, h: 10 })).toEqual({ x: 0, y: 0 });
  });

  it("is refused whole when the room has no space for it", () => {
    const b = new Board();
    const full: DocOp[] = [];
    for (let i = 0; i < ROOM_MAX - 3; i++) full.push(sticky(`f:${i}` as ShapeId, "root", "x", { x: i * 200, y: 0 }));
    b.write(full, ANA);
    const size = b.doc.size;
    const plan = planApply(doc(three()), [], { board: b.doc, entry: undefined, others: new Map(), nextId: b.nextId, now: 1 });
    expect(plan.ok).toBe(false);
    expect(b.doc.size).toBe(size);
  });
});

describe("applying again", () => {
  it("writes nothing when the doc has not changed", () => {
    const b = new Board();
    b.apply(doc(three()));
    expect(b.apply(doc(three())).ops).toEqual([]);
  });

  it("updates a step in place, keeping its shape", () => {
    const b = new Board();
    b.apply(doc(three()));
    const id = b.entry().steps.b[0];
    const plan = b.apply(doc([three()[0], step("b", "Draft it twice", { status: "doing", changed: "the first was thin" }), three()[2]]));
    expect(b.entry().steps.b[0]).toBe(id);
    expect(b.step("b").text).toContain("Draft it twice");
    expect(b.step("b").text).toContain("the first was thin");
    expect(plan.ops.every((o) => o.op === "update")).toBe(true);
  });

  it("adds a step and wires it in", () => {
    const b = new Board();
    b.apply(doc(three()));
    b.apply(doc([...three(), step("d", "Archive")]));
    expect(b.step("d").text).toBe(stepLabel(step("d", "Archive")));
    expect(b.joined("c", "d")).toBe(true);
  });

  it("removes a step with its connectors and closes the gap", () => {
    const b = new Board();
    b.apply(doc(three()));
    const gone = b.entry().steps.b[0];
    b.apply(doc([three()[0], three()[2]]));
    expect(b.doc.has(gone)).toBe(false);
    expect(b.entry().steps.b).toBeUndefined();
    expect(b.joined("a", "c")).toBe(true);
    expect(b.lines()).toHaveLength(1);
  });

  it("reorders steps by rewiring them, not by redrawing them", () => {
    const b = new Board();
    b.apply(doc(three()));
    const ids = { ...b.entry().steps };
    b.apply(doc([three()[0], three()[2], three()[1]]));
    for (const k of ["a", "b", "c"]) expect(b.entry().steps[k][0]).toBe(ids[k][0]);
    expect(b.joined("a", "c")).toBe(true);
    expect(b.joined("c", "b")).toBe(true);
    expect(b.joined("a", "b")).toBe(false);
  });

  it("shows a step's detail when expanded and folds it away again", () => {
    const b = new Board();
    const open = step("b", "Draft", { detail: ["src/report.ts", "npm test"], expanded: true });
    b.apply(doc([three()[0], open, three()[2]]));
    expect(b.step("b").text).toContain("src/report.ts");
    expect(b.step("b").text).toContain("npm test");
    const tall = b.step("b").h;
    b.apply(doc([three()[0], { ...open, expanded: false }, three()[2]]));
    expect(b.step("b").text).not.toContain("src/report.ts");
    expect(b.step("b").h).toBeLessThan(tall);
  });

  it("takes over a person's shape as a step, where it stands", () => {
    const b = new Board();
    const frame = b.apply(doc(three())).frame;
    b.write([sticky("p:9" as ShapeId, frame, "Check with legal")], ANA);
    const at = b.shape("p:9" as ShapeId) as BoxShape;
    b.apply(doc([...three(), step("d", "Check with legal", { adopt: "p:9" })]));
    expect(b.entry().steps.d[0]).toBe("p:9");
    expect(b.step("d").x).toBe(at.x);
    expect(b.step("d").y).toBe(at.y);
    expect(b.joined("c", "d")).toBe(true);
    expect(b.look()).toEqual([]);
  });

  it("leaves a step where a person moved it", () => {
    const b = new Board();
    b.apply(doc(three()));
    const id = b.entry().steps.b[0];
    b.write([{ op: "update", id, patch: { x: 900, y: 700 } }], ANA);
    expect(b.look()).toEqual([]);
    b.apply(doc([three()[0], step("b", "Draft", { status: "doing" }), three()[2], step("d", "Archive")]));
    expect(b.step("b").x).toBe(900);
    expect(b.step("b").y).toBe(700);
    expect(b.step("b").text).toBe(stepLabel(step("b", "Draft", { status: "doing" })));
  });

  it("never writes a shape a person made", () => {
    const b = new Board();
    const frame = b.apply(doc(three())).frame;
    b.write([sticky("p:1" as ShapeId, frame, "A thought"), sticky("p:2" as ShapeId, "root", "Elsewhere", { x: -900, y: -900 })], ANA);
    const mine = [b.shape("p:1" as ShapeId), b.shape("p:2" as ShapeId)];
    const plan = b.apply(doc([three()[0], step("b", "Draft it twice"), three()[2], step("d", "Archive")]));
    expect(plan.ops.some((o) => o.id === "p:1" || o.id === "p:2")).toBe(false);
    expect([b.shape("p:1" as ShapeId), b.shape("p:2" as ShapeId)]).toEqual(mine);
  });

  it("draws ideas, things noticed and notes beside the flow", () => {
    const b = new Board();
    b.apply(doc(three(), {
      ideas: [{ id: "i1", text: "Cache the totals", from: "a" }],
      noticed: [{ id: "n1", text: "The old export is unused" }],
      notes: [{ id: "o1", on: "b", text: "Waiting on the figures", kind: "info" }],
    }));
    const extra = b.entry().extra ?? {};
    expect(Object.keys(extra).sort()).toEqual(["i:i1", "n:n1", "o:o1"]);
    expect((b.shape(extra["i:i1"][0]) as BoxShape).text).toContain("Cache the totals");
    expect((b.shape(extra["n:n1"][0]) as BoxShape).text).toContain("The old export is unused");
    expect((b.shape(extra["o:o1"][0]) as BoxShape).text).toContain("Waiting on the figures");
    b.apply(doc(three()));
    expect(b.entry().extra).toBeUndefined();
    expect(b.boxes()).toHaveLength(4);
  });

  it("links a step to another task's frame, and stands beside it", () => {
    const b = new Board();
    const first = b.apply(doc(three())).frame;
    const second = b.apply(doc([step("x", "Follow up")], { task: "run_2", title: "Follow-up", links: [{ from: "x", toTask: "run_1", toStep: "c", label: "continues" }] })).frame;
    const link = b.lines().find((c) => attached(c.from) && attached(c.to) && c.from.shape === b.entry("run_2").steps.x[0] && c.to.shape === b.entry().steps.c[0]);
    expect(link).toBeDefined();
    expect(link?.text).toBe("continues");
    const a = b.shape(first) as BoxShape, z = b.shape(second) as BoxShape;
    expect(overlap(a, z)).toBe(false);
    expect(Math.abs(z.y - a.y)).toBeLessThan(a.h);
    expect(buildTree(b.doc).parents.get(second)).toBe("root");
  });

  it("marks the frame complete and keeps a small record of it", () => {
    const b = new Board();
    b.apply(doc(three(), { ideas: [{ id: "i1", text: "Cache the totals" }] }));
    const active = JSON.stringify(b.entry()).length;
    const frame = b.apply(doc(three().map((s) => ({ ...s, status: "done" as const })), { status: "complete" })).frame;
    expect((b.shape(frame) as BoxShape).text).toBe(frameLabel({ title: "Ship the report", owner: "Ana", status: "complete" }));
    expect(b.entry().status).toBe("complete");
    expect(b.entry().lines).toBeUndefined();
    expect(b.entry().edits).toBeUndefined();
    expect(JSON.stringify(b.entry()).length).toBeLessThan(active);
    expect(Object.keys(b.entry().steps)).toEqual(["a", "b", "c"]);
  });

  it("keeps a task of the largest size within one entry", () => {
    const b = new Board();
    const many = Array.from({ length: 150 }, (_, i) => step(`step_${i}`, `Do thing ${i}`));
    b.apply(doc(many));
    expect(JSON.stringify(b.entry()).length).toBeLessThan(COLLAB_LIMITS.entryBytes);
    expect(writtenIds(b.entry()).size).toBe(b.doc.size);
  });
});

describe("people's edits", () => {
  const setup = (): Board => { const b = new Board(); b.apply(doc(three())); return b; };

  it("does not read the Agent's own writes as edits", () => {
    const b = setup();
    expect(b.look()).toEqual([]);
    b.apply(doc([...three(), step("d", "Archive")]));
    b.apply(doc([three()[0], step("d", "Archive")]));
    expect(b.look()).toEqual([]);
    expect(b.entry().edits).toBeUndefined();
  });

  it("ignores a step that was only moved", () => {
    const b = setup();
    b.write([{ op: "update", id: b.entry().steps.b[0], patch: { x: 640, y: 480 } }], ANA);
    expect(b.look()).toEqual([]);
  });

  it("reads a rewritten step as a change, with what it said and says", () => {
    const b = setup();
    b.now = 2_000;
    b.write([{ op: "update", id: b.entry().steps.b[0], patch: { text: "Draft it with charts" } }], ANA);
    const [e] = b.look();
    expect(e).toMatchObject({ kind: "change", step: "b", by: { id: ANA, name: "Ana" }, at: 2_000, before: "Draft", after: "Draft it with charts" });
    expect(e.id).toBeTruthy();
    expect(b.entry().edits?.[e.id]).toMatchObject({ mark: "new" });
  });

  it("reads a deleted step as a remove", () => {
    const b = setup();
    b.write([{ op: "delete", id: b.entry().steps.b[0] }], ANA);
    const edits = b.look();
    expect(edits.filter((e) => e.kind === "remove")).toEqual([expect.objectContaining({ step: "b", by: { id: ANA, name: "Ana" }, before: "Draft" })]);
  });

  it("reads a person's shape in the frame as an add, with the steps it is wired to", () => {
    const b = setup();
    const frame = b.entry().frame[0];
    b.write([
      sticky("p:1" as ShapeId, frame, "Ask finance first"),
      { op: "create", id: "p:2" as ShapeId, shape: { kind: "connector", parent: { id: frame, pos: "a6" }, from: { shape: b.entry().steps.a[0], side: "auto" }, to: { shape: "p:1" as ShapeId, side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral" } as Connector },
    ], ANA);
    const edits = b.look();
    const add = need(edits.find((e) => e.kind === "add"), "add edit");
    expect(add).toMatchObject({ shape: "p:1", after: "Ask finance first", near: ["a"] });
    expect(edits.filter((e) => e.kind === "add")).toHaveLength(1);
  });

  it("reads a new connector between two steps as a connect, and a removed one as a disconnect", () => {
    const b = setup();
    const { a, c } = b.entry().steps;
    b.write([{ op: "create", id: "p:5" as ShapeId, shape: { kind: "connector", parent: { id: b.entry().frame[0], pos: "a7" }, from: { shape: a[0], side: "auto" }, to: { shape: c[0], side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral" } as Connector }], ANA);
    expect(b.look()).toEqual([expect.objectContaining({ kind: "connect", near: ["a", "c"] })]);
    b.write([{ op: "delete", id: need(b.entry().lines)["b>c"][0] }], ANA);
    expect(b.look()).toEqual([expect.objectContaining({ kind: "disconnect", near: ["b", "c"] })]);
  });

  it("leaves shapes outside the frame alone", () => {
    const b = setup();
    b.write([sticky("p:1" as ShapeId, "root", "Unrelated", { x: -500, y: -500 })], ANA);
    expect(b.look()).toEqual([]);
  });

  it("reports an edit once however often the board is looked at", () => {
    const b = setup();
    b.write([{ op: "update", id: b.entry().steps.b[0], patch: { text: "Draft it with charts" } }], ANA);
    expect(b.look()).toHaveLength(1);
    expect(b.look()).toEqual([]);
    expect(b.look()).toEqual([]);
    expect(Object.keys(b.entry().edits ?? {})).toHaveLength(1);
  });

  it("holds an edit as unsent until the Agent has taken it", () => {
    const b = setup();
    b.write([{ op: "update", id: b.entry().steps.b[0], patch: { text: "Draft it with charts" } }], ANA);
    const [e] = b.look();
    expect(unsent(b.entry()).map((x) => x.id)).toEqual([e.id]);
    const sent = markSent(b.entry(), [e.id]);
    expect(unsent(sent)).toEqual([]);
    expect(markSent(sent, [e.id])).toBe(sent);
  });

  it("does not steer a finished task", () => {
    const b = setup();
    b.apply(doc(three(), { status: "complete" }));
    b.write([{ op: "update", id: b.entry().steps.b[0], patch: { text: "Changed after the fact" } }], ANA);
    expect(b.look()).toEqual([]);
  });
});

describe("verdicts", () => {
  const edited = (): { b: Board; e: BoardEdit } => {
    const b = new Board();
    b.apply(doc(three()));
    b.write([{ op: "update", id: b.entry().steps.b[0], patch: { text: "Draft it with charts" } }], ANA);
    return { b, e: b.look()[0] };
  };
  const marks = (b: Board): string[] => Object.keys(b.entry().extra ?? {}).filter((k) => k.startsWith("m:"));

  it("`seen` shows the Seen mark and keeps the person's writing", () => {
    const { b, e } = edited();
    b.apply(doc(three()), [{ edit: e.id, verdict: "seen" }]);
    expect(b.entry().edits?.[e.id].mark).toBe("seen");
    expect(b.step("b").text).toBe("Draft it with charts");
    expect(marks(b)).toEqual([`m:${e.id}`]);
    expect((b.shape(need(b.entry().extra)[`m:${e.id}`][0]) as BoxShape).text).toBe("Seen");
    expect(b.look()).toEqual([]);
  });

  it("`owner` shows Waiting for the owner", () => {
    const { b, e } = edited();
    b.apply(doc(three()), [{ edit: e.id, verdict: "owner" }]);
    expect(b.entry().edits?.[e.id].mark).toBe("owner");
    expect((b.shape(need(b.entry().extra)[`m:${e.id}`][0]) as BoxShape).text).toBe("Waiting for the owner");
    expect(b.step("b").text).toBe("Draft it with charts");
  });

  it("does not report a held step's status colour as a second edit, but still reports a real rewrite", () => {
    const { b, e } = edited();
    const id = b.entry().steps.b[0];
    const waiting = doc([three()[0], step("b", "Draft", { status: "waiting_owner" }), three()[2]]);
    const plan = b.apply(waiting, [{ edit: e.id, verdict: "owner" }]);
    expect(plan.ops.some((op) => op.id === id && op.op === "update")).toBe(true);
    expect(b.step("b").text).toBe("Draft it with charts");
    expect(b.look()).toEqual([]);
    expect(Object.keys(need(b.entry().edits))).toEqual([e.id]);

    b.write([{ op: "update", id, patch: { text: "Draft with tables" } }], ANA);
    expect(b.look()).toEqual([expect.objectContaining({ kind: "change", step: "b", after: "Draft with tables", by: { id: ANA, name: "Ana" } })]);
  });

  it("does not stamp a newer rewrite as part of a held step's redraw", () => {
    const { b, e } = edited();
    const id = b.entry().steps.b[0];
    // A second edit comes in between the look for edits and planning the redraw.
    b.write([{ op: "update", id, patch: { text: "Ask Finance first" } }], ANA);
    b.apply(doc([three()[0], step("b", "Draft", { status: "waiting_owner" }), three()[2]]), [{ edit: e.id, verdict: "owner" }]);
    expect(b.look()).toEqual([expect.objectContaining({ kind: "change", step: "b", after: "Ask Finance first", by: { id: ANA, name: "Ana" } })]);
  });

  it("`follow` clears the mark and the doc's step takes the shape", () => {
    const { b, e } = edited();
    b.apply(doc(three()), [{ edit: e.id, verdict: "seen" }]);
    b.apply(doc([three()[0], step("b", "Draft it with charts", { changed: "Ana asked for charts" }), three()[2]]), [{ edit: e.id, verdict: "follow" }]);
    expect(b.entry().edits).toBeUndefined();
    expect(marks(b)).toEqual([]);
    expect(b.step("b").text).toBe(stepLabel(step("b", "Draft it with charts", { changed: "Ana asked for charts" })));
    expect(b.look()).toEqual([]);
  });

  it("`decline` puts the step back and pins the note to it", () => {
    const { b, e } = edited();
    b.apply(doc(three()), [{ edit: e.id, verdict: "decline", note: "Charts would double the run time" }]);
    expect(b.step("b").text).toBe(stepLabel(step("b", "Draft")));
    expect(b.entry().edits).toBeUndefined();
    const pin = need(b.entry().extra)[`d:${e.id}`];
    expect((b.shape(pin[0]) as BoxShape).text).toContain("Charts would double the run time");
    expect(b.entry().pins?.[e.id]).toMatchObject({ step: "b", text: "Charts would double the run time" });
    b.apply(doc([...three(), step("d", "Archive")]));
    expect(b.doc.has(pin[0])).toBe(true);
    expect(b.look()).toEqual([]);
  });

  it("`decline` draws a removed step again", () => {
    const b = new Board();
    b.apply(doc(three()));
    b.write([{ op: "delete", id: b.entry().steps.b[0] }], ANA);
    const e = need(b.look().find((x) => x.kind === "remove"), "remove edit");
    b.apply(doc(three()), [{ edit: e.id, verdict: "decline", note: "Still needed" }]);
    expect(b.step("b").text).toBe(stepLabel(step("b", "Draft")));
    expect(b.joined("a", "b")).toBe(true);
    expect(b.joined("b", "c")).toBe(true);
    expect(b.look()).toEqual([]);
  });

  it("`decline` unwires a person's shape from the flow, leaves the shape, and pins the note to it", () => {
    const b = new Board();
    const frame = b.apply(doc(three())).frame;
    b.write([
      sticky("p:1" as ShapeId, frame, "Ask finance first"),
      { op: "create", id: "p:2" as ShapeId, shape: { kind: "connector", parent: { id: frame, pos: "a6" }, from: { shape: b.entry().steps.a[0], side: "auto" }, to: { shape: "p:1" as ShapeId, side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral" } as Connector },
    ], ANA);
    const e = need(b.look().find((x) => x.kind === "add"), "add edit");
    const was = b.shape("p:1" as ShapeId);
    b.apply(doc(three()), [{ edit: e.id, verdict: "decline", note: "Finance already signed off" }]);
    expect(b.shape("p:1" as ShapeId)).toEqual(was);
    expect(b.doc.has("p:2" as ShapeId)).toBe(false);
    expect(b.entry().pins?.[e.id]).toMatchObject({ shape: "p:1" });
    expect((b.shape(need(b.entry().extra)[`d:${e.id}`][0]) as BoxShape).text).toContain("Finance already signed off");
    expect(b.look()).toEqual([]);
  });

  it("a held edit keeps the person's shape through later applies until it is settled", () => {
    const { b } = edited();
    b.apply(doc([three()[0], step("b", "Draft", { status: "holding" }), three()[2]]));
    expect(b.step("b").text).toBe("Draft it with charts");
  });

  it("ignores a verdict on an edit it does not hold", () => {
    const b = new Board();
    b.apply(doc(three()));
    expect(b.apply(doc(three()), [{ edit: "nope", verdict: "decline", note: "x" }]).ops).toEqual([]);
  });
});

describe("reading a frame back", () => {
  it("says who edited one of the Agent's steps while the edit is unanswered", () => {
    const b = new Board();
    b.apply(doc(three()));
    b.write([{ op: "update", id: b.entry().steps.b[0], patch: { text: "Draft it with charts" } }], ANA);
    expect(b.look()).toHaveLength(1);
    expect(outline(b.entry(), b.doc, () => "Ana")).toContain("Draft it with charts (Agent, edited by Ana)");
  });

  it("is indented text in the flow's order, saying who wrote each line", () => {
    const b = new Board();
    const frame = b.apply(doc(three(), { ideas: [{ id: "i1", text: "Cache the totals", from: "a" }] })).frame;
    b.write([
      sticky("p:1" as ShapeId, frame, "Ask finance first"),
      { op: "create", id: "p:2" as ShapeId, shape: { kind: "connector", parent: { id: frame, pos: "a6" }, from: { shape: b.entry().steps.a[0], side: "auto" }, to: { shape: "p:1" as ShapeId, side: "auto" }, route: "elbow", fromHead: "none", toHead: "arrow", stroke: "neutral" } as Connector },
    ], ANA);
    const text = outline(b.entry(), b.doc, () => "Ana");
    const lines = text.split("\n");
    const at = (needle: string): number => lines.findIndex((l) => l.includes(needle));
    expect(at("Gather the numbers")).toBeGreaterThanOrEqual(0);
    expect(at("Gather the numbers")).toBeLessThan(at("Draft"));
    expect(at("Draft")).toBeLessThan(at("Send"));
    expect(lines[at("Gather the numbers")]).toContain("Agent");
    expect(lines[at("Ask finance first")]).toContain("Ana");
    expect(lines[at("Ask finance first")]).not.toContain("Agent");
    expect(at("Cache the totals")).toBeGreaterThanOrEqual(0);
    const indent = (l: string): number => l.length - l.trimStart().length;
    expect(indent(lines[at("Ask finance first")])).toBeGreaterThan(indent(lines[at("Gather the numbers")]));
  });

  it("lists every frame on the board, or the one asked for", () => {
    const b = new Board();
    b.apply(doc(three()));
    b.apply(doc([step("x", "Follow up")], { task: "run_2", title: "Follow-up", status: "complete" }));
    const all = readFrames(b.entries, b.doc, () => "Ana");
    expect(all.map((f) => [f.task, f.title, f.status])).toEqual([["run_1", "Ship the report", "active"], ["run_2", "Follow-up", "complete"]]);
    expect(all[1].outline).toContain("Follow up");
    expect(readFrames(b.entries, b.doc, () => "Ana", "run_2").map((f) => f.task)).toEqual(["run_2"]);
    expect(readFrames(b.entries, b.doc, () => "Ana", "run_9")).toEqual([]);
  });

  it("leaves out a task whose frame is gone from the board", () => {
    const b = new Board();
    const frame = b.apply(doc(three())).frame;
    b.write([{ op: "delete", id: frame }], ANA);
    expect(readFrames(b.entries, b.doc, () => "Ana")).toEqual([]);
  });
});

describe("edits as the Agent takes them", () => {
  const edit = (id: string, more: Partial<BoardEdit> = {}): BoardEdit => ({ id, by: { id: "usr_ana", name: "Ana" }, at: 1, kind: "change", ...more });

  it("sends at most 200 a call, and the rest in the calls after", () => {
    const batches = editBatches(Array.from({ length: 2 * EDITS_PER_CALL + 1 }, (_, i) => edit(`e${i}`)));
    expect(batches.map((b) => b.length)).toEqual([EDITS_PER_CALL, EDITS_PER_CALL, 1]);
    expect(batches.flat().map((e) => e.id)).toEqual(Array.from({ length: 2 * EDITS_PER_CALL + 1 }, (_, i) => `e${i}`));
    expect(editBatches([])).toEqual([]);
  });

  it("leaves out an edit whose id the Agent would refuse the whole call for", () => {
    const ids = editBatches([edit("change-1rq1k0fipy:3-9"), edit("has space"), edit(""), edit("x".repeat(201)), edit("x".repeat(200))]).flat().map((e) => e.id);
    expect(ids).toEqual(["change-1rq1k0fipy:3-9", "x".repeat(200)]);
  });

  it("cuts long text, names nobody as unknown, and adds no field that was not there", () => {
    const [[long, bare]] = editBatches([
      edit("e1", { by: { id: "", name: "Someone" }, before: "b".repeat(5000), after: "a".repeat(5000), near: Array.from({ length: 30 }, (_, i) => `s${i}`) }),
      edit("e2"),
    ]);
    expect(long.by).toEqual({ id: UNKNOWN_PERSON, name: "Someone" });
    expect(long.before).toHaveLength(2000);
    expect(long.after).toHaveLength(2000);
    expect(long.near).toHaveLength(20);
    expect(Object.keys(bare).sort()).toEqual(["at", "by", "id", "kind"]);
  });
});
