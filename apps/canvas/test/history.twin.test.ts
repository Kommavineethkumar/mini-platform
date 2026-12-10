// Board history, two recorders at once: both build on the same moment before either hears the other, and the one the
// room took second finds the first (history.ts `twinOf`) so the timeline does not show one board twice.
import { describe, expect, it } from "vitest";
import { momentId, readTimeline, recordEntries, twinOf, type Moment, type MomentId, type Timeline } from "../src/history";
import type { BoxShape, Doc, Shape, ShapeId } from "../src/model";

const box = (o: Partial<BoxShape> = {}): BoxShape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });
const docOf = (entries: [string, Shape][]): Doc => new Map(entries as [ShapeId, Shape][]);
const ONE = docOf([["a:1", box()]]), TWO = docOf([["a:1", box()], ["a:2", box({ x: 200 })]]);

/** A history room in memory, numbering writes the way the real one does: one count for the whole room. */
function memory() {
  const held = new Map<string, { value: Moment; seq: number }>();
  let head = 0;
  const read = (): Timeline => readTimeline([...held].map(([k, e]) => ({ id: k, value: e.value, seq: e.seq })));
  return {
    read,
    /** What `client` would write for `doc`, having last read `seen`; nothing is stored yet. */
    plan: (seen: Timeline, doc: Doc, client: string, at = 1_000) => {
      let n = 0;
      return recordEntries(seen, doc, { at, by: [client], id: () => momentId(at, client, n++), limits: { entryBytes: 64 * 1024 } });
    },
    /** Stores planned entries in order; the last one's id is the moment. */
    put: (made: { id: MomentId; value: Moment }[]): MomentId => {
      for (const e of made) held.set(e.id, { value: e.value, seq: ++head });
      const last = made[made.length - 1];
      if (!last) throw new Error("nothing was planned");
      return last.id;
    },
    hide: (id: MomentId) => {
      const e = held.get(id);
      if (e) held.set(id, { value: { ...e.value, hidden: 1 }, seq: ++head });
    },
  };
}

describe("two recorders at the same moment", () => {
  it("the one written second finds the first, and the first finds nothing", () => {
    const m = memory();
    m.put(m.plan(m.read(), ONE, "a"));
    const seen = m.read();
    const a = m.plan(seen, TWO, "a", 2_000), b = m.plan(seen, TWO, "b", 2_000);
    const first = m.put(a), second = m.put(b);
    expect(m.read().moments).toHaveLength(3);
    expect(twinOf(m.read(), second)).toBe(first);
    expect(twinOf(m.read(), first)).toBeNull();
  });
  it("finds the twin on an empty history too", () => {
    const m = memory();
    const seen = m.read();
    const first = m.put(m.plan(seen, ONE, "a")), second = m.put(m.plan(seen, ONE, "b"));
    expect(twinOf(m.read(), second)).toBe(first);
  });
  it("leaves alone two moments on the same base that hold different boards", () => {
    const m = memory();
    m.put(m.plan(m.read(), ONE, "a"));
    const seen = m.read();
    m.put(m.plan(seen, TWO, "a", 2_000));
    const second = m.put(m.plan(seen, docOf([["a:1", box({ x: 50 })]]), "b", 2_000));
    expect(twinOf(m.read(), second)).toBeNull();
  });
  it("leaves alone a later moment that holds the same board as an earlier one it was built on", () => {
    const m = memory();
    m.put(m.plan(m.read(), ONE, "a"));
    m.put(m.plan(m.read(), TWO, "a", 2_000));
    const back = m.put(m.plan(m.read(), ONE, "a", 3_000));
    expect(twinOf(m.read(), back)).toBeNull();
  });
  it("does not count a moment already taken off the timeline", () => {
    const m = memory();
    const seen = m.read();
    const first = m.put(m.plan(seen, ONE, "a")), second = m.put(m.plan(seen, ONE, "b"));
    m.hide(first);
    expect(twinOf(m.read(), second)).toBeNull();
  });
  it("answers null for an id the room does not hold", () => {
    expect(twinOf(memory().read(), "nope" as MomentId)).toBeNull();
  });
});
