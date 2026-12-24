// Which lines leave the index of discussions, and the note of what left (sdk/types/discussionTidy.ts).
import { describe, expect, it } from "vitest";
import type { CoreDoc, CoreEntry } from "@mini/types/coreRoom";
import { LINES_KEEP, LINES_MAX, NONE_OFF, OFF_ID, OFF_MAX, QUIET_MS, TAKE_MAX, TAKE_NEWER, linesToTake, offAfter, offOp, parseOff, takeOps } from "@mini/types/discussionTidy";
import { discussionEntryId } from "@mini/types/itemDiscussion";

const NOW = 1_790_000_000_000, OLD = NOW - QUIET_MS, APP = "dev.mini.notes";
const by = { by: "u_priya", byName: "Priya", at: 5 };
const line = (n: number, over: Record<string, unknown> = {}, at = OLD): CoreEntry => ({
  id: discussionEntryId(APP, `k${n}`), seq: n, by: "u_priya", at,
  value: { v: 1, app: APP, key: `k${n}`, title: `Note ${n}`, conversation: `c${n}`, count: 2, lastSeq: 2, lastAt: 5, lastBy: "u_priya", lastByName: "Priya", resolved: by, ...over },
});
const open = { resolved: undefined };
/** A room of this many: open ones, after what the test is about. The last one was changed just now. */
const room = (total: number, first: CoreEntry[]): CoreEntry[] => [...first, ...Array.from({ length: total - first.length }, (_, i) => line(10_000 + i, open, NOW))];
const keys = (r: CoreEntry[], full = false): string[] => linesToTake(r, full).map((e) => e.key);
const doc = (o: Partial<CoreDoc>): CoreDoc => ({ head: 0, entries: [], gone: [], whole: true, ...o });

describe("which lines leave", () => {
  it("takes nothing until the room is past the mark, then the longest untouched first, down to what is kept", () => {
    const settled = Array.from({ length: 100 }, (_, i) => line(100 - i));
    expect(keys(room(LINES_MAX, settled))).toEqual([]);
    const took = keys(room(LINES_MAX + 1, settled));
    expect(took).toHaveLength(Math.min(TAKE_MAX, LINES_MAX + 1 - LINES_KEEP));
    expect(took.slice(0, 3)).toEqual(["k1", "k2", "k3"]);
    // Never more than one request takes, however far over the room is.
    expect(keys(room(1_990, settled))).toHaveLength(TAKE_MAX);
  });

  it("keeps what is open, handed to somebody, or has a decision, also in a full room", () => {
    const d = { id: "m1", seq: 1, text: "Ship on Friday", by: "u_priya", byName: "Priya", at: 1 };
    const kept = [line(1, open), line(2, { with: { to: "u_leo", toName: "Leo", by: "u_priya", byName: "Priya", at: 1 } }), line(3, { decided: [d] })];
    const goes = [line(4), line(5, { with: null, decided: [] }), line(6, { done: { by: "u_leo", byName: "Leo", from: "u_priya", fromName: "Priya", at: 1 } })];
    for (const full of [false, true]) expect(keys(room(1_900, [...kept, ...goes]), full)).toEqual(["k4", "k5", "k6"]);
  });

  it("keeps a line whose hand-over or decision, or all of it, this Mini cannot read, and one under another item's id", () => {
    const odd = [line(1, { with: { someone: "new shape" } }), line(2, { decided: { a: 1 } }), line(3, { decided: ["x"] }), line(4, { with: "Leo" }), line(5, { v: 2 }), line(6, { title: "" }),
      line(7, { resolved: true }), line(8, { resolved: { by: "bad id with spaces", at: 1 } }), { ...line(9), id: "elsewhere" }, { ...line(10), value: null }, { ...line(11), value: "x" }, { ...line(12), value: [] }];
    for (const full of [false, true]) expect(keys(room(1_900, odd), full)).toEqual([]);
  });

  it("counts what it cannot read: the Portal does too", () => {
    const junk = Array.from({ length: LINES_MAX }, (_, i): CoreEntry => ({ id: `junk${i}`, value: { any: i }, seq: 5000 + i, by: "u_x", at: NOW }));
    expect(linesToTake([line(1), ...junk], false).map((e) => e.key)).toEqual(["k1"]);
  });

  it("goes by the Portal's time, not by what a line says of itself", () => {
    const future = { lastAt: 8e15, resolved: { ...by, at: 8e15 } };
    expect(keys(room(1_900, [line(1, future), line(2, { lastAt: 0 }, OLD + 1), line(3, {}, OLD), line(4, {}, 0), line(5, {}, -1)]))).toEqual(["k1", "k3"]);
  });

  it("lets a few newer ones go when the room is full and has no older ones, never when it only nears that", () => {
    const fresh = Array.from({ length: 30 }, (_, i) => line(i + 1, {}, NOW));
    expect(keys(room(1_999, fresh))).toEqual([]);
    expect(keys(room(2_000, fresh), true)).toEqual(fresh.slice(0, TAKE_NEWER).map((_, i) => `k${i + 1}`));
    expect(keys(room(2_000, [...fresh, line(40)]), true)).toEqual(["k40"]);
    // Full by its size in bytes, with few lines.
    expect(keys([line(1), line(2)], true)).toEqual(["k1", "k2"]);
    expect(keys([], true)).toEqual([]);
  });

  it("takes each only as it was seen, in one request with the note", () => {
    const lines = linesToTake(room(1_900, Array.from({ length: 60 }, (_, i) => line(i + 1))), false);
    const ops = [offOp(NONE_OFF, lines), ...takeOps(lines)];
    expect(ops).toHaveLength(50);
    expect(ops[1]).toEqual({ op: "del", id: lines[0].id, ifSeq: 1 });
  });
});

describe("the note of what left", () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id${i}`, lastSeq: i }));
  const written = (op: ReturnType<typeof offOp>, seq = 9) => parseOff({ value: (op as { value: unknown }).value, seq });

  it("reads back what was written, goes on top of what stood there, and says each item once with the newest seq", () => {
    const one = written(offOp(NONE_OFF, [{ id: "a", lastSeq: 1 }, { id: "b", lastSeq: 2 }]));
    const op = offOp(one, [{ id: "a", lastSeq: 7 }]);
    expect(op).toMatchObject({ op: "set", id: OFF_ID, ifSeq: 9 });
    expect([...written(op).items]).toEqual([["b", 2], ["a", 7]]);
  });

  it("forgets the first to leave when it is long, and always fits in an entry", () => {
    const op = offOp({ seq: 1, items: new Map(ids(OFF_MAX).map((e) => [e.id, e.lastSeq])) }, [{ id: "new", lastSeq: 3 }]), items = written(op).items;
    expect([items.size, items.has("id0"), items.has("id1"), items.get("new")]).toEqual([OFF_MAX, false, true, 3]);
    const longest = offOp(NONE_OFF, Array.from({ length: OFF_MAX }, (_, i) => ({ id: discussionEntryId(APP, String(i)), lastSeq: 1e9 })));
    expect(JSON.stringify((longest as { value: unknown }).value).length).toBeLessThan(64 * 1024);
  });

  it("leaves out what a teammate's Mini wrote wrong", () => {
    for (const value of [null, "x", [], {}, { v: 2, items: [["a", 1]] }, { v: 1, items: { a: 1 } }]) expect(parseOff({ value, seq: 1 }).items.size).toBe(0);
    const items = [["a", 1], ["b", -1], ["c", 1.5], ["d", "1"], ["e"], "f", null, ["__proto__", 1], ["A B", 1], [5, 1], ["g", 2e9], ["h", 0]];
    expect([...parseOff({ value: { v: 1, items }, seq: 1 }).items]).toEqual([["a", 1], ["h", 0]]);
    expect(parseOff({ value: { v: 1, items: ids(OFF_MAX * 3).map((e) => [e.id, e.lastSeq]) }, seq: 1 }).items.size).toBe(OFF_MAX);
  });

  it("never goes back to an older one, and is empty in a room that was started over", () => {
    const at = (seq: number, id: string): CoreEntry => ({ id: OFF_ID, seq, by: "u", at: 1, value: { v: 1, items: [[id, 1]] } });
    const cur = parseOff(at(5, "a"));
    expect(offAfter(cur, 5, doc({ whole: false, head: 6 }))).toBe(cur);
    expect(offAfter(cur, 0, doc({ entries: [at(4, "old")], head: 4 }))).toBe(cur);
    expect([...offAfter(cur, 5, doc({ whole: false, entries: [at(6, "b")], head: 6 })).items.keys()]).toEqual(["b"]);
    expect(offAfter(cur, 5, doc({ head: 1 }))).toBe(NONE_OFF);
    expect([...offAfter(cur, 5, doc({ head: 2, entries: [at(2, "again")] })).items.keys()]).toEqual(["again"]);
    // An event that came while the whole room was read is newer than the answer.
    expect(offAfter(cur, 0, doc({ head: 4 }))).toBe(cur);
  });
});
