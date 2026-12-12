// The bar knows the pane, a dry run in Notes' pane: what Notes would draw for each of its actions, from the notes it holds.
import { describe, expect, it } from "vitest";
import { notesDryRun, notesDryUndo, type DryAsk } from "../src/barPreview";
import { revisionView, type NoteView } from "../src/core";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const note = (id: string, text: string, extra: Partial<NoteView> = {}): NoteView => ({ id, text, title: text.split("\n")[0] ?? "", pinned: false, kind: "note", createdAt: 1, updatedAt: 1, ...extra });
const NOTES = [
  note("a", "Ring buffers\nA queue that wraps around", { updatedAt: 3 }),
  note("b", "Queue notes\nring of workers", { updatedAt: 2 }),
  note("c", "Groceries\nmilk, eggs", { pinned: true }),
  note("d", "Ring of keys\nlost", { trashedAt: 5 }),
];

describe("notesDryRun", () => {
  it("draws a new note from the text typed, pinned when asked", () => {
    expect(notesDryRun({ action: "notes.create.v1", input: { text: "Ring buffers\nfirst line" } }, NOTES)).toEqual({
      run: { kind: "create", row: { id: "", title: "Ring buffers", sub: "first line", pinned: false } },
      label: "A new note, “Ring buffers”, at the top of the list",
    });
    expect(notesDryRun({ action: "notes.create.v1", input: { text: "Plan", pinned: true } }, NOTES)?.label).toBe("A new pinned note, “Plan”, at the top of the list");
    expect(notesDryRun({ action: "notes.create.v1", input: { text: "  " } }, NOTES)).toBeNull();
  });

  it("finds what a search would list among the notes on screen, never in Trash", () => {
    const r = must(notesDryRun({ action: "notes.search.v1", input: { query: "ring" } }, NOTES), "search dry run");
    expect(r.label).toBe("2 notes match “ring”");
    expect(r.run).toMatchObject({ kind: "search", query: "ring", count: 2 });
    expect(r.run.kind === "search" && r.run.rows.map((x) => x.id)).toEqual(["a", "b"]);
    expect(notesDryRun({ action: "notes.search.v1", input: { query: "milk" } }, NOTES)?.label).toBe("1 note matches “milk”");
    expect(notesDryRun({ action: "notes.search.v1", input: { query: "zebra" } }, NOTES)?.label).toBe("No note matches “zebra”");
  });

  it("shows how an update would change a note in the list", () => {
    expect(notesDryRun({ action: "notes.update.v1", input: { id: "a", text: "Ring buffers v2\nnew body" } }, NOTES)).toEqual({
      run: { kind: "update", row: { id: "a", title: "Ring buffers v2", sub: "new body", pinned: false }, was: "Ring buffers" },
      label: "“Ring buffers” would change to “Ring buffers v2”",
    });
    expect(notesDryRun({ action: "notes.update.v1", input: { id: "c", pinned: false } }, NOTES)?.label).toBe("“Groceries” would be unpinned");
    // Nothing that would change, a note not in the list, or one in Trash: nothing to draw.
    expect(notesDryRun({ action: "notes.update.v1", input: { id: "c", pinned: true } }, NOTES)).toBeNull();
    expect(notesDryRun({ action: "notes.update.v1", input: { id: "zz", text: "x" } }, NOTES)).toBeNull();
    expect(notesDryRun({ action: "notes.update.v1", input: { id: "d", text: "x" } }, NOTES)).toBeNull();
  });

  it("draws nothing for other actions, or before the notes are loaded", () => {
    expect(notesDryRun({ action: "notes.delete.v1", input: { id: "a" } }, NOTES)).toBeNull();
    expect(notesDryRun({ action: "notes.create.v1", input: { text: "x" } }, null)).toBeNull();
  });

  it("draws a note coming out of Trash from the Trash list the view holds", () => {
    const trash = [NOTES[3] as NoteView];
    expect(notesDryRun({ action: "notes.restore.v1", input: { id: "d" } }, NOTES, { trash })).toEqual({
      run: { kind: "restore", row: { id: "d", title: "Ring of keys", sub: "lost", pinned: false }, state: "ok" },
      label: "“Ring of keys” would come back from Trash, as it was",
    });
    // Already out of Trash: nothing would change. Not in the Trash the view holds: nothing to draw.
    expect(notesDryRun({ action: "notes.restore.v1", input: { id: "a" } }, NOTES, { trash })?.label).toBe("“Ring buffers” is not in Trash, so nothing would change");
    expect(notesDryRun({ action: "notes.restore.v1", input: { id: "d" } }, NOTES)).toBeNull();
    expect(notesDryRun({ action: "notes.restore.v1", input: { id: "zz" } }, NOTES, { trash })).toBeNull();
  });

  it("draws an earlier version put back, from the History the view holds for that note", () => {
    const revisions = { id: "a", list: [revisionView({ id: "r1", text: "Ring buffer draft\nfirst try", at: 1, savedAt: 2 }), revisionView({ id: "r2", text: "Ring buffers\nA queue that wraps around", at: 2, savedAt: 3 })] };
    expect(notesDryRun({ action: "notes.revisions.restore.v1", input: { id: "a", revisionId: "r1" } }, NOTES, { revisions })).toEqual({
      run: { kind: "revert", was: "Ring buffers", row: { id: "a", title: "Ring buffer draft", sub: "first try", pinned: false }, state: "ok" },
      label: "“Ring buffers” would go back to “Ring buffer draft”",
    });
    expect(notesDryRun({ action: "notes.revisions.restore.v1", input: { id: "a", revisionId: "r2" } }, NOTES, { revisions })?.run).toMatchObject({ state: "same" });
    // History held for another note, or none: it says what it would do without the text.
    const unseen = notesDryRun({ action: "notes.revisions.restore.v1", input: { id: "a", revisionId: "r1" } }, NOTES, { revisions: { ...revisions, id: "b" } });
    expect(unseen).toEqual({ run: { kind: "revert", was: "Ring buffers", row: null, state: "unseen" }, label: "“Ring buffers” would go back to an earlier version" });
    // The bar's undo names the note as the change left it: edited since, and Notes would leave it alone.
    expect(notesDryRun({ action: "notes.revisions.restore.v1", input: { id: "a", revisionId: "r1", expectedUpdatedAt: 2 } }, NOTES, { revisions })).toEqual({
      run: { kind: "revert", was: "Ring buffers", row: null, state: "changed" }, label: "“Ring buffers” changed since, so it would be left as it is",
    });
    // A view behind the change (an older copy of the note) is not "changed since".
    expect(notesDryRun({ action: "notes.revisions.restore.v1", input: { id: "a", revisionId: "r1", expectedUpdatedAt: 9 } }, NOTES, { revisions })?.run).toMatchObject({ state: "ok" });
    expect(notesDryRun({ action: "notes.revisions.restore.v1", input: { id: "d", revisionId: "r1" } }, NOTES, { revisions })).toBeNull();
    expect(notesDryRun({ action: "notes.revisions.restore.v1", input: { id: "a" } }, NOTES, { revisions })).toBeNull();
  });

  it("says whether Undo in the bar could take each change back", () => {
    const undoOf = (ask: DryAsk, more = {}) => notesDryUndo(must(notesDryRun(ask, NOTES, more), "dry run").run);
    expect(undoOf({ action: "notes.create.v1", input: { text: "Plan" } })).toBe("For 10 minutes, Undo in the bar can move it to Trash, if it has not changed since.");
    expect(undoOf({ action: "notes.update.v1", input: { id: "a", text: "Ring v2" } })).toContain("Undo in the bar can put the text back, if Notes keeps it as a version");
    expect(undoOf({ action: "notes.update.v1", input: { id: "c", pinned: false } })).toBe("Undo in the bar can't take back a change that pins or unpins a note.");
    expect(undoOf({ action: "notes.update.v1", input: { id: "a", text: "Ring v2", pinned: true } })).toBe("Undo in the bar can't take back a change that pins or unpins a note.");
    expect(undoOf({ action: "notes.update.v1", input: { id: "c", text: "Groceries v2", pinned: true } })).toContain("put the text back");
    expect(undoOf({ action: "notes.search.v1", input: { query: "ring" } })).toBeNull();
    expect(undoOf({ action: "notes.restore.v1", input: { id: "d" } }, { trash: [NOTES[3]] })).toBe("For 10 minutes, Undo in the bar can move it back to Trash, if it has not changed since.");
    expect(undoOf({ action: "notes.restore.v1", input: { id: "a" } })).toBeNull();
    expect(undoOf({ action: "notes.revisions.restore.v1", input: { id: "a", revisionId: "r1" } })).toContain("The text it replaces is kept as a version");
    expect(undoOf({ action: "notes.revisions.restore.v1", input: { id: "a", revisionId: "r1", expectedUpdatedAt: 1 } })).toBeNull();
  });

  it("keeps every label within what the shell shows (120 characters)", () => {
    const long = "word ".repeat(80);
    const more = { trash: [note("t", long, { trashedAt: 1 })], revisions: { id: "a", list: [revisionView({ id: "r1", text: `${long}x`, at: 1, savedAt: 1 }), revisionView({ id: "r2", text: long, at: 1, savedAt: 1 })] } };
    for (const ask of <DryAsk[]>[
      { action: "notes.create.v1", input: { text: long, pinned: true } }, { action: "notes.search.v1", input: { query: long } }, { action: "notes.update.v1", input: { id: "a", text: long } },
      { action: "notes.restore.v1", input: { id: "t" } }, { action: "notes.restore.v1", input: { id: "a" } },
      { action: "notes.revisions.restore.v1", input: { id: "a", revisionId: "r1" } }, { action: "notes.revisions.restore.v1", input: { id: "a", revisionId: "r2" } },
      { action: "notes.revisions.restore.v1", input: { id: "a", revisionId: "r3" } }, { action: "notes.revisions.restore.v1", input: { id: "a", revisionId: "r1", expectedUpdatedAt: 0 } },
    ]) {
      expect(must(notesDryRun(ask, [note("a", long)], more), "dry run").label.length).toBeLessThanOrEqual(120);
    }
  });
});
