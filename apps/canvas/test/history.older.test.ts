// Board history shared with a teammate whose build is older: it cannot read a moment holding a shape with a field it
// does not know (olderBuild.ts is that build's validator, kept as it was). What it cannot read it must leave alone,
// however old, so the newer build still finds its history whole.
import { describe, expect, it } from "vitest";
import { HISTORY_LIMITS, hasRoom, momentId, readTimeline, recordEntries, storedMoment, thinStep, validMoment, type HistoryLimits, type Moment } from "../src/history";
import type { BoxShape, Connector, Doc, Shape, ShapeId } from "../src/model";
import { olderValidMoment, olderValidShape } from "./olderBuild";

const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const dashed: Connector = {
  kind: "connector", parent: { id: "root", pos: "k" }, from: { shape: "a:1" as ShapeId, side: "auto" }, to: { shape: "a:2" as ShapeId, side: "auto" },
  route: "elbow", fromHead: "none", toHead: "arrow", stroke: "accent", line: "dashed",
};
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
const DAY = 24 * 3_600_000;

type Raw = { id: string; value: unknown; seq: number };

/** A history room as the portal holds it, written by the build of today and thinned by whichever build is asked. */
function room() {
  const held = new Map<string, { value: unknown; seq: number }>();
  let n = 0;
  const id = () => momentId(1_000 + n, "t", n++);
  const raw = (): Raw[] => [...held].map(([k, e]) => ({ id: k, value: e.value, seq: e.seq }));
  const put = (k: string, value: unknown, seq: number) => {
    if ((held.get(k)?.seq ?? 0) !== seq) throw new Error(`stale write of ${k}`);
    held.set(k, { value, seq: seq + 1 });
  };
  return {
    held, raw, put, id,
    record(doc: Doc, at: number) {
      const made = recordEntries(readTimeline(raw()), doc, { at, by: ["Asha"], id, limits: HISTORY_LIMITS });
      for (const e of made) put(e.id, e.value, 0);
      return made[made.length - 1]?.id ?? "";
    },
    /** Thin as the build with this validator would, until it has nothing left to do; time moves on between steps. */
    thin(valid: typeof validMoment, limits: HistoryLimits, from: number) {
      const touched: string[] = [];
      let now = from;
      for (let steps = 0; steps < 500; steps++) {
        const step = thinStep(readTimeline(raw(), valid), now, limits, id);
        if (!step) {
          if (now > from + 400 * DAY) break;
          now += 40 * DAY;
          continue;
        }
        if (step.kind === "drop") for (const d of step.ids) { touched.push(d); held.delete(d); }
        else {
          if (step.kind === "rebase") for (const c of step.carries) put(c.id, c.value, 0);
          touched.push(step.id);
          put(step.id, step.value, step.seq);
        }
      }
      return touched;
    },
  };
}

const tight: HistoryLimits = { ...HISTORY_LIMITS, moments: 1, entries: 1, bytes: 1 };

/** Three moments: two boxes; then a dashed connector between them; then a third box. */
function styled() {
  const r = room();
  const one = docOf([["a:1", box()], ["a:2", box({ x: 300 })]]);
  const two = docOf([...one, ["a:3", dashed]]);
  const three = docOf([...two, ["a:4", box({ y: 300 })]]);
  const plain = r.record(one, 1_000), line = r.record(two, 2_000), after = r.record(three, 3_000);
  return { r, plain, line, after, three };
}

describe("the older build's validator", () => {
  it("refuses a connector with a line style, and so the moment that holds one", () => {
    const { line: _line, ...bare } = dashed;
    expect(olderValidShape("a:3", bare)).toBeNull();
    expect(olderValidShape("a:3", dashed)).toBe("a connector has no line");
    const { r, plain, line } = styled();
    expect(olderValidMoment(plain, r.held.get(plain)?.value)).toBeNull();
    expect(olderValidMoment(line, r.held.get(line)?.value)).toMatch(/a connector has no line/);
    expect(validMoment(line, r.held.get(line)?.value)).toBeNull();
  });
  it("keeps a frame that clips, as it keeps any box field it does not know, so that moment stays readable", () => {
    // olderValidShape checks a box shape's known fields and stops at `return null`; only a connector's keys are listed.
    const clipping = box({ kind: "frame", fill: "none", clip: true });
    expect(olderValidShape("a:1", clipping)).toBeNull();
    // A connector has no clip in either build: the older one refuses any key it does not list.
    const { line: _line, ...bare } = dashed;
    expect(olderValidShape("a:3", { ...bare, clip: true })).toBe("a connector has no clip");
    const r = room();
    const held = r.record(docOf([["a:1", clipping], ["a:2", box({ x: 300 })]]), 1_000);
    expect(olderValidMoment(held, r.held.get(held)?.value)).toBeNull();
    expect(validMoment(held, r.held.get(held)?.value)).toBeNull();
    expect(readTimeline(r.raw(), olderValidMoment).moments).toHaveLength(1);
  });
});

describe("a moment holding a kind neither build knows", () => {
  it("is readable by this build; the frozen older validator still refuses it", () => {
    const opaque = { kind: "sparkle", parent: { id: "root", pos: "X" }, x: 1, glow: [1, 2] } as unknown as Shape;
    expect(olderValidShape("a:2", opaque)).toBe("unknown shape kind");
    const r = room();
    const held = r.record(docOf([["a:1", box()], ["a:2", opaque]]), 1_000);
    expect(validMoment(held, r.held.get(held)?.value)).toBeNull();
    expect(olderValidMoment(held, r.held.get(held)?.value)).toMatch(/unknown shape kind/);
    const read = readTimeline(r.raw(), validMoment);
    expect(read.moments).toHaveLength(1);
    expect(read.docAt(held as never)?.get("a:2" as ShapeId)).toEqual(opaque);
    // What the older build cannot read it leaves alone, so this build still finds the moment whole.
    expect(readTimeline(r.raw(), olderValidMoment).moments).toHaveLength(0);
  });
});

describe("history a build cannot read", () => {
  it("is neither a moment nor broken: unread, and what is built on it is held", () => {
    const { r, plain, line, after } = styled();
    const t = readTimeline(r.raw(), olderValidMoment);
    expect(t.moments.map((m) => m.id)).toEqual([plain]);
    expect([...t.unread.keys()]).toEqual([line]);
    expect(t.unread.get(line)?.base).toBe(plain);
    expect(t.held).toEqual([after]);
    expect(t.broken).toEqual([]);
    expect(t.docAt(after)).toBeNull();
    expect(t.dependents.get(plain)).toEqual([line]);
  });

  it("is never deleted or rewritten, however old and however far the room is over its limits", () => {
    const { r, plain, line, after, three } = styled();
    const before = JSON.stringify(r.raw());
    expect(r.thin(olderValidMoment, tight, 4_000)).toEqual([]);
    expect(r.thin(olderValidMoment, HISTORY_LIMITS, 4_000 + 800 * DAY)).toEqual([]);
    expect(JSON.stringify(r.raw())).toBe(before);
    // The build that wrote it finds every moment where it left it.
    const t = readTimeline(r.raw());
    expect(t.moments.map((m) => m.id)).toEqual([plain, line, after]);
    expect(t.docAt(after)).toEqual(three);
  });

  it("keeps what it is built on, hidden and long past its grace", () => {
    const { r, plain, line, after } = styled();
    const base = r.held.get(plain);
    r.put(plain, { ...(base?.value as Moment), hidden: 5_000 }, base?.seq ?? 0);
    const t = readTimeline(r.raw(), olderValidMoment);
    expect(thinStep(t, 5_000 + 800 * DAY, tight, r.id)).toBeNull();
    expect(readTimeline(r.raw()).moments.map((m) => m.id)).toEqual([line, after]);
  });

  it("does not drop a hidden leaf whose newer base the older teammate cannot read", () => {
    const { r, after, three } = styled();
    const leaf = r.held.get(after);
    r.put(after, { ...(leaf?.value as Moment), hidden: 5_000 }, leaf?.seq ?? 0);
    const before = r.raw();
    const old = readTimeline(before, olderValidMoment);
    expect(old.held).toEqual([after]);
    expect(readTimeline(before).docAt(after)).toEqual(three);
    const now = 5_000 + HISTORY_LIMITS.graceMs;
    expect(thinStep(old, now, HISTORY_LIMITS, r.id)).toBeNull();
    // Only the build that can read the full chain may collect an expired hidden leaf.
    expect(thinStep(readTimeline(before), now, HISTORY_LIMITS, r.id)).toEqual({ kind: "drop", ids: [after] });
  });

  it("still lets the older build thin the moments it can read, under and beside it", () => {
    const { r, line, after } = styled();
    const four = docOf([["b:1", box()]]);
    const own = r.record(four, 9_000);     // built on `after`: held
    // A chain of its own, all of it readable.
    const lone = momentId(500, "u", 1), next = momentId(600, "u", 2), last = momentId(700, "u", 3);
    const m = (base: string | null, at: number, k: string): Moment => ({ v: 1, at, by: ["Bo"], base, set: { [k]: box() }, del: [] });
    r.put(lone, m(null, 500, "c:1"), 0); r.put(next, m(lone, 600, "c:2"), 0); r.put(last, m(next, 700, "c:3"), 0);
    const touched = r.thin(olderValidMoment, { ...HISTORY_LIMITS, moments: 2 }, 10_000);
    expect(touched.length).toBeGreaterThan(0);
    for (const id of [line, after, own]) expect(touched).not.toContain(id);
    const t = readTimeline(r.raw());
    expect(t.broken).toEqual([]);
    for (const id of [line, after, own]) expect(t.docAt(id)).not.toBeNull();
  });

  it("an entry whose base is not in the room at all is still broken, and goes once it is old", () => {
    const { r, plain } = styled();
    const lost = momentId(9, "t", 99), orphan = momentId(8_000, "t", 98);
    r.put(orphan, { v: 1, at: 8_000, by: [], base: lost, set: {}, del: [] } satisfies Moment, 0);
    const t = readTimeline(r.raw(), olderValidMoment);
    expect(t.broken).toEqual([orphan]);
    expect(thinStep(t, 8_000 + HISTORY_LIMITS.orphanMs, HISTORY_LIMITS, r.id)).toEqual({ kind: "drop", ids: [orphan] });
    expect(r.held.has(plain)).toBe(true);
  });

  it("counts toward the portal's caps, so nothing is written that would be refused", () => {
    const { r } = styled();
    const all = readTimeline(r.raw()), some = readTimeline(r.raw(), olderValidMoment);
    expect(some.stored.entries).toBe(3);
    expect(some.stored.bytes).toBe(all.bytes);
    expect(some.bytes).toBeLessThan(all.bytes);
    expect(hasRoom(some, 0, 1, { bytes: 1e9, entries: 3 })).toBe(false);
    expect(hasRoom(some, 1, 0, { bytes: all.bytes, entries: 9 })).toBe(false);
    expect(hasRoom(some, 0, 1, { bytes: 1e9, entries: 4 })).toBe(true);
  });

  it("reads the base only when it is one: anything else pins nothing and is left where it is", () => {
    const { r, plain } = styled();
    const odd = momentId(7_000, "t", 97);
    r.put(odd, { v: 9, base: 42, what: "ever" }, 0);
    const t = readTimeline(r.raw(), olderValidMoment);
    expect(t.unread.get(odd)?.base).toBeUndefined();
    expect(t.dependents.get(plain)?.includes(odd)).toBe(false);
    expect(r.thin(olderValidMoment, tight, 7_000 + 800 * DAY)).toEqual([]);
    expect(r.held.has(odd)).toBe(true);
  });
});

describe("the history room's validator", () => {
  it("lets through what this build cannot read, so the room shows it", () => {
    const { r, line } = styled();
    expect(storedMoment(line, r.held.get(line)?.value)).toBeNull();
    expect(storedMoment(line, { v: 2, base: null, anything: [1, 2] })).toBeNull();
  });
  it.each([
    ["an id that is not a moment's", "nope", {}],
    ["a string", momentId(1, "t", 1), "x"],
    ["a list", momentId(1, "t", 1), []],
    ["null", momentId(1, "t", 1), null],
  ])("refuses %s", (_what, id, value) => {
    expect(storedMoment(id, value)).toBeTruthy();
  });
});
