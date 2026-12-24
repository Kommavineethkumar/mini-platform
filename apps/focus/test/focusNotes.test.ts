import { describe, expect, it } from "vitest";
import { cleanNote, newNote, noRoom, NOTE_MAX, noteProblem, NOTES_ALL, NOTES_EACH, notesFor, notesFrom, notesProblem, outdated, readBy, readId, readValue, sorted, type NoteEntry, type ReadEntry } from "../src/focusNotes";

const NOW = Date.UTC(2026, 11, 24, 9), DAY = 86_400_000;
const note = (by: string, to: string, text = "Tea?", o: Partial<NoteEntry> = {}): NoteEntry => ({ id: `${by}:1`, by, at: NOW, value: { to, toName: `${to} name`, name: `${by} name`, text }, ...o });

describe("a note", () => {
  it("is one short line, with who it is for and what the two are called, and nothing about the block", () => {
    expect(newNote("ben", "Ben", { id: "asha", name: "Asha" }, "  Tea \n at four? ", "x1")).toEqual({ id: "ben:x1", value: { to: "asha", toName: "Asha", name: "Ben", text: "Tea at four?" } });
    expect(newNote("ben", "Ben", { id: "asha", name: "Asha" }, " \n ", "x1")).toBeNull();
    expect(newNote("ben", "Ben", { id: "ben", name: "Ben" }, "Hi", "x1")).toBeNull();
  });
  it("is cut at its length, never in half a character, and cannot turn the text round it about", () => {
    const long = cleanNote(`${"a".repeat(NOTE_MAX - 1)}🫖🫖`);
    expect(long).toBe("a".repeat(NOTE_MAX - 1));
    expect(cleanNote("a\u202Eb\u0000c")).toBe("a b c");
    // The plain mark of right-to-left writing is part of the words.
    expect(cleanNote("שלום\u200F!")).toBe("שלום\u200F!");
    const n = newNote("b", "x".repeat(500), { id: "a", name: "y".repeat(500) }, "z".repeat(900), "t");
    expect(noteProblem("b:t", n?.value)).toBeNull();
  });
  it("is dropped when it is not one", () => {
    const good = { to: "a", toName: "", name: "", text: "x" };
    expect(noteProblem("b:1", good)).toBeNull();
    for (const bad of [null, "x", [], { ...good, to: "" }, { ...good, to: 4 }, { ...good, to: "a".repeat(201) }, { ...good, text: "" }, { ...good, text: " \n" }, { ...good, text: "x".repeat(NOTE_MAX + 1) }, { ...good, name: undefined }, { ...good, toName: "x".repeat(201) }]) expect(noteProblem("b:1", bad)).not.toBeNull();
  });
});

describe("whose it is", () => {
  it("comes from who wrote it to the Portal, never from what it says", () => {
    const e = [note("ben", "asha"), note("cara", "asha", "From Ben", { value: { to: "asha", toName: "Asha", name: "Ben", text: "From Ben" }, at: NOW + 1 })];
    expect(notesFor(e, "asha", NOW).map((n) => [n.with, n.who])).toEqual([["ben", "ben name"], ["cara", "Ben"]]);
    expect(notesFrom(e, "ben", NOW).map((n) => [n.with, n.who, n.text])).toEqual([["asha", "asha name", "Tea?"]]);
  });
  it("one that somebody else wrote over is nobody's any more", () => {
    const e = [note("cara", "asha", "Forged", { id: "ben:1" })];
    expect(notesFor(e, "asha", NOW)).toEqual([]);
    expect(notesFrom(e, "ben", NOW)).toEqual([]);
    expect(notesFrom(e, "cara", NOW)).toEqual([]);
  });
  it("shows nobody a note between two others", () => {
    const e = [note("ben", "asha")];
    expect([...notesFor(e, "vic", NOW), ...notesFrom(e, "vic", NOW)]).toEqual([]);
  });
});

describe("bounds", () => {
  it("one person can have so many waiting, and a place so many", () => {
    const many = (n: number, by: (i: number) => string) => Array.from({ length: n }, (_, i) => note(by(i), "asha", "x", { id: `${by(i)}:${i}` }));
    expect(noRoom(many(NOTES_EACH - 1, () => "ben"), "ben")).toBeNull();
    expect(noRoom(many(NOTES_EACH, () => "ben"), "ben")).toBe("mine");
    expect(noRoom(many(NOTES_EACH, () => "ben"), "cara")).toBeNull();
    expect(noRoom(many(NOTES_ALL, (i) => `u${i}`), "cara")).toBe("all");
  });
  it("after a week a note is not shown, and only the two it was between take it away", () => {
    const old = note("ben", "asha", "x", { at: NOW - 7 * DAY }), young = note("ben", "asha", "y", { id: "ben:2", at: NOW - 6 * DAY });
    expect(notesFor([old, young], "asha", NOW).map((n) => n.id)).toEqual(["ben:2"]);
    expect(outdated([old, young], "ben", NOW)).toEqual(["ben:1"]);
    expect(outdated([old, young], "asha", NOW)).toEqual(["ben:1"]);
    expect(outdated([old, young], "vic", NOW)).toEqual([]);
    expect(outdated([{ ...old, pending: true }], "ben", NOW)).toEqual([]);
  });
});

describe("one that was read", () => {
  const read = (by: string, to: string, note = `${to}:1`, o: Partial<ReadEntry> = {}): ReadEntry => ({ id: readId(note), by, at: NOW, value: readValue({ with: to }, `${by} name`), ...o });
  it("leaves who read it and for whom, never what it said, and an older Focus drops the entry", () => {
    expect(read("asha", "ben")).toMatchObject({ id: "read:ben:1", value: { read: "ben", name: "asha name" } });
    expect(notesProblem("read:ben:1", read("asha", "ben").value)).toBeNull();
    expect(noteProblem("read:ben:1", read("asha", "ben").value)).not.toBeNull();
    for (const bad of [null, {}, { read: "", name: "" }, { read: "ben" }, { read: "ben", name: "x".repeat(201) }, note("ben", "asha").value]) expect(notesProblem("read:ben:1", bad)).not.toBeNull();
    expect(notesProblem("ben:1", read("asha", "ben").value)).not.toBeNull();
    expect(notesProblem("ben:1", note("ben", "asha").value)).toBeNull();
    const { notes, reads } = sorted([note("ben", "asha"), read("asha", "cara")]);
    expect([notes.length, reads.length]).toEqual([1, 1]);
  });
  it("is told by person, once the note is gone, for a week", () => {
    const e = [read("bo", "ben", "ben:3", { at: NOW - 1 }), read("asha", "ben", "ben:1"), read("asha", "ben", "ben:2"), read("asha", "ben", "ben:4", { at: NOW - 7 * DAY })];
    expect(readBy([], e, "ben", NOW)).toEqual([{ id: "bo", name: "bo name", ids: ["read:ben:3"] }, { id: "asha", name: "asha name", ids: ["read:ben:1", "read:ben:2"] }]);
    expect(readBy([note("ben", "asha")], e, "ben", NOW).flatMap((r) => r.ids)).toEqual(["read:ben:3", "read:ben:2"]);
    expect(readBy([], e, "asha", NOW)).toEqual([]);
    for (const who of ["ben", "asha"]) expect(outdated(e, who, NOW)).toEqual(["read:ben:4"]);
    expect(outdated(e, "vic", NOW)).toEqual([]);
  });
});
