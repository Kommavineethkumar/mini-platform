// Board history, the pure part: when a moment is recorded and by whom, what an entry may hold, how the room is thinned
// under its limits without changing any moment that stays, what changed between two boards, and the ops that restore
// a moment or copy shapes out of one.
import { describe, expect, it } from "vitest";
import {
  HISTORY_LIMITS, diffDocs, diffText, copyOps, hasRoom, leads, momentBytes, momentId, readTimeline, recordDue, recordEntries, restoreOps, sameShape, thinStep, validMoment, visibleMomentDoc,
  type HistoryLimits, type Moment, type Timeline,
} from "../src/history";
import { emptyHistory, record, stepHistory, transact, validShape, type BoxShape, type Connector, type Doc, type Shape, type ShapeId } from "../src/model";

/** The value, or a failed test that says nothing was there. */
function need<T>(v: T | null | undefined): T {
  if (v === null || v === undefined) throw new Error("missing value");
  return v;
}

const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const line = (o: Partial<Connector> = {}): Connector => ({
  kind: "connector", parent: { id: "root", pos: "k" }, from: { shape: "a:1" as ShapeId, side: "auto" }, to: { shape: "a:2" as ShapeId, side: "auto" },
  route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent", ...o,
});
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
const same = (a: Doc | null, b: Doc): boolean => !!a && a.size === b.size && [...b].every(([id, s]) => sameShape(a.get(id), s));
const sid = (s: string) => s as ShapeId;

/** A history room in memory: what the real one holds, with the same compare-and-set on `seq`. */
function memory() {
  const held = new Map<string, { value: Moment; seq: number }>();
  let n = 0;
  const id = () => momentId(1_000 + n, "t", n++);
  const read = (): Timeline => readTimeline([...held].map(([k, e]) => ({ id: k, value: e.value, seq: e.seq })));
  const put = (k: string, value: Moment, seq: number) => {
    if ((held.get(k)?.seq ?? 0) !== seq) throw new Error(`stale write of ${k}`);
    expect(validMoment(k, value)).toBeNull();
    held.set(k, { value, seq: seq + 1 });
  };
  return {
    held, id, read,
    record(doc: Doc, at: number, limits: Pick<HistoryLimits, "entryBytes"> = HISTORY_LIMITS, by: string[] = ["Asha"]) {
      const made = recordEntries(read(), doc, { at, by, id, limits });
      for (const e of made) put(e.id, e.value, 0);
      return made;
    },
    /** Thin until there is nothing left to do, time moving on past the grace between steps. */
    thin(limits: HistoryLimits, from: number) {
      let now = from, steps = 0;
      for (; steps < 2_000; steps++) {
        const step = thinStep(read(), now, limits, id);
        if (!step) {
          // Whatever is only waiting out its grace goes once the grace is over.
          const later = thinStep(read(), now + limits.graceMs, limits, id);
          if (!later) break;
          now += limits.graceMs;
          continue;
        }
        if (step.kind === "drop") for (const d of step.ids) held.delete(d);
        else {
          if (step.kind === "rebase") for (const c of step.carries) put(c.id, c.value, 0);
          put(step.id, step.value, step.seq);
        }
      }
      expect(steps).toBeLessThan(2_000);
      return now;
    },
  };
}

describe("when to record", () => {
  const l = { quietMs: 15_000, gapMs: 60_000, longestMs: 300_000 };
  it("records nothing while nothing has changed", () => {
    expect(recordDue({ dirtySince: null, lastChange: 0, lastMoment: null }, 1e9, l)).toBe(false);
  });
  it("the first moment waits only for the board to go quiet", () => {
    expect(recordDue({ dirtySince: 1_000, lastChange: 5_000, lastMoment: null }, 19_999, l)).toBe(false);
    expect(recordDue({ dirtySince: 1_000, lastChange: 5_000, lastMoment: null }, 20_000, l)).toBe(true);
  });
  it("later moments wait for quiet and keep their distance from the one before", () => {
    const s = { dirtySince: 100_000, lastChange: 100_000, lastMoment: 90_000 };
    expect(recordDue(s, 120_000, l)).toBe(false);
    expect(recordDue(s, 150_000, l)).toBe(true);
    expect(recordDue({ ...s, lastChange: 149_000 }, 150_000, l)).toBe(false);
  });
  it("a board that never goes quiet is still recorded once its work is old enough", () => {
    const s = { dirtySince: 100_000, lastChange: 399_999, lastMoment: 90_000 };
    expect(recordDue(s, 399_999, l)).toBe(false);
    expect(recordDue({ ...s, lastChange: 400_000 }, 400_000, l)).toBe(true);
  });
  it("one editor leads: the one whose id sorts first among those who can write", () => {
    expect(leads("usr_a", ["usr_a", "usr_b"])).toBe(true);
    expect(leads("usr_b", ["usr_a", "usr_b"])).toBe(false);
    expect(leads("usr_b", [])).toBe(true);
    expect(leads("usr_a", ["usr_a", "usr_a"])).toBe(true);
  });
});

describe("recording a moment", () => {
  it("writes only what changed since the moment before, and reads back as the same board", () => {
    const m = memory();
    const one = docOf([["a:1", box()], ["a:2", box({ x: 300 })]]);
    const two = docOf([["a:1", box({ fill: "ok" })], ["a:3", box({ x: 600 })]]);
    const [first] = m.record(one, 1_000);
    const [second] = m.record(two, 2_000, HISTORY_LIMITS, ["  Asha ", "Asha", "Ben", ""]);
    expect(first?.value).toMatchObject({ base: null, del: [], at: 1_000 });
    expect(Object.keys(need(second).value.set).sort()).toEqual(["a:1", "a:3"]);
    expect(second?.value).toMatchObject({ base: need(first).id, del: ["a:2"], by: ["Asha", "Ben"] });
    const t = m.read();
    expect(t.moments.map((x) => x.id)).toEqual([need(first).id, need(second).id]);
    expect(same(t.docAt(need(first).id), one)).toBe(true);
    expect(same(t.docAt(need(second).id), two)).toBe(true);
  });
  it("writes nothing when the board is as the newest moment has it, or is empty with no history", () => {
    const m = memory();
    expect(m.record(new Map(), 1_000)).toEqual([]);
    const doc = docOf([["a:1", box()]]);
    expect(m.record(doc, 1_000)).toHaveLength(1);
    expect(m.record(docOf([["a:1", { ...box() }]]), 2_000)).toEqual([]);
    expect(m.record(new Map(), 3_000)).toHaveLength(1);
  });
  it("a moment never carries a time before the one it is built on", () => {
    const m = memory();
    m.record(docOf([["a:1", box()]]), 5_000);
    const [late] = m.record(docOf([["a:1", box({ x: 9 })]]), 4_000);
    expect(late?.value.at).toBe(5_001);
  });
  it("a change too large for one entry is carried by hidden entries, and is still one moment", () => {
    const m = memory();
    const big = docOf(Array.from({ length: 60 }, (_, i) => [`a:${i + 1}`, box({ x: i, text: "x".repeat(200) })] as [string, Shape]));
    const made = m.record(big, 1_000, { entryBytes: 4_096 });
    expect(made.length).toBeGreaterThan(1);
    for (const e of made) expect(momentBytes(e.value)).toBeLessThanOrEqual(4_096);
    expect(made.slice(0, -1).every((e) => e.value.hidden !== undefined)).toBe(true);
    const t = m.read();
    expect(t.moments).toHaveLength(1);
    expect(same(t.docAt(need(t.moments[0]).id), big)).toBe(true);
  });
  it("leaves room below the portal's caps", () => {
    const t = memory().read();
    expect(hasRoom(t, 100, 1, { bytes: 100, entries: 1 })).toBe(true);
    expect(hasRoom(t, 101, 1, { bytes: 100, entries: 1 })).toBe(false);
    expect(hasRoom(t, 1, 2, { bytes: 100, entries: 1 })).toBe(false);
  });
});

describe("what an entry may hold", () => {
  const ok: Moment = { v: 1, at: 1, by: ["Asha"], base: null, set: { "a:1": box() }, del: [] };
  const id = momentId(1, "t", 0), other = momentId(2, "t", 1);
  it("accepts a well-formed moment", () => {
    expect(validMoment(id, ok)).toBeNull();
    expect(validMoment(id, { ...ok, base: other, hidden: 5, note: "before-restore", del: ["a:2"] })).toBeNull();
  });
  it.each<[string, string, unknown]>([
    ["an id that is not a moment's", "nope", ok],
    ["a value that is not an object", id, [ok]],
    ["an unknown field", id, { ...ok, extra: 1 }],
    ["an unknown version", id, { ...ok, v: 2 }],
    ["a time that is not one", id, { ...ok, at: -1 }],
    ["names that are not names", id, { ...ok, by: [7] }],
    ["too many names", id, { ...ok, by: Array.from({ length: 9 }, (_, i) => `n${i}`) }],
    ["itself as its base", id, { ...ok, base: id }],
    ["a base that is not a moment", id, { ...ok, base: "a:1" }],
    ["an unknown note", id, { ...ok, note: "x" }],
    ["a shape the board would refuse", id, { ...ok, set: { "a:1": { ...box(), w: -1 } } }],
    ["a shape under an id that is not one", id, { ...ok, set: { nope: box() } }],
    ["a deleted id that is not one", id, { ...ok, del: ["nope"] }],
    ["a shape deleted twice", id, { ...ok, del: ["a:2", "a:2"] }],
    ["a shape both set and deleted", id, { ...ok, del: ["a:1"] }],
  ])("refuses %s", (_what, key, value) => {
    expect(validMoment(key, value)).toBeTruthy();
  });
  it("a timeline skips malformed entries and those whose base is missing, and keeps the rest", () => {
    const lost = momentId(9, "t", 9), orphan = momentId(3, "t", 2), child = momentId(4, "t", 3);
    const t = readTimeline([
      { id, value: ok, seq: 1 },
      { id: other, value: { ...ok, v: 7 }, seq: 1 },
      { id: orphan, value: { ...ok, base: lost, at: 3 }, seq: 1 },
      { id: child, value: { ...ok, base: orphan, at: 4 }, seq: 1 },
    ]);
    expect(t.moments.map((m) => m.id)).toEqual([id]);
    expect([...t.broken].sort()).toEqual([orphan, child].sort());
    expect(t.docAt(orphan)).toBeNull();
    expect(t.entries.has(other)).toBe(false);
  });
  it("a chain that loops is broken, not followed forever", () => {
    const a = momentId(1, "t", 0), b = momentId(2, "t", 1);
    const t = readTimeline([{ id: a, value: { ...ok, base: b } }, { id: b, value: { ...ok, base: a } }]);
    expect(t.moments).toEqual([]);
    expect([...t.broken].sort()).toEqual([a, b].sort());
  });
});

describe("thinning", () => {
  const limits = (o: Partial<HistoryLimits>): HistoryLimits => ({ ...HISTORY_LIMITS, ...o });
  /** `count` moments a minute apart, each moving one shape and adding another. */
  const fill = (m: ReturnType<typeof memory>, count: number, text = "") => {
    const docs: Doc[] = [];
    let doc: Doc = new Map();
    for (let i = 0; i < count; i++) {
      const next = new Map(doc);
      next.set(sid(`a:${i + 1}`), box({ x: i * 10, ...(text ? { text } : {}) }));
      if (i > 0) next.set(sid("a:1"), box({ y: i, ...(text ? { text } : {}) }));
      doc = next;
      docs.push(doc);
      m.record(doc, 60_000 * (i + 1));
    }
    return docs;
  };
  const boards = (t: Timeline) => new Map(t.moments.map((x) => [x.at, t.docAt(x.id)]));

  it("does nothing while the room is inside its limits", () => {
    const m = memory();
    fill(m, 5);
    expect(thinStep(m.read(), 1e7, HISTORY_LIMITS, m.id)).toBeNull();
  });
  it("past the moment cap, moments go until it holds: the newest two stay and every kept board is unchanged", () => {
    const m = memory();
    const docs = fill(m, 12);
    const before = boards(m.read());
    m.thin(limits({ moments: 5 }), 60_000 * 13);
    const t = m.read();
    expect(t.moments).toHaveLength(5);
    expect(t.moments.slice(-2).map((x) => x.at)).toEqual([60_000 * 11, 60_000 * 12]);
    for (const x of t.moments) expect(same(t.docAt(x.id), need(before.get(x.at)))).toBe(true);
    expect(same(t.docAt(need(t.moments[4]).id), need(docs[11]))).toBe(true);
    // Nothing is left behind: every entry is a moment again once the hidden ones have folded in or gone.
    expect(t.entries.size).toBe(5);
    expect(t.broken).toEqual([]);
  });
  it("keeps recent moments denser than old ones", () => {
    const m = memory();
    fill(m, 40);
    m.thin(limits({ moments: 10 }), 60_000 * 41);
    const at = m.read().moments.map((x) => x.at / 60_000);
    const recent = at.filter((x) => x > 20).length;
    expect(recent).toBeGreaterThan(at.length - recent);
  });
  it("past the byte cap, the oldest go first and what stays reads the same", () => {
    const m = memory();
    fill(m, 20, "y".repeat(400));
    const before = boards(m.read());
    const cap = Math.floor(m.read().bytes / 2);
    m.thin(limits({ bytes: cap }), 60_000 * 21);
    const t = m.read();
    expect(t.bytes).toBeLessThanOrEqual(cap);
    expect(t.moments.length).toBeGreaterThanOrEqual(2);
    expect(t.moments.length).toBeLessThan(20);
    expect(need(t.moments[t.moments.length - 1]).at).toBe(60_000 * 20);
    for (const x of t.moments) expect(same(t.docAt(x.id), need(before.get(x.at)))).toBe(true);
  });
  it("past the entry cap too", () => {
    const m = memory();
    fill(m, 15);
    m.thin(limits({ entries: 6 }), 60_000 * 16);
    expect(m.read().entries.size).toBeLessThanOrEqual(6);
    expect(m.read().moments.length).toBeGreaterThanOrEqual(2);
  });
  it("a hidden entry is kept through its grace, so a moment being written onto it is not cut off", () => {
    const m = memory();
    fill(m, 4);
    const l = limits({ moments: 3 });
    const hide = thinStep(m.read(), 300_000, l, m.id);
    expect(hide).toMatchObject({ kind: "rewrite" });
    if (hide?.kind !== "rewrite") return;
    expect(hide.value.hidden).toBe(300_000);
    expect(need(m.read().entries.get(hide.id)).value.hidden).toBeUndefined();
  });
  it("entries that lead nowhere are dropped only once they are old", () => {
    const lost = momentId(1, "t", 99), orphan = momentId(1_000, "t", 0);
    const value: Moment = { v: 1, at: 1_000, by: [], base: lost, set: {}, del: [] };
    const t = readTimeline([{ id: orphan, value, seq: 1 }]);
    expect(thinStep(t, 1_000 + HISTORY_LIMITS.orphanMs - 1, HISTORY_LIMITS, () => "x")).toBeNull();
    expect(thinStep(t, 1_000 + HISTORY_LIMITS.orphanMs, HISTORY_LIMITS, () => "x")).toEqual({ kind: "drop", ids: [orphan] });
  });
});

describe("what changed", () => {
  it("names the shapes added, changed and removed", () => {
    const from = docOf([["a:1", box()], ["a:2", box({ x: 5 })], ["a:3", box()]]);
    const to = docOf([["a:1", box()], ["a:2", box({ x: 6 })], ["a:4", box()]]);
    const d = diffDocs(from, to);
    expect(d).toEqual({ added: ["a:4"], changed: ["a:2"], removed: ["a:3"] });
    expect(diffText(d)).toBe("1 added, 1 changed, 1 removed");
  });
  it("a shape whose fields are only in another order has not changed", () => {
    const a = box({ text: "hi" }), b = { text: "hi", ...box() } as BoxShape;
    expect(diffDocs(docOf([["a:1", a]]), docOf([["a:1", b]]))).toEqual({ added: [], changed: [], removed: [] });
    expect(diffText(diffDocs(new Map(), new Map()))).toBe("No changes");
  });
});

describe("restoring a moment", () => {
  // A frame in a frame holding a box, a second box outside, and a connector between the two boxes.
  const then = docOf([
    ["a:10", box({ kind: "frame", w: 800, h: 600, parent: { id: "root", pos: "a" } })],
    ["a:11", box({ kind: "frame", w: 400, h: 300, x: 20, y: 20, parent: { id: sid("a:10"), pos: "a" } })],
    ["a:1", box({ x: 10, y: 10, parent: { id: sid("a:11"), pos: "a" }, text: "inside" })],
    ["a:2", box({ x: 1_000, parent: { id: "root", pos: "c" } })],
    ["a:3", line()],
  ]);
  for (const [id, s] of then) it(`fixture ${id} is a shape the board accepts`, () => { expect(validShape(id, s)).toBeNull(); });
  // Since then: the inner frame and its box were deleted with the connector, a box moved and lost nothing, one was added.
  const now = docOf([
    ["a:10", box({ kind: "frame", w: 900, h: 600, parent: { id: "root", pos: "a" } })],
    ["a:2", box({ x: 1_200, fill: "ok", parent: { id: "root", pos: "c" }, text: "new text" })],
    ["a:9", box({ x: 5_000, parent: { id: "root", pos: "e" } })],
  ]);

  it("is one transaction after which the board is the moment, ids and all", () => {
    const ops = restoreOps(now, then);
    const t = transact(now, ops);
    expect(same(t.doc, then)).toBe(true);
    expect(t.applied).toHaveLength(ops.length);
    // Connectors and nested frames find what they name: the ids are the old ones.
    expect(t.doc.get(sid("a:3"))).toMatchObject({ from: { shape: "a:1" }, to: { shape: "a:2" } });
    expect(t.doc.get(sid("a:1"))?.parent.id).toBe("a:11");
    expect(t.doc.get(sid("a:11"))?.parent.id).toBe("a:10");
    expect(t.doc.has(sid("a:9"))).toBe(false);
  });
  it("patches only the fields that differ, and replaces a shape that has a field the old one lacked", () => {
    const ops = restoreOps(now, then);
    expect(ops).toContainEqual({ op: "update", id: "a:10", patch: { w: 800 } });
    // a:2 gained `text` since: no patch can take a field away.
    expect(ops.filter((o) => o.id === "a:2").map((o) => o.op)).toEqual(["delete", "create"]);
    expect("text" in need(transact(now, ops).doc.get(sid("a:2")))).toBe(false);
  });
  it("is nothing at all when the board is already the moment", () => {
    expect(restoreOps(then, new Map(then))).toEqual([]);
  });
  it("undo takes the whole restore back, and redo makes it again", () => {
    const t = transact(now, restoreOps(now, then));
    const h = record(emptyHistory(), t.inverse);
    expect(h.undo).toHaveLength(1);
    const undone = stepHistory(h, t.doc, "undo");
    expect(same(need(undone).doc, now)).toBe(true);
    const redone = stepHistory(need(undone).history, need(undone).doc, "redo");
    expect(same(need(redone).doc, then)).toBe(true);
  });
  it("a moment read back from the room restores as well as the board it was recorded from", () => {
    const m = memory();
    m.record(then, 1_000);
    m.record(now, 2_000);
    const t = m.read(), past = need(t.docAt(need(t.moments[0]).id));
    expect(same(transact(now, restoreOps(now, past)).doc, then)).toBe(true);
  });
});

describe("copying shapes out of a moment", () => {
  it("offers Copy only from a visible moment, not a hidden retained history base", () => {
    const m = memory();
    const first = docOf([["a:1", box()]]);
    const current = docOf([["a:1", box()], ["a:2", box({ x: 300 })]]);
    m.record(first, 1_000);
    m.record(current, 61_000, HISTORY_LIMITS, ["Ben"]);
    const before = m.read();
    const source = need(before.moments[0]).id;
    const latest = need(before.moments[1]).id;
    expect(same(visibleMomentDoc(before, source), first)).toBe(true);
    const hide = thinStep(before, 121_000, { ...HISTORY_LIMITS, moments: 1 }, m.id);
    if (hide?.kind !== "rewrite") throw new Error("expected the retention rule to hide the old moment");
    expect(hide.id).toBe(source);
    m.held.set(hide.id, { value: hide.value, seq: hide.seq + 1 });
    const retired = m.read();
    expect(same(retired.docAt(source), first)).toBe(true); // Still useful internally as a chain base.
    expect(retired.moments.map(moment => moment.id)).toEqual([latest]);
    expect(visibleMomentDoc(retired, source)).toBeNull();
    const copyable = need(visibleMomentDoc(retired, latest));
    expect(same(copyable, current)).toBe(true);
    expect(copyOps(current, copyable, [sid("a:2")], () => sid("b:1")).ids).toEqual([sid("b:1")]);
  });

  const past = docOf([
    ["a:10", box({ kind: "frame", w: 800, h: 600, x: 100, y: 100, parent: { id: "root", pos: "a" } })],
    ["a:1", box({ x: 10, y: 10, parent: { id: sid("a:10"), pos: "a" } })],
    ["a:2", box({ x: 300, y: 10, parent: { id: sid("a:10"), pos: "c" } })],
    ["a:3", line({ parent: { id: sid("a:10"), pos: "e" } })],
    ["a:4", box({ x: 2_000, parent: { id: "root", pos: "c" } })],
    ["a:5", line({ parent: { id: "root", pos: "e" }, from: { shape: sid("a:2"), side: "auto" }, to: { shape: sid("a:4"), side: "auto" } })],
  ]);
  const live = docOf([["a:1", box({ parent: { id: "root", pos: "m" } })]]);
  const ids = () => { let n = 0; return () => sid(`b:${++n}`); };

  it("a picked frame comes with what it holds and the connectors inside it, under new ids, in front", () => {
    const made = copyOps(live, past, [sid("a:10")], ids());
    expect(made.ops).toHaveLength(4);
    expect(made.ids).toHaveLength(1);
    const after = transact(live, made.ops).doc;
    expect(after.size).toBe(5);
    expect(same(new Map([[sid("a:1"), need(after.get(sid("a:1")))]]), live)).toBe(true);
    const frame = after.get(need(made.ids[0])) as BoxShape;
    expect(frame).toMatchObject({ kind: "frame", x: 100, y: 100, parent: { id: "root" } });
    expect(frame.parent.pos > "m").toBe(true);
    const inside = [...after].filter(([, s]) => s.parent.id === made.ids[0]);
    expect(inside).toHaveLength(3);
    const link = need(inside.map(([, s]) => s).find((s): s is Connector => s.kind === "connector"));
    const boxes = inside.filter(([, s]) => s.kind === "rect").map(([id]) => id);
    expect(boxes).toContain((link.from as { shape: ShapeId }).shape);
    expect(boxes).toContain((link.to as { shape: ShapeId }).shape);
    for (const [id, s] of after) expect(validShape(id, s)).toBeNull();
  });
  it("a shape picked out of a frame lands on the root where it stood on the canvas", () => {
    const made = copyOps(live, past, [sid("a:2")], ids());
    expect(made.ops).toHaveLength(1);
    expect(transact(live, made.ops).doc.get(need(made.ids[0]))).toMatchObject({ x: 400, y: 110, parent: { id: "root" } });
  });
  it("a connector never comes with an end left on a shape that stays behind", () => {
    expect(copyOps(live, past, [sid("a:2"), sid("a:5")], ids()).ops).toHaveLength(1);
    expect(copyOps(live, past, [sid("a:2"), sid("a:4")], ids()).ops).toHaveLength(3);
  });
  it("copies nothing for ids the moment does not hold", () => {
    expect(copyOps(live, past, [sid("z:1")], ids())).toEqual({ ops: [], ids: [] });
  });
});
