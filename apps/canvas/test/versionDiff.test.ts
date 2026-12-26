// Named versions, what is different between two versions, and putting back only what somebody chose.
import { describe, expect, it } from "vitest";
import { drawChanges } from "../src/changeDraw";
import { momentCheck, momentId, readTimeline, recordEntries, storedMoment, thinStep, validMoment, HISTORY_LIMITS, type HistoryEntry, type Moment } from "../src/history";
import { validShape, type BoxShape, type Connector, type Doc, type Shape, type ShapeId } from "../src/model";
import { boardWith, differs, putBackOps } from "../src/putBack";
import { SAVED_LIMITS, cleanName, savedEntries, savedRoomName, withSaved } from "../src/savedVersions";
import { Layout } from "../src/spatial";
import { countChanges, countWords, shortName, versionChanges } from "../src/versionDiff";

const id = (n: number) => `s1:${n}` as ShapeId;
const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 60, rot: 0, fill: "neutral", stroke: "neutral", ...o });
const frame = (o: Partial<BoxShape> = {}): BoxShape => box({ kind: "frame", w: 400, h: 300, ...o });
const line = (a: ShapeId, b: ShapeId, o: Partial<Connector> = {}): Connector => ({ kind: "connector", parent: { id: "root", pos: "z" }, from: { shape: a, side: "auto" }, to: { shape: b, side: "auto" }, route: "straight", fromHead: "none", toHead: "arrow", stroke: "neutral", ...o });
const docOf = (o: Record<number, Shape>): Doc => new Map(Object.entries(o).map(([n, s]) => [id(Number(n)), s]));

/** Ops carried out as the board does, so what comes out is what people would see. */
const applied = (doc: Doc, ops: ReturnType<typeof putBackOps>): Doc => {
  const out = new Map(doc);
  for (const op of ops) {
    if (op.op === "delete") out.delete(op.id);
    else if (op.op === "create") out.set(op.id, op.shape);
    else if (op.op === "update") out.set(op.id, { ...(out.get(op.id) as Shape), ...op.patch } as Shape);
  }
  return out;
};

describe("what is different between two versions", () => {
  it("tells a move from a change, and says what changed", () => {
    const from = docOf({ 1: box(), 2: box({ text: "Old plan" }), 3: box(), 4: box({ text: "Gone" }), 5: box() });
    const to = docOf({ 1: box({ x: 300 }), 2: box({ text: "New plan" }), 3: box({ w: 200, x: -50, fill: "ok" }), 5: box({ parent: { id: "root", pos: "W" } }), 6: box({ text: "Fresh" }) });
    const c = new Map(versionChanges(from, to).map((x) => [x.id, x]));
    expect(c.get(id(1))).toMatchObject({ kind: "moved", about: "" });
    expect(c.get(id(2))).toMatchObject({ kind: "changed", about: "“Old plan” became “New plan”" });
    // A resize from the left moves the corner too, and is a resize all the same.
    expect(c.get(id(3))?.about).toBe("Size, colour");
    expect(c.get(id(4))).toMatchObject({ kind: "removed" });
    expect(c.get(id(5))).toMatchObject({ kind: "changed", about: "Order" });
    expect(c.get(id(6))).toMatchObject({ kind: "added" });
    expect(shortName(c.get(id(6)) as never)).toBe("Fresh");
    expect(countWords(countChanges(from, to))).toBe("1 added, 1 moved, 3 changed, 1 removed");
    expect(versionChanges(to, to)).toEqual([]);
  });
  it("says when words have a new style, once, and only when that is what changed", () => {
    const was = box({ text: "Plan it" }), about = (now: BoxShape, before = was) => versionChanges(docOf({ 1: before }), docOf({ 1: now }))[0]?.about;
    expect(about(box({ text: "Plan it", textMarks: ["all", "b"], textAlign: "left", textFont: "serif" }))).toBe("Text style");
    expect(about(box({ text: "Plan it now", textMarks: ["words", "Plan it now", [0, 4, "b"]] }), box({ text: "Plan it", textMarks: ["words", "Plan it", [0, 4, "b"]] }))).toBe("“Plan it” became “Plan it now”");
  });
  it("moving a frame is one move, not one for each thing in it", () => {
    const held = box({ parent: { id: id(1), pos: "V" }, x: 20, y: 20 });
    expect(versionChanges(docOf({ 1: frame(), 2: held }), docOf({ 1: frame({ x: 900 }), 2: held })).map((c) => [c.id, c.kind])).toEqual([[id(1), "moved"]]);
  });
  it("marks without a canvas to copy to, and with nothing to mark, draw nothing and do not fail", () => {
    const calls: string[] = [], g = new Proxy({}, { get: (_t, k) => (...a: unknown[]) => { calls.push(String(k)); return a.length; }, set: () => true }) as unknown as CanvasRenderingContext2D;
    const l = new Layout(docOf({ 1: box() }));
    drawChanges(g, { stage: l, other: l, stageIsNewer: true, changes: [], hidden: new Set(), lit: null, picked: new Set() }, { x: 0, y: 0, zoom: 1 }, { w: 100, h: 100, dpr: 1 }, {} as never);
    expect(calls).toEqual([]);
  });
});

describe("putting back only what was chosen", () => {
  const past = docOf({ 1: frame(), 2: box({ parent: { id: id(1), pos: "V" }, x: 20, y: 30, text: "In the frame" }), 3: box({ x: 600, text: "Loose" }), 4: box({ x: 900 }), 5: line(id(3), id(4)) });
  it("brings back what went, sets back what changed, and leaves the rest as it is now", () => {
    const live = new Map(past); live.delete(id(3)); live.delete(id(5)); live.set(id(4), box({ x: 950, fill: "ok" })); live.set(id(7), box({ y: 800 }));
    const next = applied(live, putBackOps(live, past, [id(3)]));
    expect(next.get(id(3))).toEqual(past.get(id(3)));
    expect(next.get(id(4))).toEqual(live.get(id(4)));
    expect(next.has(id(7))).toBe(true);
    expect(next.has(id(5))).toBe(false);
    expect(applied(live, putBackOps(live, past, [id(4)])).get(id(4))).toEqual(past.get(id(4)));
  });
  it("a frame comes back with what it held", () => {
    const live = new Map(past); live.delete(id(1)); live.delete(id(2));
    const next = boardWith(live, past, [id(1)]);
    expect(next.get(id(2))).toEqual(past.get(id(2)));
  });
  it("something from a frame that is gone stands on the board where it was seen", () => {
    const there = docOf({ 1: frame({ x: 1000, y: 500 }), 2: box({ parent: { id: id(1), pos: "V" }, x: 20, y: 30 }) }), next = boardWith(new Map(), there, [id(2)]);
    expect(next.get(id(2))).toMatchObject({ parent: { id: "root" }, x: 1020, y: 530 });
    expect(next.has(id(1))).toBe(false);
  });
  it("something added since goes, and what it took in stays where it was before", () => {
    const live = docOf({ 1: box({ x: 40, y: 40, parent: { id: id(9), pos: "V" } }), 9: frame({ x: 500 }), 10: box({ parent: { id: id(9), pos: "W" } }) });
    const before = docOf({ 1: box({ x: 5 }) }), next = boardWith(live, before, [id(9)]);
    expect([...next.keys()]).toEqual([id(1)]);
    expect(next.get(id(1))).toEqual(before.get(id(1)));
  });
  it("a line never holds on to something that is not there", () => {
    const next = boardWith(new Map([[id(4), box({ x: 900 })]]), past, [id(5)]), l = next.get(id(5)) as Connector;
    expect("shape" in l.from).toBe(false);
    expect(l.to).toMatchObject({ shape: id(4) });
    for (const [k, s] of next) expect(validShape(k, s)).toBeNull();
    // Taking away both ends of a line drawn since takes the line, as deleting them does.
    const live = docOf({ 1: box(), 2: box({ x: 400 }), 3: line(id(1), id(2)) });
    expect(boardWith(live, new Map(), [id(1), id(2)]).size).toBe(0);
  });
  it("what is already as it was needs nothing", () => {
    expect(differs(past, past, [...past.keys()])).toEqual([]);
    expect(putBackOps(past, past, [...past.keys()])).toEqual([]);
  });
});

describe("named versions", () => {
  const room = () => {
    const held = new Map<string, Moment>(); let n = 0;
    return { held, id: () => momentId(5_000 + n, "t", n++), put: (rows: { id: string; value: Moment }[]) => { for (const r of rows) held.set(r.id, r.value); }, read: () => readTimeline([...held].map(([k, value]): HistoryEntry => ({ id: k, value, seq: 1 }))) };
  };
  const one = docOf({ 1: box(), 2: box({ x: 200 }) }), two = docOf({ 1: box(), 2: box({ x: 300 }), 3: box({ y: 200 }) });
  const setup = () => {
    const h = room(), s = room();
    h.put(recordEntries(h.read(), one, { at: 1_000, by: ["Asha"], id: h.id, limits: HISTORY_LIMITS }));
    h.put(recordEntries(h.read(), two, { at: 2_000, by: ["Ben"], id: h.id, limits: HISTORY_LIMITS }));
    const first = h.read().moments[0]?.id ?? "";
    s.put(savedEntries(s.read(), one, { name: "  Kick\noff ", at: 1_000, by: ["Asha"], of: first, saved: { by: "Asha", at: 9 }, id: s.id }));
    return { h, s, first };
  };
  it("a name shows on its version, and the version outlives the history that made it", () => {
    const { h, s, first } = setup();
    expect(withSaved(h.read(), s.read()).moments.map((m) => m.name)).toEqual(["Kick off", undefined]);
    // The history thins the moment away: the named version stands in its place, whole.
    const gone = h.held.get(first); if (gone) h.held.set(first, { ...gone, hidden: 5 });
    const t = withSaved(h.read(), s.read()), kept = t.moments[0];
    expect(t.moments).toHaveLength(2);
    expect(kept).toMatchObject({ name: "Kick off", at: 1_000, by: ["Asha"] });
    expect(kept && t.docAt(kept.id)).toEqual(one);
  });
  it("without names the timeline is the history's own", () => { const { h } = setup(); const t = h.read(); expect(withSaved(t, readTimeline([]))).toBe(t); });
  it("a version named later is written on top of the nearest one, and reads back exactly", () => {
    const { s } = setup(), many = new Map<ShapeId, Shape>(Array.from({ length: 40 }, (_, i) => [id(i + 1), box({ x: i * 120 })]));
    s.put(savedEntries(s.read(), many, { name: "Many", at: 3_000, by: [], saved: { by: "", at: 1 }, id: s.id }));
    const next = new Map(many); next.set(id(1), box({ fill: "ok" }));
    const made = savedEntries(s.read(), next, { name: "One more", at: 3_100, by: [], saved: { by: "", at: 1 }, id: s.id });
    expect(made).toHaveLength(1);
    expect(made[0]?.value.base).not.toBeNull();
    s.put(made);
    expect(s.read().docAt(made[0]?.id ?? "")).toEqual(next);
  });
  it("a name taken off is dropped later, never one that is kept", () => {
    const { s } = setup(), only = s.read().moments[0]?.id ?? "", e = s.held.get(only) as Moment;
    expect(thinStep(s.read(), 10 ** 12, SAVED_LIMITS, s.id)).toBeNull();
    s.held.set(only, { ...e, hidden: 100 });
    expect(withSaved(readTimeline([]), s.read()).moments).toEqual([]);
    expect(thinStep(s.read(), 200, SAVED_LIMITS, s.id)).toBeNull();
    expect(thinStep(s.read(), 100 + SAVED_LIMITS.graceMs, SAVED_LIMITS, s.id)).toEqual({ kind: "drop", ids: [only] });
  });
  it("checks what the room holds", () => {
    const { s } = setup(), [k, v] = [...s.held][0] as [string, Moment];
    expect(validMoment(k, v)).toBeNull();
    expect(storedMoment(k, v)).toBeNull();
    expect(momentCheck(validShape)(k, { ...v, name: " " })).toMatch(/a name is/);
    expect(momentCheck(validShape)(k, { ...v, saved: { by: 4, at: 1 } })).toMatch(/saved is/);
    expect(cleanName(`${"x".repeat(200)}`)).toHaveLength(80);
  });
  it("has a room for each board, inside what a room's name may be", () => {
    expect(savedRoomName(null)).toBe("canvas-saved");
    expect(savedRoomName("canvas.copy.abc123")).toBe("canvas.saved.abc123");
    expect(savedRoomName("elsewhere")).toBeNull();
    const team = `canvas.team.${crypto.randomUUID()}`;
    expect(savedRoomName(team)).toMatch(/^canvas-saved\.team\.[a-z0-9-]{36}$/);
    expect(savedRoomName(team)?.length).toBeLessThanOrEqual(64);
  });
});
