import { beforeEach, describe, expect, it, vi } from "vitest";
import { pinnedContextBlock } from "../src/core/prompt";
import type { PinnedContextItem } from "../src/core/types";
import { commentsContext, type LineComment } from "../src/ui/changes";
import {
  addNote, applyStale, clearSent, clearUnsent, editNote, markSent, MAX_NOTE_EXCERPT, MAX_NOTE_TEXT, MAX_QUEUE_NOTES, MAX_QUEUES,
  NOTE_PIN_BUDGET, noteCounts, notePins, patchKey, pinLabel, pinsThatFit, removeNote, reviewNoteQueues, snapshotOf, stillPending, unsentNotes,
  type ReviewNote,
} from "../src/ui/reviewNotes";

const comment = (over: Partial<LineComment> = {}): LineComment => ({ repo: "/r", path: "src/a.ts", side: "new", line: 2, excerpt: "const a = 1;", patchHash: "h1", text: "Check this", ...over });
const queue = (...comments: Partial<LineComment>[]): ReviewNote[] =>
  comments.reduce<ReviewNote[]>((notes, over, i) => addNote(notes, comment(over), "unstaged", 100 + i, `n${i + 1}`), []);
const parsed = (content: string) => JSON.parse(content.split("\n").slice(3, -1).join("\n")) as LineComment[];
/** A value the test knows is there. */
const the = <T,>(value: T | undefined): T => { if (value === undefined) throw new Error("Missing value"); return value; };
const pin = (content: string, i = 0): PinnedContextItem => ({ id: `p${i}`, kind: "text", label: "Diff review comments", content, addedAt: 0 });

describe("the queue of review notes", () => {
  it("adds a trimmed, clipped note and refuses empty text or a full queue", () => {
    const notes = addNote([], comment({ text: `  ${"t".repeat(MAX_NOTE_TEXT + 50)}  `, excerpt: "e".repeat(MAX_NOTE_EXCERPT + 50), stale: true }), "staged", 7, "n1");
    expect(notes).toHaveLength(1);
    const note = the(notes[0]);
    expect(note).toMatchObject({ id: "n1", scope: "staged", createdAt: 7, path: "src/a.ts", patchHash: "h1" });
    expect(note.text).toHaveLength(MAX_NOTE_TEXT);
    expect(note.text.endsWith("…")).toBe(true);
    expect(note.excerpt).toHaveLength(MAX_NOTE_EXCERPT);
    expect(note.excerpt.endsWith("…")).toBe(true);
    expect("stale" in note).toBe(false);
    expect("sentAt" in note).toBe(false);
    expect(addNote(notes, comment({ text: "   " }), "staged", 8, "n2")).toBe(notes);
    const full = Array.from({ length: MAX_QUEUE_NOTES }, (_, i) => ({ ...note, id: `f${i}` }));
    expect(addNote(full, comment(), "staged", 9, "extra")).toBe(full);
  });

  it("does not cut a note in the middle of a character", () => {
    const [note] = addNote([], comment({ text: `${"t".repeat(MAX_NOTE_TEXT - 2)}😀😀` }), "unstaged", 1, "n1");
    expect(note?.text).toBe(`${"t".repeat(MAX_NOTE_TEXT - 2)}…`);
  });

  it("edits a note, queues a sent one again, and leaves the queue alone when nothing changes", () => {
    const sent = markSent(queue({}), snapshotOf(queue({})), 500);
    expect(sent[0]?.sentAt).toBe(500);
    const edited = editNote(sent, "n1", "  Rename it  ", 600);
    expect(edited[0]).toMatchObject({ text: "Rename it", updatedAt: 600 });
    expect("sentAt" in the(edited[0])).toBe(false);
    expect(editNote(sent, "n1", "Check this", 600)).toBe(sent);
    expect(editNote(sent, "n1", "   ", 600)).toBe(sent);
    expect(editNote(sent, "missing", "Other", 600)).toBe(sent);
    expect(editNote(sent, "n1", "x".repeat(MAX_NOTE_TEXT + 9), 600)[0]?.text).toHaveLength(MAX_NOTE_TEXT);
  });

  it("lists unsent notes, of one file when asked, in queue order", () => {
    const notes = markSent(queue({}, { path: "b.ts" }, { text: "Third" }), [{ id: "n1", text: "Check this", updatedAt: undefined }], 9);
    expect(unsentNotes(notes).map((n) => n.id)).toEqual(["n2", "n3"]);
    expect(unsentNotes(notes, "src/a.ts").map((n) => n.id)).toEqual(["n3"]);
    expect(unsentNotes(notes, "none.ts")).toEqual([]);
  });

  it("marks sent only the notes that still read as delivered", () => {
    const notes = queue({}, { text: "Second" }, { text: "Third" });
    const delivered = snapshotOf(notes.slice(0, 2));
    const during = editNote(notes, "n2", "Second, reworded", 300);
    const after = markSent(during, delivered, 400);
    expect(after.map((n) => n.sentAt)).toEqual([400, undefined, undefined]);
    expect(after[1]).toBe(during[1]);
    expect(markSent(during, [], 400)).toBe(during);
    expect(markSent(during, [{ id: "gone", text: "x", updatedAt: undefined }], 400)).toBe(during);
  });

  it("clears sent notes, unsent notes and one note", () => {
    const notes = markSent(queue({}, { text: "Second" }), [{ id: "n1", text: "Check this", updatedAt: undefined }], 9);
    expect(clearSent(notes).map((n) => n.id)).toEqual(["n2"]);
    expect(clearUnsent(notes).map((n) => n.id)).toEqual(["n1"]);
    expect(removeNote(notes, "n2").map((n) => n.id)).toEqual(["n1"]);
    expect(removeNote(notes, "missing")).toBe(notes);
    expect(clearSent(queue({}))).toHaveLength(1);
    const unsent = queue({});
    expect(clearSent(unsent)).toBe(unsent);
  });

  it("marks a note stale when its patch changed or cannot be read, and fresh when it matches again", () => {
    const notes = [...queue({}, { path: "b.ts", patchHash: "hb" }), ...addNote([], comment({ patchHash: "hs" }), "staged", 1, "s1")];
    const unstagedA = patchKey({ scope: "unstaged", path: "src/a.ts" });
    const stale = applyStale(notes, new Map([[unstagedA, "h2"]]));
    expect(stale.map((n) => n.stale)).toEqual([true, undefined, undefined]);
    expect(stale[1]).toBe(notes[1]);
    expect(applyStale(stale, new Map([[unstagedA, "h2"]]))).toBe(stale);
    const fresh = applyStale(stale, new Map([[unstagedA, "h1"]]));
    expect("stale" in the(fresh[0])).toBe(false);
    expect(applyStale(notes, new Map([[patchKey({ scope: "unstaged", path: "b.ts" }), null]]))[1]?.stale).toBe(true);
    expect(applyStale(notes, new Map())).toBe(notes);
    // The same path in another scope is another patch.
    expect(patchKey({ scope: "staged", path: "src/a.ts" })).not.toBe(unstagedA);
    expect(applyStale(notes, new Map([[patchKey({ scope: "staged", path: "src/a.ts" }), "other"]])).map((n) => n.stale)).toEqual([undefined, undefined, true]);
  });

  it("counts unsent, sent, stale unsent and the files with unsent notes", () => {
    let notes = queue({}, { text: "Second" }, { path: "b.ts", patchHash: "hb" }, { path: "c.ts", patchHash: "hc" });
    notes = applyStale(notes, new Map([[patchKey({ scope: "unstaged", path: "src/a.ts" }), "moved"], [patchKey({ scope: "unstaged", path: "c.ts" }), "moved"]]));
    notes = markSent(notes, snapshotOf(notes.filter((n) => n.id === "n1" || n.id === "n4")), 9);
    expect(noteCounts(notes)).toEqual({ unsent: 2, sent: 2, stale: 1, files: 2 });
    expect(noteCounts([])).toEqual({ unsent: 0, sent: 0, stale: 0, files: 0 });
  });
});

describe("pinned texts for a batch of notes", () => {
  it("makes no pin for no notes and one pin for a few", () => {
    expect(notePins([])).toEqual([]);
    const notes = queue({}, { text: "Second" });
    const pins = notePins(notes);
    expect(pins).toHaveLength(1);
    expect(pins[0]?.content).toBe(commentsContext(notes));
    expect(pins[0]?.notes).toEqual(notes);
  });

  it("splits a long batch into whole, parseable chunks in order", () => {
    const notes = queue(...Array.from({ length: 40 }, (_, i) => ({ text: `${i} ${"w".repeat(300)}`, line: i + 1 })));
    const pins = notePins(notes);
    expect(pins.length).toBeGreaterThan(1);
    for (const p of pins) {
      expect(p.content.length).toBeLessThanOrEqual(NOTE_PIN_BUDGET);
      expect(parsed(p.content).map((n) => n.text)).toEqual(p.notes.map((n) => n.text));
    }
    expect(pins.flatMap((p) => p.notes)).toEqual(notes);
  });

  it.each([["backticks", "`"], ["quotes", '"'], ["line breaks", "\n"]])("shrinks the pinned copy of one note made of %s, never the queued note", (_name, char) => {
    const notes = queue({ text: `a${char.repeat(MAX_NOTE_TEXT - 2)}b`, excerpt: `c${char.repeat(MAX_NOTE_EXCERPT - 2)}d` });
    const original = structuredClone(notes);
    const pins = notePins(notes);
    expect(pins).toHaveLength(1);
    const only = the(pins[0]);
    expect(only.content.length).toBeLessThanOrEqual(NOTE_PIN_BUDGET);
    const sent = the(parsed(only.content)[0]);
    expect(sent.text.length).toBeGreaterThan(0);
    expect(the(notes[0]).text.startsWith(sent.text.replace(/…$/, ""))).toBe(true);
    expect(only.notes).toEqual(original);
    expect(only.notes[0]).toBe(notes[0]);
    expect(notes).toEqual(original);
  });

  it("shortens a path too long for one pin from the front, keeping the file's name and the queued note", () => {
    const path = `${"`".repeat(900)}/deep/file.ts`;
    const notes = queue({ path });
    const only = the(notePins(notes)[0]);
    expect(only.content.length).toBeLessThanOrEqual(NOTE_PIN_BUDGET);
    const sent = the(parsed(only.content)[0]);
    expect(sent.path.startsWith("…")).toBe(true);
    expect(sent.path.endsWith("/deep/file.ts")).toBe(true);
    expect(sent.text).toBe("Check this");
    expect(the(notes[0]).path).toBe(path);
  });

  it("stillPending: only while every note of the snapshot is queued, unsent and unchanged", () => {
    const notes = queue({}, { line: 5, text: "Second" });
    const snapshot = snapshotOf(notes);
    expect(stillPending(notes, snapshot)).toBe(true);
    expect(stillPending(editNote(notes, the(notes[1]).id, "Reworded", 900), snapshot)).toBe(false);
    expect(stillPending(removeNote(notes, the(notes[0]).id), snapshot)).toBe(false);
    expect(stillPending(markSent(notes, snapshot.slice(0, 1), 900), snapshot)).toBe(false);
    expect(stillPending(notes, [])).toBe(true);
  });

  it("gives a queue to one send at a time and does not evict a queue that is being sent", () => {
    reviewNoteQueues.reset();
    const sent = reviewNoteQueues.key("sending", "/r");
    reviewNoteQueues.update(sent, () => queue({}));
    expect(reviewNoteQueues.beginSend(sent)).toBe(true);
    expect(reviewNoteQueues.beginSend(sent)).toBe(false);
    expect(reviewNoteQueues.beginSend(reviewNoteQueues.key("other", "/r"))).toBe(true);
    for (let i = 0; i < MAX_QUEUES + 2; i++) reviewNoteQueues.update(reviewNoteQueues.key(`c${i}`, "/r"), () => queue({}));
    expect(reviewNoteQueues.get(sent)).toHaveLength(1);
    reviewNoteQueues.endSend(sent);
    expect(reviewNoteQueues.beginSend(sent)).toBe(true);
    reviewNoteQueues.reset();
    expect(reviewNoteQueues.beginSend(sent)).toBe(true);
    reviewNoteQueues.reset();
  });

  it("keeps a small budget for every chunk, with an oversized note on its own", () => {
    const notes = queue({ text: "Short" }, { text: "`".repeat(400) }, { text: "After" });
    const pins = notePins(notes, 700);
    expect(pins.map((p) => p.notes.map((n) => n.id))).toEqual([["n1"], ["n2"], ["n3"]]);
    for (const p of pins) expect(p.content.length).toBeLessThanOrEqual(700);
  });

  it("labels pins with their part and file", () => {
    expect(pinLabel(1, 1)).toBe("Diff review comments");
    expect(pinLabel(2, 3)).toBe("Diff review comments (2 of 3)");
    expect(pinLabel(1, 1, "src/a.ts")).toBe("Diff review comments · src/a.ts");
    expect(pinLabel(1, 2, "src/a.ts")).toBe("Diff review comments · src/a.ts (1 of 2)");
    const long = pinLabel(12, 20, `${"deep/".repeat(40)}file.ts`);
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long.endsWith("file.ts (12 of 20)")).toBe(true);
  });
});

describe("what a chat can still take whole", () => {
  const cut = "…[cut]";
  const chunks = (count: number) => notePins(queue(...Array.from({ length: count * 9 }, (_, i) => ({ text: `${i} ${"w".repeat(320)}`, line: i + 1 })))).map((p) => p.content);
  const lastText = (content: string) => the(parsed(content).at(-1)).text;

  it("fits exactly the chunks the prompt shows whole", () => {
    for (const existing of [[], [pin("x".repeat(9_000), 90)], [pin("x".repeat(2_500), 90), pin("y".repeat(2_500), 91)]] as PinnedContextItem[][]) {
      const contents = chunks(6);
      expect(contents.length).toBeGreaterThan(5);
      const fit = pinsThatFit(existing, contents);
      expect(fit).toBeGreaterThan(0);
      expect(fit).toBeLessThan(contents.length);
      const block = pinnedContextBlock([...existing, ...contents.slice(0, fit).map(pin)]);
      expect(block).toContain(lastText(the(contents[fit - 1])));
      expect(block.split(cut).length - 1).toBe(existing.filter((p) => p.content.length > 4_000).length);
      const over = pinnedContextBlock([...existing, ...contents.slice(0, fit + 1).map(pin)]);
      expect(over.includes(lastText(the(contents[fit]))) && over.split(cut).length === block.split(cut).length).toBe(false);
    }
  });

  it("holds the prompt's limits", () => {
    const small = Array.from({ length: 20 }, (_, i) => pin("x", i));
    expect(pinsThatFit(small, ["y"])).toBe(0);
    expect(pinsThatFit(small.slice(0, 19), ["y", "z"])).toBe(1);
    expect(pinnedContextBlock([...small, pin("unique-twenty-first", 20)])).not.toContain("unique-twenty-first");
    expect(pinsThatFit([], ["a".repeat(3_000), "b".repeat(3_000), "c".repeat(3_000)])).toBe(3);
    const full = Array.from({ length: 4 }, (_, i) => pin("x".repeat(4_000), i));
    expect(pinsThatFit(full, ["y"])).toBe(0);
    expect(pinnedContextBlock([...full, pin("unique-over-total", 9)])).not.toContain("unique-over-total");
    expect(pinsThatFit([pin("x".repeat(4_000)), pin("x".repeat(4_000), 1)], Array.from({ length: 3 }, () => "n".repeat(3_600)))).toBe(2);
    expect(pinsThatFit([], [])).toBe(0);
    // An item at the prompt's own per-item bound is shown whole; one over it is cut.
    expect(pinnedContextBlock([pin("x".repeat(4_000))])).not.toContain(cut);
    expect(pinnedContextBlock([pin("x".repeat(4_001))])).toContain(cut);
    expect(NOTE_PIN_BUDGET).toBeLessThan(4_000);
  });
});

describe("the session's queues", () => {
  beforeEach(() => reviewNoteQueues.reset());
  const add = (id: string) => (notes: ReviewNote[]) => addNote(notes, comment(), "unstaged", 1, id);

  it("stores by chat and repository and tells subscribers of changes only", () => {
    const key = reviewNoteQueues.key("chat", "/r");
    expect(key).not.toBe(reviewNoteQueues.key("chat", "/other"));
    expect(key).not.toBe(reviewNoteQueues.key("other", "/r"));
    expect(reviewNoteQueues.key("chat", undefined)).toBe(reviewNoteQueues.key("chat", ""));
    expect(reviewNoteQueues.get(key)).toEqual([]);
    const heard = vi.fn();
    const off = reviewNoteQueues.subscribe(key, heard);
    const stored = reviewNoteQueues.update(key, add("n1"));
    expect(reviewNoteQueues.get(key)).toBe(stored);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenLastCalledWith(stored);
    expect(reviewNoteQueues.update(key, (notes) => notes)).toBe(stored);
    expect(heard).toHaveBeenCalledTimes(1);
    off();
    reviewNoteQueues.update(key, add("n2"));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(reviewNoteQueues.get(key)).toHaveLength(2);
  });

  it("forgets an emptied queue and a dropped one, and only that one", () => {
    const key = reviewNoteQueues.key("chat", "/r");
    const other = reviewNoteQueues.key("chat", "/other");
    const heard = vi.fn();
    reviewNoteQueues.subscribe(key, heard);
    expect(reviewNoteQueues.update(key, () => [])).toEqual([]);
    expect(heard).not.toHaveBeenCalled();
    reviewNoteQueues.update(key, add("n1"));
    reviewNoteQueues.update(other, add("o1"));
    reviewNoteQueues.update(key, clearUnsent);
    expect(heard).toHaveBeenLastCalledWith([]);
    expect(reviewNoteQueues.get(key)).toEqual([]);
    reviewNoteQueues.update(key, add("n2"));
    reviewNoteQueues.drop(key);
    expect(heard).toHaveBeenLastCalledWith([]);
    expect(reviewNoteQueues.get(key)).toEqual([]);
    expect(reviewNoteQueues.get(other)).toHaveLength(1);
    const calls = heard.mock.calls.length;
    reviewNoteQueues.drop(key);
    expect(heard).toHaveBeenCalledTimes(calls);
  });

  it("evicts the oldest queue no pane shows once there are too many, never a shown one", () => {
    const keyOf = (i: number) => reviewNoteQueues.key(`chat${i}`, "/r");
    reviewNoteQueues.subscribe(keyOf(0), () => {});
    for (let i = 0; i < MAX_QUEUES; i++) reviewNoteQueues.update(keyOf(i), add(`n${i}`));
    reviewNoteQueues.update(keyOf(MAX_QUEUES), add("new"));
    expect(reviewNoteQueues.get(keyOf(0))).toHaveLength(1);
    expect(reviewNoteQueues.get(keyOf(1))).toEqual([]);
    expect(reviewNoteQueues.get(keyOf(2))).toHaveLength(1);
    expect(reviewNoteQueues.get(keyOf(MAX_QUEUES))).toHaveLength(1);
  });

  it("reset clears queues and listeners", () => {
    const key = reviewNoteQueues.key("chat", "/r");
    const heard = vi.fn();
    reviewNoteQueues.subscribe(key, heard);
    reviewNoteQueues.update(key, add("n1"));
    reviewNoteQueues.reset();
    expect(reviewNoteQueues.get(key)).toEqual([]);
    reviewNoteQueues.update(key, add("n2"));
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
