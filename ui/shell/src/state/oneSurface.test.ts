// One surface, the model: one item per app in an object, only the app with a place may change or leave it, leaving never
// touches another app's item, and what is kept on this device is read back defensively.
import { describe, expect, it } from "vitest";
import { SURFACE_TEXT_MAX, afterSteps, surfaceHeard, surfaceSteps, type SurfaceState } from "@mini/types/oneSurface";
import {
  HOLD_MS, MAX_OBJECTS, PENDING_MS, appsOf, choose, edited, emptyBook, expire, followWorkspaces, grown, joinWords, leave, newSurfaceId, notTaken, objectOfItem, parseBook, placeToOpen, putOn, restored, sameJoin, seen, taken, unjoin, viewsFor,
  type Joined, type SurfaceBook,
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

describe("two places changed at once", () => {
  const BOARD = "dev.mini.teamboard";
  /** The note and the sticky both edited from "Launch checklist": the note's words reached the shell first. */
  function both() {
    const { book, id: oid } = linked();
    const first = edited(book, NOTES, oid, "Launch checklist, from the note");
    return { oid, first, second: edited(first.book, CANVAS, oid, "Launch checklist, from the sticky") };
  }

  it("keeps the text that was overtaken, and says where it is from, in both places", () => {
    const { first, second } = both();
    expect(first.kept).toBeUndefined();
    expect(second.kept).toBe("Launch checklist, from the note");
    for (const app of [NOTES, CANVAS]) {
      expect(viewsFor(second.book, app, nameOf)[0]).toMatchObject({ text: "Launch checklist, from the sticky", others: [{ where: "Notes", text: "Launch checklist, from the note" }] });
    }
  });

  it("an edit that follows the newest text overtakes nothing, and one that only repeats the old text is not an edit", () => {
    const { book, id: oid } = linked();
    const a = edited(book, NOTES, oid, "v2").book;
    expect(edited(seen(a, CANVAS, oid, 2), CANVAS, oid, "v3").book.objects[0]?.others).toBeUndefined();
    expect(edited(a, CANVAS, oid, "Launch checklist")).toEqual({ book: a, changed: false, behind: true });
  });

  it("nothing is kept that has no words or is in the new text whole", () => {
    const { book, id: oid } = linked();
    expect(edited(edited(book, NOTES, oid, "  ").book, CANVAS, oid, "sticky").kept).toBeUndefined();
    expect(edited(edited(book, NOTES, oid, "Launch").book, CANVAS, oid, "Launch and more").kept).toBeUndefined();
  });

  it("the place whose words were overtaken writes on from them: its older draft is not kept beside the newer one", () => {
    const { oid, second } = both();
    const third = edited(second.book, NOTES, oid, "Launch checklist, from the note, longer");
    expect(third.book.objects[0]).toMatchObject({ text: "Launch checklist, from the note, longer", others: [{ app: CANVAS, text: "Launch checklist, from the sticky" }] });
    expect(third.book.objects[0]?.others).toHaveLength(1);
  });

  it("keeping the other version sends it everywhere; keeping the one shown changes no text; either way nothing waits any more", () => {
    const { oid, second } = both();
    const other = choose(second.book, NOTES, oid, 3, 1);
    if (!other.ok) throw new Error(other.reason);
    expect(other.book.objects[0]).toMatchObject({ text: "Launch checklist, from the note", rev: 4 });
    expect(other.book.objects[0]?.others).toBeUndefined();
    expect(viewsFor(other.book, CANVAS, nameOf)[0]?.here[0]).toMatchObject({ rev: 3, base: "Launch checklist, from the sticky" });
    const same = choose(second.book, CANVAS, oid, 3, 0);
    expect(same.ok && same.book.objects[0]).toMatchObject({ text: "Launch checklist, from the sticky", rev: 3 });
    expect(same.ok && same.book.objects[0]?.others).toBeUndefined();
  });

  it("refuses a choice made on an older revision, of a version that is not there, or by an app with no place in it", () => {
    const { oid, second } = both();
    expect(choose(second.book, NOTES, oid, 2, 1).ok).toBe(false);
    expect(choose(second.book, NOTES, oid, 3, 2).ok).toBe(false);
    expect(choose(second.book, BOARD, oid, 3, 1).ok).toBe(false);
  });

  it("a put from a place that is behind keeps the text it overtakes too", () => {
    const { book, id: oid } = linked();
    const a = edited(book, CANVAS, oid, "from the sticky").book;
    const r = putOn(a, NOTES, notePlace, "from the note", BOARD, 2000, "Team board", id);
    expect(r.ok && r.book.objects[0]).toMatchObject({ text: "from the note", pending: { app: BOARD }, others: [{ app: CANVAS, text: "from the sticky" }] });
  });

  it("the place left alone still gets the choice, and is forgotten once it shows what was kept", () => {
    const { oid, second } = both();
    const alone = leave(second.book, CANVAS, oid).book;
    expect(viewsFor(alone, NOTES, nameOf)[0]).toMatchObject({ elsewhere: [], others: [{ text: "Launch checklist, from the note" }] });
    const c = choose(alone, NOTES, oid, 3, 1);
    if (!c.ok) throw new Error(c.reason);
    expect(viewsFor(c.book, NOTES, nameOf)[0]).toMatchObject({ text: "Launch checklist, from the note", rev: 4 });
    expect(seen(c.book, NOTES, oid, 4).objects).toEqual([]);
    const kept = choose(alone, NOTES, oid, 3, 0);
    expect(kept.ok && kept.book.objects).toEqual([]);
  });

  it("what waits, and what each place last showed, is kept on this device and read back; malformed parts are left out", () => {
    const { second } = both();
    expect(parseBook(JSON.parse(JSON.stringify(second.book)))).toEqual(second.book);
    const o = need(second.book.objects[0], "object");
    expect(parseBook({ v: 1, objects: [{ ...o, others: [{ app: "dev.mini.browser", text: "x" }, { app: NOTES, text: "x".repeat(SURFACE_TEXT_MAX + 1) }, null] }] }).objects[0]?.others).toBeUndefined();
  });
});

describe("two places changed at once, clearly apart: joined", () => {
  const BOARD = "dev.mini.teamboard";
  const start = "Launch checklist\nbook the room\nsend invites\norder food";
  const note = start.replace("Launch checklist", "Launch checklist, June"), sticky = start.replace("order food", "order food for 12");
  const both = note.replace("order food", "order food for 12");
  function apart() {
    const r = putOn(emptyBook(), NOTES, notePlace, start, CANVAS, 1000, "Canvas", id);
    if (!r.ok) throw new Error(r.reason);
    const first = edited(taken(r.book, r.id, CANVAS, stickyPlace), NOTES, r.id, note);
    return { oid: r.id, first, second: edited(first.book, CANVAS, r.id, sticky) };
  }

  it("the object reads both, nothing waits for a choice, and both places are told to follow", () => {
    const { oid, second } = apart();
    expect(second).toMatchObject({ changed: true, joined: { rev: 3, versions: [{ app: CANVAS, text: sticky }, { app: NOTES, text: note }] } });
    expect(second.kept).toBeUndefined();
    expect(second.book.objects[0]).toMatchObject({ text: both, rev: 3 });
    expect(second.book.objects[0]?.others).toBeUndefined();
    expect(viewsFor(second.book, NOTES, nameOf)[0]?.here[0]).toMatchObject({ rev: 2, base: note });
    expect(viewsFor(second.book, CANVAS, nameOf)[0]?.here[0]).toMatchObject({ rev: 1, base: sticky });
    // The sticky's own words sent again have nothing new in them; it is only told the joined text once more.
    expect(edited(second.book, CANVAS, oid, sticky)).toEqual({ book: second.book, changed: false, behind: true });
    const done = seen(seen(second.book, CANVAS, oid, 3), NOTES, oid, 3);
    expect(done.objects[0]?.places.map((p) => [p.rev, p.base])).toEqual([[3, undefined], [3, undefined]]);
  });

  it("changes in the same words, or a text joined to more than 4,000 characters, still wait for a choice", () => {
    const { oid, first } = apart();
    const clash = edited(first.book, CANVAS, oid, start.replace("Launch checklist", "Launch list"));
    expect(clash.joined).toBeUndefined();
    expect(clash.kept).toBe(note);
    const long = edited(first.book, CANVAS, oid, `${start}\n${"x".repeat(SURFACE_TEXT_MAX - start.length - 1)}`);
    expect(long.joined).toBeUndefined();
    expect(long.book.objects[0]?.others).toEqual([{ app: NOTES, text: note }]);
  });

  it("while a choice waits nothing is joined, so no version changes under the person", () => {
    const { oid, first } = apart();
    const waits = edited(first.book, CANVAS, oid, start.replace("Launch checklist", "Launch list")).book;
    const more = edited(waits, NOTES, oid, note.replace("order food", "order food for 12"));
    expect(more.joined).toBeUndefined();
    expect(more.book.objects[0]?.others).toHaveLength(1);
  });

  it("a place that says it shows an older text is known to have written on from that one", () => {
    const { oid, first } = apart();
    const third = edited(first.book, NOTES, oid, `${note}\nbring name tags`).book;
    const at2 = seen(third, CANVAS, oid, 2);
    expect(at2.objects[0]?.places[1]).toMatchObject({ rev: 2, base: note });
    expect(edited(at2, CANVAS, oid, note.replace("book the room", "book the hall")).book.objects[0]?.text).toBe(`${note.replace("book the room", "book the hall")}\nbring name tags`);
    expect(parseBook(JSON.parse(JSON.stringify(third)))).toEqual(third);
    expect(third.objects[0]?.past).toEqual([{ rev: 2, text: note }]);
    expect(seen(at2, CANVAS, oid, 3).objects[0]?.past).toBeUndefined();
  });

  it("Undo puts both versions back to choose from; what was written since stays beside them", () => {
    const { oid, second } = apart();
    const j = need(second.joined, "join");
    const undone = unjoin(second.book, oid, j);
    expect(undone.objects[0]).toMatchObject({ text: sticky, rev: 4, others: [{ app: NOTES, text: note }] });
    const c = choose(undone, NOTES, oid, 4, 1);
    expect(c.ok && c.book.objects[0]?.text).toBe(note);
    const later = edited(seen(second.book, NOTES, oid, 3), NOTES, oid, `${both}\nlater`).book;
    expect(unjoin(later, oid, j).objects[0]).toMatchObject({ text: `${both}\nlater`, others: [{ text: sticky }, { text: note }] });
    expect(unjoin(undone, oid, j)).toBe(undone);
    expect(unjoin(emptyBook(), oid, j).objects).toEqual([]);
  });

  it("a place that writes on before it has followed the join is still the same join, with its longer version", () => {
    const { oid, second } = apart();
    const more = edited(second.book, CANVAS, oid, `${sticky} people`);
    const j = need(sameJoin(second.book, oid, second.joined, need(more.joined, "join")), "same join");
    expect(j).toEqual({ rev: 4, versions: [{ app: CANVAS, text: `${sticky} people` }, { app: NOTES, text: note }] });
    const other = edited(more.book, NOTES, oid, note.replace("June", "July"));
    expect(sameJoin(more.book, oid, j, need(other.joined, "join"))?.versions.map((v) => v.app)).toEqual([NOTES, CANVAS]);
    expect(sameJoin(second.book, oid, undefined, need(more.joined, "join"))).toBeNull();
  });

  it("says what was joined in the person's words", () => {
    const v = (a: string, b: string) => joinWords({ rev: 1, versions: [{ app: a, text: "" }, { app: b, text: "" }] });
    expect(v(CANVAS, NOTES)).toBe("Your note and its sticky both changed, so Mini joined them.");
    expect(v(NOTES, BOARD)).toBe("Your note and its card both changed, so Mini joined them.");
    expect(v(BOARD, CANVAS)).toBe("Your sticky and its card both changed, so Mini joined them.");
  });
});

describe("messages that cross on their way", () => {
  const BOARD = "dev.mini.teamboard";
  /** An app following the object as Notes, Canvas and the Team board do, with its own item and queues to and from the shell. */
  class App {
    state: SurfaceState = { on: true, objects: [] };
    base = new Map<string, string>();
    inbox: SurfaceState[] = [];
    outbox: ((b: SurfaceBook) => SurfaceBook)[] = [];
    /** The shell's answer to its last edit was that it is behind (the store tells it the newest again). */
    behind = false;
    joins = 0;
    onJoin = (_before: SurfaceBook, _j: Joined): void => {};
    constructor(readonly app: string, readonly scope: string, readonly item: string, public text: string) {}
    hear(): void { const s = this.inbox.shift(); if (s) { this.state = surfaceHeard(this.state, s); this.follow(); } }
    /** Several states that came together: the view follows only the last, as a view that draws once does. */
    hearAll(): void { if (!this.inbox.length) return; for (const s of this.inbox.splice(0)) this.state = surfaceHeard(this.state, s); this.follow(); }
    write(text: string): void { this.text = text; this.follow(); }
    follow(): void {
      for (const o of this.state.objects) if (o.text === this.text) this.base.set(o.id, o.text);
      const steps = surfaceSteps(this.state.objects, this.scope, () => this.text, { base: this.base, applying: new Map() });
      for (const st of steps) {
        if (st.kind === "push") { this.base.set(st.id, st.text); this.outbox.push((b) => { const r = edited(b, this.app, st.id, st.text); this.behind = !!r.behind; if (r.joined) { this.joins++; this.onJoin(b, r.joined); } return r.book; }); continue; }
        if (st.kind === "apply") this.text = st.text;
        this.base.set(st.id, this.text);
        this.outbox.push((b) => seen(b, this.app, st.id, st.rev));
      }
      this.state = afterSteps(this.state, steps);
    }
  }
  const cardPlace = { scope: "personal:board:ws_1", item: "tsk_1", where: "Personal board", params: { taskId: "tsk_1" } };
  function world(start = "Launch checklist", three = false) {
    const r = putOn(emptyBook(), NOTES, notePlace, start, CANVAS, 1000, "Canvas", id);
    if (!r.ok) throw new Error(r.reason);
    const oid = r.id;
    let b = taken(r.book, oid, CANVAS, stickyPlace);
    const apps = [new App(NOTES, notePlace.scope, notePlace.item, start), new App(CANVAS, stickyPlace.scope, stickyPlace.item, start)];
    if (three) {
      const p = putOn(b, NOTES, notePlace, start, BOARD, 1000, "Team board", id);
      if (!p.ok) throw new Error(p.reason);
      b = taken(p.book, oid, BOARD, cardPlace);
      apps.push(new App(BOARD, cardPlace.scope, cardPlace.item, start));
    }
    const tell = () => { for (const a of apps) a.inbox.push({ on: true, objects: viewsFor(b, a.app, nameOf) }); };
    /** The shell hears one message of `a`, and tells every app when the text changed (or `a` that it is behind). */
    const shell = (a: App) => { const f = a.outbox.shift(); if (!f) return; const was = b.objects[0]; b = f(b); if (b.objects[0]?.rev !== was?.rev) tell(); else if (a.behind) a.inbox.push({ on: true, objects: viewsFor(b, a.app, nameOf) }); a.behind = false; };
    const settleAll = () => { let i = 0; for (; i < 400 && apps.some((a) => a.inbox.length || a.outbox.length); i++) for (const a of apps) { shell(a); a.hear(); } expect(i, "still talking").toBeLessThan(400); };
    let last: Joined | undefined;
    for (const a of apps) a.onJoin = (before, j) => { last = sameJoin(before, oid, last, j) ?? j; };
    /** The person presses Undo on the last join: the object as it is once every place has followed, or null when there was none. */
    const undo = () => {
      const was = b;
      if (last) b = unjoin(b, oid, last);
      if (b === was) return null;
      tell(); settleAll();
      return need(b.objects[0], "object");
    };
    tell(); settleAll();
    return { apps, oid, undo, joins: () => apps.reduce((k, a) => k + a.joins, 0), shell, settleAll, object: () => need(b.objects[0], "object") };
  }

  it("a state sent before an edit arrived never writes the older text over it", () => {
    const w = world(), notes = need(w.apps[0], "notes"), canvas = need(w.apps[1], "canvas");
    notes.write("from the note"); canvas.write("from the sticky");
    w.shell(notes); w.shell(canvas);
    w.settleAll();
    expect(w.object()).toMatchObject({ text: "from the sticky", others: [{ text: "from the note" }] });
    expect([notes.text, canvas.text]).toEqual(["from the sticky", "from the sticky"]);
  });

  it("whatever the order, both places end the same and the last words of each are shown or kept", () => {
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    for (let run = 0; run < 500; run++) {
      const w = world();
      const wrote = new Map<string, string>(), from = new Map<string, string>();
      for (let i = 0; i < 12; i++) {
        const a = need(w.apps[rnd(2)], "app");
        const what = rnd(3);
        if (what === 0) { const text = `${a.app === NOTES ? "note" : "sticky"} ${run}.${i}.`; wrote.set(a.app, text); from.set(text, a.text); a.write(text); }
        else if (what === 1) w.shell(a);
        else a.hear();
      }
      w.settleAll();
      const o = w.object(), shown = [o.text, ...(o.others ?? []).map((x) => x.text)];
      expect(w.apps.map((a) => a.text), `run ${run}`).toEqual([o.text, o.text]);
      // Shown, waiting for a choice, or what one of those was written on from (by someone who had it on the screen).
      const known = new Set(shown);
      for (const t of known) { const was = from.get(t); if (was !== undefined) known.add(was); }
      for (const last of wrote.values()) expect(known, `run ${run}`).toContain(last);
    }
  });

  it("whatever the order, no word typed in any place is ever lost, and every place ends the same", () => {
    let seed = 11, joins = 0, choices = 0;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    const start = Array.from({ length: 9 }, (_, i) => `line ${i} has some plain words of its own to keep`).join("\n");
    for (let run = 0; run < 900; run++) {
      const w = world(start, run % 3 === 0);
      let n = 0;
      const typed: string[] = [], removed = new Set<string>();
      const edit = (a: App) => {
        const lines = a.text.split("\n"), at = rnd(lines.length), line = lines[at] ?? "", word = `w${n++}`;
        const what = rnd(6);
        if (what === 0) { for (const t of line.match(/w\d+/g) ?? []) removed.add(t); lines.splice(at, 1); }                    // a line taken out
        else if (what === 1) lines.splice(at, 0, `${word} added`);                                                          // a line added
        else { const ws = line.split(" "); ws.splice(rnd(ws.length + 1), 0, word); lines[at] = ws.join(" "); }               // a word in a line
        if (what !== 0) typed.push(word);
        a.write(lines.join("\n"));
      };
      for (let i = 0; i < 18; i++) {
        const a = need(w.apps[rnd(w.apps.length)], "app"), what = rnd(3);
        if (what === 0) edit(a); else if (what === 1) w.shell(a); else if (run % 2) a.hearAll(); else a.hear();
      }
      w.settleAll();
      joins += w.joins();
      const o = w.object(), shown = [o.text, ...(o.others ?? []).map((x) => x.text)].join("\n");
      expect(w.apps.map((a) => a.text), `run ${run}`).toEqual(w.apps.map(() => o.text));
      expect(o.past, `run ${run}`).toBeUndefined();
      // Undoing the last join loses nothing either, whatever was written since.
      const undone = w.undo();
      if (undone) {
        const all = [undone.text, ...(undone.others ?? []).map((x) => x.text)].join("\n");
        for (const t of typed) if (!removed.has(t) && shown.includes(t)) expect(all, `run ${run}, undone: ${t}`).toContain(t);
        expect(w.apps.map((a) => a.text), `run ${run}, undone`).toEqual(w.apps.map(() => undone.text));
      }
      if (o.others) choices++;
      for (const t of typed) if (!removed.has(t)) expect(shown.match(new RegExp(`\\b${t}\\b`)), `run ${run}: ${t}`).not.toBeNull();
    }
    expect(joins).toBeGreaterThan(50);
    expect(choices).toBeGreaterThan(50);
  });
});

describe("an item that grew too long", () => {
  it("the other places hear it, until it fits again", () => {
    const { book, id: oid } = linked();
    const b = grown(book, NOTES, oid, true);
    expect(viewsFor(b, CANVAS, nameOf)[0]?.elsewhere[0]).toMatchObject({ where: "Notes", long: true });
    expect(viewsFor(b, NOTES, nameOf)[0]?.here[0]).toMatchObject({ long: true });
    expect(grown(b, NOTES, oid, true)).toBe(b);
    expect(grown(b, "dev.mini.teamboard", oid, true)).toBe(b);
    expect(viewsFor(edited(b, NOTES, oid, "short again").book, CANVAS, nameOf)[0]?.elsewhere[0]).not.toHaveProperty("long");
    expect(viewsFor(grown(b, NOTES, oid, false), CANVAS, nameOf)[0]?.elsewhere[0]).not.toHaveProperty("long");
  });
});

describe("places follow their workspace", () => {
  const boards = (): SurfaceBook => {
    const r = putOn(emptyBook(), NOTES, notePlace, "x", CANVAS, 1000, "Canvas", id);
    if (!r.ok) throw new Error(r.reason);
    return taken(r.book, r.id, CANVAS, { ...stickyPlace, scope: "p:local:ws_1" });
  };

  it("a renamed workspace renames its canvas; the note is still in Notes", () => {
    const b = followWorkspaces(boards(), new Map([["local:ws_1", "Autumn plan"]]));
    expect(b.objects[0]?.places.map((p) => p.where)).toEqual(["Notes", "Autumn plan canvas"]);
    expect(followWorkspaces(b, new Map([["local:ws_1", "Autumn plan"]]))).toBe(b);
  });

  it("a deleted workspace takes its notes, canvas and board out, the held ones too", () => {
    expect(followWorkspaces(boards(), new Map([["local:ws_2", "Other"]])).objects).toEqual([]);
    const across = { ...boards() };
    across.objects = across.objects.map((o) => ({ ...o, places: [...o.places.filter((p) => p.app === CANVAS), { app: NOTES, ...notePlace, scope: "local:ws_2", rev: 1 }, { app: "dev.mini.teamboard", scope: "personal:board:ws_2", item: "tsk_1", where: "Personal board", params: { taskId: "tsk_1" }, rev: 1 }] }));
    expect(followWorkspaces(across, new Map([["local:ws_2", "Other"]])).objects[0]?.places.map((p) => p.where)).toEqual(["Notes", "Personal board"]);
    const held = leave(boards(), CANVAS, need(boards().objects[0], "object").id, 5000).book;
    expect(followWorkspaces(held, new Map()).objects).toEqual([]);
  });

  it("leaves a team's workspace alone when it is not listed: its account may only be signed out", () => {
    const team = boards();
    team.objects = team.objects.map((o) => ({ ...o, places: o.places.map((p) => ({ ...p, scope: p.app === CANVAS ? "p:ws_team" : "ws_team" })) }));
    expect(followWorkspaces(team, new Map())).toBe(team);
    expect(followWorkspaces(team, new Map([["ws_team", "Design"]])).objects[0]?.places[1]?.where).toBe("Design canvas");
  });
});
