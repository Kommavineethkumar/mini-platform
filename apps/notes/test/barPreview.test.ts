// The bar knows the pane, a dry run in Notes' pane: what Notes would draw for each of its actions, from the notes it holds.
import { describe, expect, it } from "vitest";
import { notesDryRun, type DryAsk } from "../src/barPreview";
import type { NoteView } from "../src/core";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const note = (id: string, text: string, extra: Partial<NoteView> = {}): NoteView => ({ id, text, title: text.split("\n")[0] ?? "", pinned: false, createdAt: 1, updatedAt: 1, ...extra });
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

  it("keeps every label within what the shell shows (120 characters)", () => {
    const long = "word ".repeat(80);
    for (const ask of <DryAsk[]>[{ action: "notes.create.v1", input: { text: long, pinned: true } }, { action: "notes.search.v1", input: { query: long } }, { action: "notes.update.v1", input: { id: "a", text: long } }]) {
      expect(must(notesDryRun(ask, [note("a", long)]), "dry run").label.length).toBeLessThanOrEqual(120);
    }
  });
});
