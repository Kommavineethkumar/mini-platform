import { describe, expect, it, vi } from "vitest";
import type { ScheduleEvent } from "../src/model";
import { STEP_MS, UNDO_KEPT, UNDO_KEY_MS, UndoStack, addedSaid, backSaid, deletedSaid, movedSaid, blocksBackSaid, leftSaid, takeBack, takeBackAll, type UndoRoom, type Undoable } from "../src/undo";

const at = (hour: number, minute = 0, day = 5) => new Date(2024, 1, day, hour, minute).getTime();
const host = { id: "u1", name: "Rico" };
const ev = (o: Partial<ScheduleEvent> = {}): ScheduleEvent => ({ title: "Planning", kind: "meeting", start: at(10), end: at(11), host, attendees: [], ...o });

/** A room that refuses a stale `ifSeq`, as the real one does. */
function fakeRoom(rows: Record<string, { seq: number; value: ScheduleEvent; pending?: boolean }> = {}): UndoRoom & { rows: typeof rows; update: ReturnType<typeof vi.fn> } {
  let seq = 50;
  return {
    rows,
    get: (id) => rows[id],
    update: vi.fn(async (id: string, value: ScheduleEvent, o?: { ifSeq?: number }) => {
      if ((rows[id]?.seq ?? 0) !== o?.ifSeq) throw new Error("conflict");
      const next = { seq: ++seq, value };
      rows[id] = next;
      return next;
    }),
    remove: async (id: string, o?: { ifSeq?: number }) => {
      if (rows[id]?.seq !== o?.ifSeq) throw new Error("conflict");
      delete rows[id];
    },
  };
}
const change = (room: UndoRoom, o: Partial<Undoable> = {}): Undoable => ({ room, private: false, id: "a", value: ev(), before: 1, after: 2, day: at(10), ...o });

describe("taking a change back", () => {
  it("puts a deleted event back under its own id", async () => {
    const room = fakeRoom();
    expect(await takeBack(change(room, { after: undefined }))).toEqual({ result: "done", seq: 51 });
    expect(room.rows.a?.value).toEqual(ev());
  });

  it("puts a moved event back only while it is as the move left it", async () => {
    const room = fakeRoom({ a: { seq: 2, value: ev({ start: at(12), end: at(13) }) } });
    expect((await takeBack(change(room))).result).toBe("done");
    expect(room.rows.a?.value.start).toBe(at(10));
  });

  it("gives a series its date back and takes away the event that date became", async () => {
    const room = fakeRoom({ a: { seq: 2, value: ev({ repeat: "daily", skipped: ["2024-02-05"] }) }, one: { seq: 3, value: ev({ start: at(14), end: at(15) }) } });
    const it = change(room, { value: ev({ repeat: "daily" }), made: { id: "one", seq: 3 } });
    room.update.mockRejectedValueOnce(new Error("offline"));
    await expect(takeBack(it)).rejects.toThrow("offline");
    // Trying again finishes it, though the event is already gone.
    expect((await takeBack(it)).result).toBe("done");
    expect(room.rows).toEqual({ a: { seq: 51, value: ev({ repeat: "daily" }) } });
  });

  it("leaves both alone when the event the date became was changed since", async () => {
    const room = fakeRoom({ a: { seq: 2, value: ev({ repeat: "daily" }) }, one: { seq: 9, value: ev() } });
    expect((await takeBack(change(room, { made: { id: "one", seq: 3 } }))).result).toBe("changed");
    expect(Object.keys(room.rows)).toEqual(["a", "one"]);
    expect(room.update).not.toHaveBeenCalled();
  });

  it("changes nothing when the event was changed, removed or put back meanwhile", async () => {
    const newer = fakeRoom({ a: { seq: 3, value: ev({ title: "Renamed" }) } });
    expect((await takeBack(change(newer))).result).toBe("changed");
    const gone = fakeRoom();
    expect((await takeBack(change(gone))).result).toBe("changed");
    const there = fakeRoom({ a: { seq: 9, value: ev() } });
    expect((await takeBack(change(there, { after: undefined }))).result).toBe("changed");
    const waiting = fakeRoom({ a: { seq: 2, value: ev(), pending: true } });
    expect((await takeBack(change(waiting))).result).toBe("changed");
    for (const r of [newer, gone, there, waiting]) expect(r.update).not.toHaveBeenCalled();
  });

  it("says when the undo itself is still on its way", async () => {
    const room = fakeRoom();
    room.update.mockResolvedValue({ seq: 0, pending: true });
    expect((await takeBack(change(room, { after: undefined }))).result).toBe("queued");
  });
});

describe("several blocks one press changed", () => {
  it("are taken back together: what was added goes, what was dropped or moved is as it was", async () => {
    const room = fakeRoom({ added: { seq: 3, value: ev() }, moved: { seq: 4, value: ev({ start: at(12), end: at(13) }) } });
    const it = change(room, { id: "added", value: null, before: 0, after: 3, also: [change(room, { id: "moved", after: 4 }), change(room, { id: "dropped", after: undefined })] });
    const r = await takeBackAll(it);
    expect(r).toMatchObject({ queued: 0, changed: 0 });
    expect(r.done.map((d) => d.it.id)).toEqual(["added", "moved", "dropped"]);
    expect(Object.keys(room.rows).sort()).toEqual(["dropped", "moved"]);
    expect(room.rows.moved?.value.start).toBe(at(10));
  });

  it("leaves what changed since, and keeps what the room refused for another try", async () => {
    const room = fakeRoom({ a: { seq: 9, value: ev() }, b: { seq: 3, value: ev() }, c: { seq: 4, value: ev() } });
    room.update.mockRejectedValueOnce(new Error("The disk is full."));
    const it = change(room, { id: "a", also: [change(room, { id: "b", after: 3 }), change(room, { id: "c", after: 4 })] });
    const r = await takeBackAll(it);
    expect(r).toMatchObject({ done: [], changed: 1, error: new Error("The disk is full.") });
    expect([r.rest?.id, ...(r.rest?.also ?? []).map((x) => x.id)]).toEqual(["b", "c"]);
    expect((await takeBackAll(r.rest ?? it)).done).toHaveLength(2);
  });

  it("a single change that was refused stays a single one", async () => {
    const room = fakeRoom({ a: { seq: 2, value: ev() } });
    room.update.mockRejectedValueOnce(new Error("no"));
    const it = change(room);
    expect((await takeBackAll(it)).rest).toBe(it);
  });

  it("are said in words", () => {
    expect([blocksBackSaid(1), blocksBackSaid(3)]).toEqual(["Undone for 1 block", "Undone for 3 blocks"]);
    expect(leftSaid(1, 1)).toBe("That event has changed since, so it was left as it is.");
    expect(leftSaid(1, 3)).toBe("1 of 3 blocks changed since, so it was left as it is.");
    expect(leftSaid(2, 3)).toBe("2 of 3 blocks changed since, so they were left as they are.");
  });
});

describe("the changes that are kept", () => {
  it("gives the newest first and keeps a few", () => {
    const stack = new UndoStack(), room = fakeRoom();
    for (let i = 0; i < UNDO_KEPT + 3; i++) stack.add(change(room, { id: `e${i}` }), i);
    expect(stack.take()?.id).toBe(`e${UNDO_KEPT + 2}`);
    let left = 0;
    while (stack.take()) left++;
    expect(left).toBe(UNDO_KEPT - 1);
  });

  it("takes a run of short steps as one change, and a later one as its own", () => {
    const stack = new UndoStack(), room = fakeRoom();
    stack.add(change(room, { before: 1, after: 2, step: true }), 0);
    stack.add(change(room, { before: 2, after: 3, step: true, value: ev({ start: at(10, 15) }) }), 200);
    stack.add(change(room, { before: 3, after: 4, step: true, value: ev({ start: at(12) }) }), 200 + STEP_MS + 1);
    expect(stack.take()).toMatchObject({ before: 3, after: 4 });
    expect(stack.take()).toMatchObject({ before: 1, after: 3, value: ev() });
    expect(stack.take()).toBeUndefined();
  });

  it("follows an event through its own undo, so the change before it can be undone too", async () => {
    const room = fakeRoom({ a: { seq: 3, value: ev({ start: at(14), end: at(15) }) } }), stack = new UndoStack();
    stack.add(change(room, { before: 1, after: 2 }), 0);
    stack.add(change(room, { before: 2, after: 3, value: ev({ start: at(12), end: at(13) }) }), 9_000);
    for (const start of [at(12), at(10)]) {
      const it = stack.take();
      if (!it) throw new Error("nothing to take back");
      const { result, seq } = await takeBack(it);
      stack.putBack(it, seq);
      expect([result, room.rows.a?.value.start]).toEqual(["done", start]);
    }
  });

  it("stops answering the keyboard after a while", () => {
    const stack = new UndoStack();
    expect(stack.fresh(0)).toBe(false);
    stack.add(change(fakeRoom()), 0);
    expect(stack.fresh(UNDO_KEY_MS)).toBe(true);
    expect(stack.fresh(UNDO_KEY_MS + 1)).toBe(false);
  });
});

describe("what is said", () => {
  const day = (d: number) => new Date(at(0, 0, d)).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const now = at(9);
  it("names the new time, and the day when that changed", () => {
    const from = { start: at(10), end: at(11) };
    expect(movedSaid(from, { start: at(12), end: at(13) }, false, now, false)).toBe("Moved to 12:00 – 13:00");
    expect(movedSaid(from, { start: at(12, 0, 6), end: at(13, 0, 6) }, false, now, false)).toBe(`Moved to ${day(6)}, 12:00 – 13:00`);
    expect(movedSaid(from, { start: at(10), end: at(12) }, false, now, false)).toBe("Now ends at 12:00");
    expect(movedSaid(from, { start: at(12), end: at(13) }, true, now, false)).toBe("Changed every time it repeats: 12:00 – 13:00");
  });
  it("says what was deleted and for whom", () => {
    expect(deletedSaid({ series: false, shared: false }, now)).toBe("Event deleted");
    expect(deletedSaid({ series: true, shared: true }, now)).toBe("Repeating event deleted for everyone");
    expect(deletedSaid({ series: true, shared: false, day: at(0, 0, 7) }, now)).toBe(`Deleted on ${day(7)}`);
  });
  it("says where it is again, with the year only when it is another one", () => {
    expect(backSaid(at(10, 0, 7), now)).toBe(`Put back on ${day(7)}`);
    expect(backSaid(new Date(2025, 1, 7).getTime(), now)).toContain("2025");
  });
});

describe("the message after a new event on a day that is not shown", () => {
  const now = at(9), day = (d: number) => new Date(2024, 1, d).getTime();
  it("says its day and time, or its whole day", () => {
    expect(addedSaid({ start: at(10, 0, 20), end: at(11, 0, 20) }, now, true)).toMatch(/^Added to Tue, Feb 20, 10 – 11 AM$/);
    expect(addedSaid({ start: day(20), end: day(21) }, now, true)).toBe("Added to Tue, Feb 20, all day");
  });
  it("says the first and the last day of one over several, also into another year", () => {
    expect(addedSaid({ start: day(20), end: day(23) }, now, true)).toBe("Added from Tue, Feb 20 to Thu, Feb 22, all day");
    expect(addedSaid({ start: new Date(2024, 11, 30).getTime(), end: new Date(2025, 0, 3).getTime() }, now, true)).toBe("Added from Mon, Dec 30 to Thu, Jan 2, 2025, all day");
  });
});
