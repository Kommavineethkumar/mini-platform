// Say it, see it (labs.sayit), Undo for 10 minutes, the pure part: which steps of a spoken plan have a known reverse (Tab for the
// desk's rules: the app's own undo that passes the refusal rule, or the pane Say it opened), what Undo offers for ten minutes and
// no longer, which steps it names as ones that can't be undone, and that an undo which deletes is refused, also when the catalog
// changed since.
import { describe, expect, it } from "vitest";
import { normalize } from "./sayIt";
import {
  SAYIT_UNDO_MS, commandWhy, isUndoWords, mayBeUndo, minutesLeft, reverseNow, reverseOfInvoke, reverseOfOpen, sayReverseWords, sayUndoOffer,
  sayUndoWords, type SayDone, type SayReverse,
} from "./sayItUndo";

const NOTES = { appId: "dev.mini.notes", appName: "Notes" };
const CATALOG = [
  { ...NOTES, id: "notes.create.v1", title: "Create a note", sideEffect: "local" as const },
  { ...NOTES, id: "notes.revisions.restore.v1", title: "Restore an earlier version", sideEffect: "local" as const },
  { ...NOTES, id: "notes.trash.v1", title: "Move a note to Trash", sideEffect: "local" as const },
  { ...NOTES, id: "notes.purge.v1", title: "Purge", sideEffect: "destructive" as const },
  { appId: "dev.mini.mail", appName: "Mail", id: "mail.restore.v1", title: "Restore", sideEffect: "local" as const },
];
const CREATE = CATALOG[0]!;
const T0 = Date.UTC(2026, 11, 10, 9, 0);

describe("what a step Say it ran can be taken back by", () => {
  it("a pane it opened that was not there, and took no other pane's place", () => {
    expect(reverseOfOpen("Notes", "dev.mini.notes", "n1", ["b1"], ["b1", "n1"])).toEqual({ kind: "pane", appId: "dev.mini.notes", appName: "Notes", pane: "n1" });
    expect(reverseOfOpen("Notes", "dev.mini.notes", "n1", ["b1", "n1"], ["b1", "n1"])).toMatch(/already on the desk/);
    expect(reverseOfOpen("Notes", "dev.mini.notes", "n1", ["b1", "x1"], ["b1", "n1"])).toMatch(/took another pane's place/);
    expect(reverseOfOpen("Notes", "dev.mini.notes", null, ["b1"], ["b1"])).toMatch(/cannot tell/);
  });

  it("an action's own undo from its answer, only one of the same app's own actions that passes the refusal rule", () => {
    const undo = (action: string, title = "Put it back") => ({ undo: { action, input: { id: "n_1" }, title } });
    const ok = reverseOfInvoke("Create a note", CREATE, {}, undo("notes.revisions.restore.v1"), CATALOG);
    expect(ok).toMatchObject({ kind: "action", line: "Put it back", step: { appId: "dev.mini.notes", action: "notes.revisions.restore.v1", input: { id: "n_1" }, sideEffect: "local" } });
    expect(reverseOfInvoke("Create a note", CREATE, {}, {}, CATALOG)).toBe("Notes gave no way to take back “Create a note”");
    // An undo that deletes is refused: by its side effect, and by its words.
    expect(reverseOfInvoke("Create a note", CREATE, {}, undo("notes.purge.v1"), CATALOG)).toMatch(/never runs \(it deletes or overwrites\)/);
    expect(reverseOfInvoke("Create a note", CREATE, {}, undo("notes.trash.v1"), CATALOG)).toMatch(/never runs \(it sends, posts, deletes or approves\)/);
    // Only the app that made the change may take it back.
    expect(reverseOfInvoke("Create a note", CREATE, {}, undo("mail.restore.v1"), CATALOG)).toMatch(/no longer lists/);
    expect(reverseOfInvoke("Create a note", undefined, {}, undo("notes.revisions.restore.v1"), CATALOG)).toMatch(/could not look up/);
  });
});

describe("what Undo offers", () => {
  const pane: SayReverse = { kind: "pane", appId: "dev.mini.notes", appName: "Notes", pane: "n1" };
  const restore = reverseOfInvoke("Create a note", CREATE, {}, { undo: { action: "notes.revisions.restore.v1", input: {}, title: "Remove the new note" } }, CATALOG) as SayReverse;

  it("the reverses, last step first, for ten minutes and not a moment longer", () => {
    const done: SayDone = { at: T0, said: "Open Notes", ran: [{ title: "Open Notes", reverse: pane }, { title: "Create a note", reverse: restore }] };
    const o = sayUndoOffer(done, T0 + 1000);
    expect(o).toEqual({ ok: true, reverses: [restore, pane], cant: [] });
    expect(o?.ok && sayUndoWords(o)).toBe("Remove the new note, then Close Notes");
    expect(sayUndoOffer(done, T0 + SAYIT_UNDO_MS - 1)?.ok).toBe(true);
    expect(sayUndoOffer(done, T0 + SAYIT_UNDO_MS)).toBeNull();
    expect(sayUndoOffer(done, T0 - 1)).toBeNull();
    expect(sayUndoOffer(null, T0)).toBeNull();
    expect(minutesLeft(done, T0 + 30_000)).toBe(10);
    expect(minutesLeft(done, T0 + SAYIT_UNDO_MS - 30_000)).toBe(1);
  });

  it("names the steps that can't be undone, beside the ones that can, and offers nothing when none can", () => {
    const mixed: SayDone = { at: T0, said: "x", ran: [{ title: "Open Notes", reverse: pane }, { title: "Undo layout change", reverse: commandWhy }] };
    expect(sayUndoOffer(mixed, T0)).toEqual({ ok: true, reverses: [pane], cant: [`“Undo layout change” can't be undone: ${commandWhy}`] });
    const none: SayDone = { at: T0, said: "x", ran: [{ title: "Start a 25-minute focus block", reverse: "Focus gave no way to take back “Start a 25-minute focus block”" }] };
    expect(sayUndoOffer(none, T0)).toEqual({ ok: false, why: "“Start a 25-minute focus block” can't be undone: Focus gave no way to take back “Start a 25-minute focus block”" });
    expect(sayReverseWords(pane)).toBe("Close Notes");
  });
});

describe("a reverse just before it runs", () => {
  const restore = reverseOfInvoke("Create a note", CREATE, {}, { undo: { action: "notes.revisions.restore.v1", input: { id: "n_1" } } }, CATALOG);
  it("is checked against the catalog as it is now: gone, or now deleting, means it does not run", () => {
    if (typeof restore === "string" || restore.kind !== "action") throw new Error("expected a reverse");
    expect(reverseNow(restore, CATALOG)).toMatchObject({ action: "notes.revisions.restore.v1", input: { id: "n_1" } });
    expect(reverseNow(restore, CATALOG.filter((a) => a.id !== "notes.revisions.restore.v1"))).toMatch(/no longer lists/);
    const now = CATALOG.map((a) => (a.id === "notes.revisions.restore.v1" ? { ...a, sideEffect: "destructive" as const } : a));
    expect(reverseNow(restore, now)).toBe("Mini does not run that undo: it deletes or overwrites.");
    const external = CATALOG.map((a) => (a.id === "notes.revisions.restore.v1" ? { ...a, sideEffect: "external" as const } : a));
    expect(reverseNow(restore, external)).toMatch(/reaches outside this device/);
  });
});

describe("saying it", () => {
  it("hears “undo that” and its kin as a whole utterance only", () => {
    for (const t of ["Undo that", "undo it", "Undo.", "take that back", "Undo what I said", "undo that, thanks"]) expect(isUndoWords(normalize(t))).toBe(true);
    for (const t of ["undo layout change", "open notes", "do it", ""]) expect(isUndoWords(normalize(t))).toBe(false);
    expect(mayBeUndo(normalize("und"))).toBe(true);
    expect(mayBeUndo(normalize("take that"))).toBe(true);
    expect(mayBeUndo(normalize("open"))).toBe(false);
    expect(mayBeUndo("")).toBe(false);
  });
});
