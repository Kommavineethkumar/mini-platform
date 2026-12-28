// What the shared records of a built app were before, and what goes back (docs/design/builder-team-data.md).
import { describe, expect, it, vi } from "vitest";
import { recordTimes } from "@mini/types/recordTimes";
import { pastReader, putFields, putValue, rowsOf, teamPast, type PastChange, type PastOf } from "../src/teamPast";

const FIELDS = [{ name: "name", type: "text" }, { name: "stage", type: "text" }, { name: "phone", type: "text" }];
const people = { ben: "Ben", priya: "Priya", asha: "Asha" };
const change = (seq: number, by: keyof typeof people, o: Partial<PastChange> = {}): PastChange => ({
  table: "deals", id: "a", seq, kind: "edit", mine: by === "asha", by: { id: by, name: people[by] }, began: seq * 1000, at: seq * 1000, before: null, after: null, ...o,
});

describe("what goes back", () => {
  const ben = change(2, "ben", { before: { name: "Bo", stage: "New" }, after: { name: "Bo", stage: "Talking", phone: "1" } });
  it("is what nobody changed since, and what someone else did stays unless it is ticked", () => {
    const priya = change(3, "priya", { before: { name: "Bo", stage: "Talking", phone: "1" }, after: { name: "Bo", stage: "Won", phone: "1" } });
    expect(putFields(ben, { name: "Bo", stage: "Won", phone: "1" }, [priya], FIELDS)).toEqual([
      { field: FIELDS[1], now: "Won", was: "New", wider: false, on: false, since: { name: "Priya", mine: false } },
      { field: FIELDS[2], now: "1", was: undefined, wider: false, on: true },
    ]);
  });
  it("tells apart what this change did from what was only different then as well", () => {
    const priya = change(3, "priya", { before: { name: "Bo", stage: "Talking", phone: "1" }, after: { name: "Bo Lind", stage: "Talking", phone: "1" } });
    const [name, stage] = putFields(ben, { name: "Bo Lind", stage: "Talking", phone: "1" }, [priya], FIELDS);
    expect(name).toMatchObject({ wider: true, on: false, since: { name: "Priya" } });
    expect(stage).toMatchObject({ wider: false, on: true });
  });
  it("puts only those fields back, and a field that was not there is gone again", () => {
    expect(putValue({ name: "Bo Lind", stage: "Won", phone: "1", hidden: 4 }, { name: "Bo", stage: "New" }, [{ name: "stage", type: "text" }, { name: "phone", type: "text" }])).toEqual({ name: "Bo Lind", stage: "New", hidden: 4 });
  });
  it("is nothing when the record is as it was already, or was only added", () => {
    expect(putFields(ben, { name: "Bo", stage: "New" }, [], FIELDS)).toEqual([]);
    expect(putFields(change(1, "asha", { kind: "add", after: { name: "Bo" } }), { name: "Bo" }, [], FIELDS)).toEqual([]);
  });
});

describe("a list of changes", () => {
  it("tells many of the same by one person once, and leaves a few, other people and other times apart", () => {
    const gone = (n: number, id: string, by: keyof typeof people = "ben") => change(n, by, { id, kind: "gone", before: { name: id } });
    const five = [9, 8, 7, 6, 5].map((n) => gone(n, `r${n}`));
    expect(rowsOf([...five, gone(4, "x", "priya")])).toEqual([{ all: five }, { one: gone(4, "x", "priya") }]);
    expect(rowsOf(five.slice(0, 3))).toHaveLength(3);
    const late = { ...gone(1, "late"), at: -500_000, began: -500_000 };
    expect(rowsOf([...five, late])).toHaveLength(2);
    // The same record twice is two things that happened to it.
    expect(rowsOf([...five.slice(0, 3), gone(6, "r7")])).toHaveLength(4);
  });

  /** A Portal that gives three at a time. */
  const portal = (rows: PastChange[]) => ({ rows, read: vi.fn(async (q: { table: string; before?: number }) => {
    const all = rows.filter((r) => r.table === q.table && r.seq < (q.before ?? Infinity)).sort((a, b) => b.seq - a.seq), page = all.slice(0, 3);
    return { changes: page, days: 90, ...(all.length > 3 ? { before: page.at(-1)?.seq as number } : {}) };
  }) });
  it("comes in order over two tables, and shows nothing that something newer could still come before", async () => {
    const p = portal([1, 2, 3, 4, 5].map((n) => change(n * 2, "ben", { id: `d${n}` })).concat([1, 2, 3].map((n) => change(n * 2 + 1, "ben", { table: "notes", id: `n${n}` }))));
    const r = pastReader(p, ["deals", "notes"], {});
    await r.further(3);
    expect(r.rows().map((c) => c.seq)).toEqual([10, 8, 7, 6]);
    expect(r.more()).toBe(true);
    await r.further(40);
    expect(r.rows().map((c) => c.seq)).toEqual([10, 8, 7, 6, 5, 4, 3, 2]);
    expect(r.more()).toBe(false);
  });
  it("puts what happens since in front, keeps what was read, and starts again when too much happened", async () => {
    const p = portal([1, 2, 3, 4].map((n) => change(n, "ben", { id: `d${n}` })));
    const r = pastReader(p, ["deals"], {});
    await r.further(10);
    // Ben went on with the last one, and Priya changed another: one change longer, one more.
    p.rows[3] = { ...change(5, "ben", { id: "d4" }), began: 4000 };
    p.rows.push(change(6, "priya", { id: "d1" }));
    await r.fresh();
    expect(r.rows().map((c) => c.seq)).toEqual([6, 5, 3, 2, 1]);
    p.rows.push(...[7, 8, 9].map((n) => change(n, "priya", { id: `p${n}` })));
    await r.fresh();
    expect(r.rows().map((c) => c.seq)).toEqual([9, 8, 7]);
    expect(r.more()).toBe(true);
  });
});

describe("asking the Portal", () => {
  const of = (answer: unknown, o: Partial<PastOf> = {}) => {
    const ask = vi.fn(async (..._: unknown[]) => answer), shown = vi.fn(async (..._: unknown[]) => {});
    return { ask, shown, past: teamPast({ me: () => "asha", nameOf: (id) => (id === "old" ? "Olga" : ""), ask, writable: () => {}, sent: (_t, _id, v) => v, shown, why: (c) => `No: ${c}`, ...o }) };
  };
  it("says who, also of someone who left, and passes over what it does not know", async () => {
    const row = (by: string, kind = "edit") => ({ id: "a", seq: 1, kind, by, began: 1, at: 2, before: { name: "x" } });
    const { past, ask } = of({ days: 30, before: 1, names: { ben: "Ben" }, changes: [row("ben"), row("asha"), row("old"), row("gone"), row("ben", "later-kind"), 4] });
    const page = await past.read({ table: "deals", id: "a", before: 9 });
    expect(page.changes.map((c) => [c.by.name, c.mine])).toEqual([["Ben", false], ["Someone", true], ["Olga", false], ["Someone", false]]);
    expect(page).toMatchObject({ days: 30, before: 1 });
    expect(ask).toHaveBeenCalledWith("GET", "deals", "/past", { id: "a", before: "9" });
  });
  it("tells times on this clock, and puts one back as the moment it was", async () => {
    const was = process.env.TZ;
    process.env.TZ = "Europe/London";
    try {
      const before = { start: "2026-12-29T02:30", "~at:start": "2026-12-29T02:30+05:30" };
      const { past, ask } = of({ applied: [{ i: 0, seq: 3, at: 1 }], changes: [{ id: "a", seq: 2, kind: "edit", by: "ben", before, after: { start: "2026-12-28T09:00" } }] }, { sent: (_t, _id, v) => recordTimes().sent("a", v) });
      const [c] = (await past.read({ table: "deals", id: "a" })).changes;
      expect([c?.before, c?.after]).toEqual([{ start: "2026-12-28T21:00" }, { start: "2026-12-28T09:00" }]);
      await past.putBack("deals", [{ id: "a", value: c?.before ?? {}, base: null }]);
      expect((ask.mock.calls.at(-1)?.[4] as { ops: { value: unknown }[] } | undefined)?.ops[0]?.value).toEqual({ start: "2026-12-28T21:00", "~at:start": "2026-12-28T21:00+00:00" });
    } finally { if (was === undefined) delete process.env.TZ; else process.env.TZ = was; }
  });
  it("puts a removed record back only while it is gone, and one that is there over what the person saw", async () => {
    const { past, ask, shown } = of({ applied: [{ i: 1, seq: 8, at: 1 }], rejected: [{ i: 0, code: "conflict" }] });
    const r = await past.putBack("deals", [{ id: "a", value: { name: "A" }, base: null }, { id: "b", value: { name: "B" }, base: { name: "B2" } }]);
    expect((ask.mock.calls[0]?.[4] as { ops: unknown } | undefined)?.ops).toEqual([
      { op: "set", id: "a", value: { name: "A" }, back: true, ifSeq: 0 },
      { op: "set", id: "b", value: { name: "B" }, back: true, base: { name: "B2" } },
    ]);
    expect(r).toEqual({ done: ["b"], left: ["a"] });
    expect(shown).toHaveBeenCalledWith("deals", [["b", 8]]);
  });
  it("sends many in parts, and says why when nothing may be changed", async () => {
    const all = of(null, { ask: vi.fn(async (_m, _t, _a, _q, body) => ({ applied: (body as { ops: unknown[] }).ops.map((_, i) => ({ i, seq: i + 1 })) })) });
    const puts = Array.from({ length: 120 }, (_, i) => ({ id: `r${i}`, value: {}, base: null }));
    expect((await all.past.putBack("deals", puts)).done).toHaveLength(120);
    await expect(of({ rejected: [{ i: 0, code: "forbidden" }] }).past.putBack("deals", puts.slice(0, 1))).rejects.toThrow("No: forbidden");
    const closed = of({}, { writable: () => { throw new Error("You can look at these records but not change them."); } });
    await expect(closed.past.putBack("deals", puts)).rejects.toThrow("look at these");
    expect(closed.ask).not.toHaveBeenCalled();
  });
});
