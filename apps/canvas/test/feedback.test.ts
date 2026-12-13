import { describe, expect, it } from "vitest";
import {
  MAX_COMMENT, newReply, newThread, noteId, resolution, roomHas, tally, threads, validNote, type Note, type ThreadId,
} from "../src/feedback";
import type { ShapeId } from "../src/model";

const ann = { id: "usr_a", name: "Ann" };
const bo = { id: "usr_b", name: "Bo" };
const X = "c1:1" as ShapeId;
const Y = "c1:2" as ShapeId;
const T1 = "t:aaaaaaaaaaaa" as ThreadId;
const T2 = "t:bbbbbbbbbbbb" as ThreadId;

describe("validNote", () => {
  it("accepts a thread, a resolved thread and a reply", () => {
    expect(validNote(T1, newThread(X, ann, "Too tight", 5))).toBeNull();
    expect(validNote(T1, { ...newThread(X, ann, "Too tight", 5), ...resolution(bo, 9) })).toBeNull();
    expect(validNote("r:cccccccccccc", newReply(T1, bo, "Agreed", 6))).toBeNull();
  });

  it("refuses what a malformed or hostile write could hold", () => {
    const t = newThread(X, ann, "Hi", 1);
    expect(validNote("x:aaaaaaaaaaaa", t)).toMatch(/id/);
    expect(validNote("t:short", t)).toMatch(/id/);
    expect(validNote("r:aaaaaaaaaaaa", t)).toMatch(/kind/);
    expect(validNote(T1, null)).toMatch(/not a comment/);
    expect(validNote(T1, [t])).toMatch(/not a comment/);
    expect(validNote(T1, { ...t, frame: "root" })).toMatch(/frame/);
    expect(validNote(T1, { ...t, text: "   " })).toMatch(/empty/);
    expect(validNote(T1, { ...t, text: "x".repeat(MAX_COMMENT + 1) })).toMatch(/longer/);
    expect(validNote(T1, { ...t, text: 3 })).toMatch(/text/);
    expect(validNote(T1, { ...t, author: { id: "", name: "Ann" } })).toMatch(/author/);
    expect(validNote(T1, { ...t, author: "Ann" })).toMatch(/author/);
    expect(validNote(T1, { ...t, created: Number.NaN })).toMatch(/time/);
    expect(validNote(T1, { ...t, resolved: true })).toMatch(/resolution/);
    expect(validNote(T1, { ...t, resolved: { by: ann, at: -1 } })).toMatch(/resolution/);
    expect(validNote("r:cccccccccccc", { ...newReply(T1, bo, "ok", 2), thread: "c1:1" })).toMatch(/thread/);
  });

  it("accepts only a bounded review revision on a reply, without changing legacy replies", () => {
    const id = "r:aaaaaaaa";
    const note = newReply(T1, bo, "Reviewed the exact draft", 6);
    const valid = { version: "v:aaaaaaaa", source: X, target: Y };
    expect(validNote(id, note)).toBeNull();
    expect(validNote(id, { ...note, reviewRevision: valid })).toBeNull();
    for (const reviewRevision of [
      null, { ...valid, version: "v:short" }, { ...valid, version: `v:${"a".repeat(33)}` },
      { ...valid, source: "root" }, { ...valid, target: X }, { ...valid, extra: "not part of the link" },
    ]) expect(validNote(id, { ...note, reviewRevision })).toBe("the review revision is malformed");
    expect(validNote(T1, { ...newThread(X, ann, "Review", 1), reviewRevision: valid })).toBe("the review revision is malformed");
  });

  it("keeps a comment at the limit", () => {
    expect(validNote(T1, newThread(X, ann, "x".repeat(MAX_COMMENT), 1))).toBeNull();
  });
});

describe("threads", () => {
  const entries = (list: [string, Note][]) => list.map(([id, value]) => ({ id, value }));

  it("keeps synced replies in confirmed order even when teammates' clocks disagree", () => {
    const rows = [
      { id: T1, value: newThread(X, ann, "Review", 1), seq: 1 },
      { id: "r:firstreply", value: newReply(T1, bo, "First reply", 500), seq: 2 },
      { id: "r:secondreply", value: newReply(T1, ann, "Reply to the first", 100), seq: 3 },
      { id: "r:localreply", value: newReply(T1, bo, "Still sending", 10), seq: 3.5, pending: true },
    ];
    const read = (entries: typeof rows) => threads(entries, () => true)[0]?.replies.map(r => r.value.text);
    expect(read(rows)).toEqual(["First reply", "Reply to the first", "Still sending"]);
    expect(read([...rows].reverse())).toEqual(read(rows));
  });

  it("groups replies under their thread, oldest first, and drops a reply with no thread", () => {
    const views = threads(entries([
      ["r:r2r2r2r2r2r2", newReply(T1, ann, "second", 30)],
      [T2, newThread(Y, bo, "later", 20)],
      ["r:r1r1r1r1r1r1", newReply(T1, bo, "first", 15)],
      [T1, newThread(X, ann, "earlier", 10)],
      ["r:lostlostlost", newReply("t:nonenonenone", bo, "stray", 12)],
    ]), () => true);
    expect(views.map((v) => v.id)).toEqual([T1, T2]);
    expect(views[0]!.replies.map((r) => r.value.text)).toEqual(["first", "second"]);
    expect(views[1]!.replies).toEqual([]);
  });

  it("marks a thread whose frame is gone, and it comes back with the frame", () => {
    const list = entries([[T1, newThread(X, ann, "a", 1)]]);
    expect(threads(list, () => false)[0]!.orphan).toBe(true);
    expect(threads(list, (id) => id === X)[0]!.orphan).toBe(false);
  });

  it("tallies open and total threads per frame, leaving orphans out", () => {
    const views = threads(entries([
      [T1, newThread(X, ann, "a", 1)],
      [T2, { ...newThread(X, bo, "b", 2), ...resolution(ann, 3) }],
      ["t:cccccccccccc", newThread(Y, bo, "c", 4)],
    ]), (id) => id === X);
    const t = tally(views);
    expect(t.get(X)).toEqual({ open: 1, total: 2 });
    expect(t.has(Y)).toBe(false);
  });
});

describe("ops", () => {
  it("makes fresh, valid ids", () => {
    const a = noteId("t");
    expect(a).toMatch(/^t:[a-z0-9]{16}$/);
    expect(noteId("t")).not.toBe(a);
    expect(noteId("r", (n) => new Uint8Array(n))).toBe(`r:${"a".repeat(16)}`);
  });

  it("resolves and reopens through one field", () => {
    expect(resolution(bo, 7)).toEqual({ resolved: { by: bo, at: 7 } });
    expect(resolution(null, 8)).toEqual({ resolved: null });
  });

  it("trims an over-long name rather than writing an entry the room would refuse", () => {
    const t = newThread(X, { id: "usr_a", name: "n".repeat(500) }, "hi", 1);
    expect(validNote(T1, t)).toBeNull();
  });

  it("knows when the room is full", () => {
    expect(roomHas(1999)).toBe(true);
    expect(roomHas(2000)).toBe(false);
    expect(roomHas(3, 2, 5)).toBe(true);
    expect(roomHas(4, 2, 5)).toBe(false);
  });
});
