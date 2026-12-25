// Pre-mended in Notes (STA-17): a failed save of a note on this device is said as the three-part card. The card's "what is
// safe" line claims the saved note is unchanged only where the store refused before or instead of writing; a lost connection
// or an unplaceable error claims only that the text is still open. Each button is one the person presses.
import { describe, expect, it } from "vitest";
import { noteSaveFailureCard, noteSaveFailureKind, savedNoteUntouched } from "../src/saveFailure";

const err = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("noteSaveFailureKind", () => {
  it("reads the host's codes and the worker's and store's own words", () => {
    expect(noteSaveFailureKind(err("internal", "storage error: database or disk is full"))).toBe("full");
    expect(noteSaveFailureKind(err("internal", "storage error: attempt to write a readonly database"))).toBe("readonly");
    // What the store says today (`db_err` in crates/mini-store).
    expect(noteSaveFailureKind(err("internal", "Mini could not save because the disk is full. Free some space and try again."))).toBe("full");
    expect(noteSaveFailureKind(err("internal", "Mini could not save because its data folder is read-only."))).toBe("readonly");
    expect(noteSaveFailureKind(err("worker_error", '"text" is too long (max 200000 characters)'))).toBe("tooLong");
    expect(noteSaveFailureKind(err("invalid_input", "value is larger than 1 MB"))).toBe("tooBig");
    expect(noteSaveFailureKind(err("capability_not_granted", "storage.kv not granted"))).toBe("noStorage");
    expect(noteSaveFailureKind(err("worker_error", "No note with id n_1"))).toBe("gone");
    expect(noteSaveFailureKind(err("worker_error", "That note is in Trash. Restore it to change it."))).toBe("trashed");
    expect(noteSaveFailureKind(err("network_error", "Failed to fetch"))).toBe("host");
    expect(noteSaveFailureKind(err("timeout", "took too long"))).toBe("host");
    expect(noteSaveFailureKind(err("internal", "something odd"))).toBe("other");
    expect(noteSaveFailureKind("plain words")).toBe("other");
    expect(noteSaveFailureKind(null)).toBe("other");
  });

  it("vouches for the saved note only where the write never landed", () => {
    for (const k of ["full", "readonly", "tooLong", "tooBig", "noStorage", "gone", "trashed"] as const) expect(savedNoteUntouched(k)).toBe(true);
    expect(savedNoteUntouched("host")).toBe(false);
    expect(savedNoteUntouched("other")).toBe(false);
  });
});

describe("noteSaveFailureCard", () => {
  it("a full disk: says the saved note is unchanged and offers Try again", () => {
    const c = noteSaveFailureCard({ error: err("internal", "storage error: database or disk is full"), isNew: false });
    expect(c.title).toBe("Notes could not save your changes");
    expect(c.happened).toBe("This computer's disk is full, so Mini could not store the note.");
    expect(c.safe).toBe("Your text is still open here. The note as it was last saved is unchanged.");
    expect(c.todo).toBe("Free some space on this computer, then press Try again.");
    expect(c.action).toBe("retry");
    expect(c.details).toBe("internal: storage error: database or disk is full");
  });

  it("a new note that could not be made says no note was made", () => {
    const c = noteSaveFailureCard({ error: err("internal", "storage error: database or disk is full"), isNew: true });
    expect(c.title).toBe("Notes could not save this new note");
    expect(c.safe).toBe("Your text is still open here. No note was made, so nothing else changed.");
  });

  it("a lost connection claims nothing about the stored note", () => {
    const c = noteSaveFailureCard({ error: err("network_error", "Failed to fetch"), isNew: false });
    expect(c.safe).toBe("Your text is still open here.");
    expect(c.happened).toContain("may not have landed");
    expect(c.action).toBe("retry");
    const other = noteSaveFailureCard({ error: new Error("odd"), isNew: true });
    expect(other.safe).toBe("Your text is still open here.");
    expect(other.happened).toBe("Mini could not save the note. The reason is under Details.");
    expect(other.details).toBe("odd");
  });

  it("too long or too large: no button, since saving again cannot help until the note is shorter", () => {
    const long = noteSaveFailureCard({ error: err("worker_error", '"text" is too long (max 200000 characters)'), isNew: false });
    expect(long.happened).toBe("This note is longer than the 200,000 characters Notes can save.");
    expect(long.action).toBeUndefined();
    expect(long.todo).toContain("Notes saves again as you type.");
    const big = noteSaveFailureCard({ error: err("invalid_input", "value is larger than 1 MB"), isNew: false });
    expect(big.happened).toBe("This note is larger than the 1 MB Notes can save at once.");
    expect(big.action).toBeUndefined();
  });

  it("no storage permission: names where to allow it and never offers to change it", () => {
    const c = noteSaveFailureCard({ error: err("capability_not_granted", "not granted"), isNew: false });
    expect(c.todo).toBe("To save notes, allow storage for Notes in Library › Installed.");
    expect(c.action).toBeUndefined();
  });

  it("a note deleted or moved to Trash since: offers only to copy the text, and makes no claim about a note that is gone", () => {
    const gone = noteSaveFailureCard({ error: err("worker_error", "No note with id n_1"), isNew: false });
    expect(gone.action).toBe("copy");
    expect(gone.safe).toBe("Your text is still open here.");
    const trashed = noteSaveFailureCard({ error: err("worker_error", "That note is in Trash. Restore it to change it."), isNew: false });
    expect(trashed.action).toBe("copy");
    expect(trashed.todo).toBe("Copy the text, then restore the note from Trash or paste the text into a new note.");
  });

  it("writes no em dashes", () => {
    const kinds = [err("internal", "database or disk is full"), err("internal", "readonly database"), err("worker_error", '"text" is too long'),
      err("invalid_input", "value is larger than 1 MB"), err("capability_not_granted", ""), err("worker_error", "No note with id x"),
      err("worker_error", "That note is in Trash."), err("timeout", ""), new Error("x")];
    for (const e of kinds) {
      const c = noteSaveFailureCard({ error: e, isNew: false });
      expect([c.title, c.happened, c.safe, c.todo].join(" ")).not.toMatch(/—/);
    }
  });
});
