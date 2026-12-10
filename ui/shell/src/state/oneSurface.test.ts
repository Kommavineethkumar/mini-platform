// One surface, the model: one item per app in an object, only the app with a place may change or leave it, leaving never
// touches another app's item, and what is kept on this device is read back defensively.
import { describe, expect, it } from "vitest";
import { SURFACE_TEXT_MAX } from "@mini/types/oneSurface";
import {
  HOLD_MS, MAX_OBJECTS, PENDING_MS, appsOf, edited, emptyBook, expire, leave, newSurfaceId, notTaken, objectOfItem, parseBook, placeToOpen, putOn, restored, seen, taken, viewsFor,
  type SurfaceBook,
} from "./oneSurface";

const NOTES = "dev.mini.notes", CANVAS = "dev.mini.canvas";
const notePlace = { scope: "local:ws_1", item: "n_1", where: "Notes", params: { noteId: "n_1" } };
const stickyPlace = { scope: "p:ws_1", item: "ab:1", where: "Launch canvas", params: { surfaceShape: "ab:1" } };
const nameOf = (a: string) => (a === NOTES ? "Notes" : a === CANVAS ? "Canvas" : a);
let n = 0;
const id = () => `obj_test${++n}`;

/** A note on a canvas: one object, two places, both at revision 1. */
function linked(): { book: SurfaceBook; id: string } {
  const r = putOn(emptyBook(), NOTES, notePlace, "Launch checklist", CANVAS, 1000, "Canvas", id);
  if (!r.ok) throw new Error(r.reason);
  return { book: taken(r.book, r.id, CANVAS, stickyPlace), id: r.id };
}

/** The value, or a failed test that says what was missing. */
function need<T>(v: T | null | undefined, what: string): T {
  if (v === null || v === undefined) throw new Error(`missing: ${what}`);
  return v;
}
describe("One surface, the model", () => {
  it("puts a note on its way to a canvas, and the canvas joins the same object", () => {
    const r = putOn(emptyBook(), NOTES, notePlace, "Launch checklist", CANVAS, 1000, "Canvas", id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.book.objects[0]).toMatchObject({ text: "Launch checklist", rev: 1, pending: { app: CANVAS }, places: [{ app: NOTES, item: "n_1", rev: 1 }] });
    expect(viewsFor(r.book, NOTES, nameOf)[0]).toMatchObject({ elsewhere: [], pending: { app: CANVAS, appName: "Canvas" } });
    expect(viewsFor(r.book, CANVAS, nameOf)).toEqual([]);
    const b = taken(r.book, r.id, CANVAS, stickyPlace);
    expect(need(b.objects[0], "object").pending).toBeUndefined();
    expect(viewsFor(b, NOTES, nameOf)[0]?.elsewhere).toEqual([{ app: CANVAS, appName: "Canvas", where: "Launch canvas" }]);
    expect(viewsFor(b, CANVAS, nameOf)[0]).toMatchObject({ here: [{ scope: "p:ws_1", item: "ab:1", rev: 1 }], elsewhere: [{ app: NOTES, where: "Notes" }] });
    expect(objectOfItem(b, CANVAS, "p:ws_1", "ab:1")?.id).toBe(r.id);
    expect(appsOf(b, r.id).sort()).toEqual([CANVAS, NOTES]);
  });

  it("refuses a second sticky of the same note, an app putting on itself, and text longer than a sticky", () => {
    const { book } = linked();
    expect(putOn(book, NOTES, notePlace, "Launch checklist", CANVAS, 2000, "Canvas", id)).toEqual({ ok: false, reason: "It is already on Launch canvas." });
    expect(putOn(book, NOTES, notePlace, "x", NOTES, 2000, "Notes", id).ok).toBe(false);
    expect(putOn(emptyBook(), NOTES, notePlace, "x".repeat(SURFACE_TEXT_MAX + 1), CANVAS, 2000, "Canvas", id).ok).toBe(false);
  });

  it("only takes an answer from the app it was put on", () => {
    const r = putOn(emptyBook(), NOTES, notePlace, "x", CANVAS, 1000, "Canvas", id);
    if (!r.ok) throw new Error(r.reason);
    expect(taken(r.book, r.id, NOTES, stickyPlace)).toBe(r.book);
    expect(notTaken(r.book, r.id).objects).toEqual([]);
  });

  it("an edit in one place moves the object on; the other place is behind until it follows", () => {
    const { book, id: oid } = linked();
    const e = edited(book, CANVAS, oid, "Launch checklist, v2");
    expect(e.changed).toBe(true);
    expect(e.book.objects[0]).toMatchObject({ text: "Launch checklist, v2", rev: 2 });
    expect(viewsFor(e.book, NOTES, nameOf)[0]).toMatchObject({ text: "Launch checklist, v2", rev: 2, here: [{ rev: 1 }] });
    const s = seen(e.book, NOTES, oid, 2);
    expect(viewsFor(s, NOTES, nameOf)[0]?.here[0]?.rev).toBe(2);
    expect(seen(s, NOTES, oid, 9)).toBe(s);
    expect(edited(e.book, CANVAS, oid, "Launch checklist, v2").changed).toBe(false);
  });

  it("an app with no place in the object can neither edit, open nor leave it", () => {
    const { book, id: oid } = linked();
    const other = "dev.mini.teamboard";
    expect(edited(book, other, oid, "hijack").book).toBe(book);
    expect(leave(book, other, oid).book).toBe(book);
    expect(placeToOpen(book, other, oid, NOTES)).toBeNull();
    expect(placeToOpen(book, CANVAS, oid, NOTES)).toMatchObject({ params: { noteId: "n_1" } });
  });

  it("leaving takes out only the leaver's place; the other item is never touched and nothing is shared any more", () => {
    const { book, id: oid } = linked();
    const l = leave(book, CANVAS, oid);
    expect(l.forgotten).toBe(true);
    expect(l.left).toMatchObject([{ app: NOTES, item: "n_1" }]);
    expect(l.book.objects).toEqual([]);
  });

  it("forgets a put that waited too long", () => {
    const r = putOn(emptyBook(), NOTES, notePlace, "x", CANVAS, 1000, "Canvas", id);
    if (!r.ok) throw new Error(r.reason);
    expect(expire(r.book, 1000 + PENDING_MS - 1)).toBe(r.book);
    expect(expire(r.book, 1000 + PENDING_MS + 1).objects).toEqual([]);
  });

  it("reads what was kept, leaving out anything malformed, and keeps at most MAX_OBJECTS", () => {
    const { book } = linked();
    expect(parseBook(JSON.parse(JSON.stringify(book)))).toEqual(book);
    expect(parseBook(null)).toEqual(emptyBook());
    expect(parseBook({ v: 2, objects: [] })).toEqual(emptyBook());
    const one = need(book.objects[0], "object");
    const bad = { v: 1, objects: [{ ...one, id: "nope" }, { ...one, places: [one.places[0]] }, { ...one, places: [{ ...stickyPlace, app: "dev.mini.browser", rev: 1 }, one.places[0]] }] };
    expect(parseBook(bad).objects).toEqual([]);
    const many = { v: 1, objects: Array.from({ length: MAX_OBJECTS + 5 }, (_, i) => ({ ...book.objects[0], id: `obj_many${i}` })) };
    expect(parseBook(many).objects).toHaveLength(MAX_OBJECTS);
    expect(newSurfaceId(1000, () => 0.5)).toMatch(/^obj_[a-z0-9]{4,24}$/);
  });

  it("a third app (the Team board) joins the same object, at the revision it was offered, and leaving it keeps the other two", () => {
    const BOARD = "dev.mini.teamboard";
    const cardPlace = { scope: "personal:board:ws_1", item: "tsk_1", where: "Personal board", params: { taskId: "tsk_1" } };
    const { book, id: oid } = linked();
    const p = putOn(book, NOTES, notePlace, "Launch checklist", BOARD, 2000, "Team board", id, nameOf);
    if (!p.ok) throw new Error(p.reason);
    expect(p.id).toBe(oid);
    // the note changed while the board was asking which column: the card joins at the revision it was offered
    const e = edited(p.book, NOTES, oid, "Launch checklist, v2").book;
    const t = taken(e, oid, BOARD, cardPlace, 1);
    expect(need(t.objects[0], "object").places.map((x) => [x.app, x.rev])).toEqual([[NOTES, 2], [CANVAS, 1], [BOARD, 1]]);
    expect(viewsFor(t, BOARD, nameOf)[0]?.elsewhere.map((x) => x.where)).toEqual(["Notes", "Launch canvas"]);
    expect(putOn(t, CANVAS, stickyPlace, "x", BOARD, 3000, "Team board", id).ok).toBe(false);
    const l = leave(t, BOARD, oid);
    expect(l.forgotten).toBe(false);
    expect(need(l.book.objects[0], "object").places.map((x) => x.app)).toEqual([NOTES, CANVAS]);
  });

  it("refuses a second put while the first is on its way", () => {
    const r = putOn(emptyBook(), NOTES, notePlace, "x", CANVAS, 1000, "Canvas", id);
    if (!r.ok) throw new Error(r.reason);
    const again = putOn(r.book, NOTES, notePlace, "x", "dev.mini.teamboard", 1000, "Team board", id, nameOf);
    expect(again).toEqual({ ok: false, reason: "It is still on its way to Canvas. Try again once it is there." });
  });
});

describe("One surface, a delete and its Undo", () => {
  const BOARD = "dev.mini.teamboard";
  const cardPlace = { scope: "personal:board:ws_1", item: "tsk_1", where: "Personal board", params: { taskId: "tsk_1" } };

  it("a sticky deleted on the canvas is held, shows nothing linked in Notes, and its Undo brings the same sticky back linked", () => {
    const { book, id: oid } = linked();
    const l = leave(book, CANVAS, oid, 5000);
    expect(l.forgotten).toBe(false);
    expect(l.left).toMatchObject([{ app: NOTES }]);
    expect(viewsFor(l.book, NOTES, nameOf)[0]).toMatchObject({ elsewhere: [] });
    expect(viewsFor(l.book, CANVAS, nameOf)).toEqual([]);
    const r = restored(l.book, CANVAS, oid, stickyPlace, 6000);
    if (!r.ok) throw new Error(r.reason);
    expect(need(r.book.objects[0], "object")).toMatchObject({ places: [{ app: NOTES }, { app: CANVAS, item: "ab:1", rev: 1 }] });
    expect(r.book.objects[0]?.gone).toBeUndefined();
    expect(viewsFor(r.book, NOTES, nameOf)[0]?.elsewhere).toEqual([{ app: CANVAS, appName: "Canvas", where: "Launch canvas" }]);
  });

  it("the note typed in meanwhile reaches the sticky that came back: it rejoins at the revision it last showed", () => {
    const { book, id: oid } = linked();
    const held = edited(leave(book, CANVAS, oid, 5000).book, NOTES, oid, "Launch checklist, v2").book;
    const r = restored(held, CANVAS, oid, stickyPlace, 6000);
    if (!r.ok) throw new Error(r.reason);
    expect(viewsFor(r.book, CANVAS, nameOf)[0]).toMatchObject({ text: "Launch checklist, v2", rev: 2, here: [{ item: "ab:1", rev: 1 }] });
  });

  it("only the very item that was deleted, from the app it was in, while held; never twice or once it is there again", () => {
    const { book, id: oid } = linked();
    const held = leave(book, CANVAS, oid, 5000).book;
    expect(restored(held, CANVAS, oid, { ...stickyPlace, item: "ab:2" }, 6000).ok).toBe(false);
    expect(restored(held, BOARD, oid, stickyPlace, 6000).ok).toBe(false);
    expect(restored(held, NOTES, oid, notePlace, 6000).ok).toBe(false);
    expect(restored(held, CANVAS, "obj_other1", stickyPlace, 6000).ok).toBe(false);
    expect(restored(held, CANVAS, oid, stickyPlace, 5000 + HOLD_MS + 1)).toEqual({ ok: false, reason: "the link it had has run out" });
    const once = restored(held, CANVAS, oid, stickyPlace, 6000);
    if (!once.ok) throw new Error(once.reason);
    expect(restored(once.book, CANVAS, oid, stickyPlace, 6000).ok).toBe(false);
    // put on the canvas again (a new sticky) before the Undo: the old sticky stays its own
    const again = putOn(held, NOTES, notePlace, "Launch checklist", CANVAS, 5500, "Canvas", id);
    if (!again.ok) throw new Error(again.reason);
    expect(restored(again.book, CANVAS, oid, stickyPlace, 6000)).toEqual({ ok: false, reason: "it is there again already" });
    const t = taken(again.book, oid, CANVAS, { ...stickyPlace, item: "ab:9", params: { surfaceShape: "ab:9" } });
    expect(t.objects[0]?.gone).toBeUndefined();
    expect(restored(t, CANVAS, oid, stickyPlace, 6000).ok).toBe(false);
  });

  it("a separate copy is never held, and a hold runs out: then nothing is shared and the object is forgotten", () => {
    const { book, id: oid } = linked();
    expect(leave(book, CANVAS, oid).book.objects).toEqual([]);
    const held = leave(book, CANVAS, oid, 5000).book;
    expect(expire(held, 5000 + HOLD_MS - 1)).toBe(held);
    expect(expire(held, 5000 + HOLD_MS + 1).objects).toEqual([]);
    // the note leaves too while the sticky is held: nobody is left to link to
    expect(leave(held, NOTES, oid).book.objects).toEqual([]);
  });

  it("with three places, the other two stay linked while the sticky is held, and a run-out hold leaves them as they are", () => {
    const { book, id: oid } = linked();
    const p = putOn(book, NOTES, notePlace, "Launch checklist", BOARD, 2000, "Team board", id, nameOf);
    if (!p.ok) throw new Error(p.reason);
    const three = taken(p.book, oid, BOARD, cardPlace);
    const held = leave(three, CANVAS, oid, 5000).book;
    expect(viewsFor(held, NOTES, nameOf)[0]?.elsewhere.map((e) => e.where)).toEqual(["Personal board"]);
    const out = expire(held, 5000 + HOLD_MS + 1);
    expect(need(out.objects[0], "object").places.map((x) => x.app)).toEqual([NOTES, BOARD]);
    expect(out.objects[0]?.gone).toBeUndefined();
  });

  it("a held place is kept on this device and read back; a malformed one is left out", () => {
    const { book, id: oid } = linked();
    const held = leave(book, CANVAS, oid, 5000).book;
    expect(parseBook(JSON.parse(JSON.stringify(held)))).toEqual(held);
    const one = need(held.objects[0], "object");
    expect(parseBook({ v: 1, objects: [{ ...one, gone: [{ ...one.gone?.[0], app: "dev.mini.browser" }] }] }).objects).toEqual([]);
    expect(parseBook({ v: 1, objects: [{ ...one, gone: [{ ...one.gone?.[0], at: "soon" }] }] }).objects).toEqual([]);
  });
});
