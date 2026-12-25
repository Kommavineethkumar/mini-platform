// Pre-mended in Files (settings.html#premended, STA-17): the words and the one button of a failed save's three-part card.
// "What is safe" says the file was not written only where every step before the host's write refused, and names a
// checkpoint only when App.tsx found one with the opened version.
import { describe, expect, it } from "vitest";
import { filesDiskUntouched, filesSaveFailureCard, filesSaveFailureKind, UNVERIFIED_SAVE } from "../src/saveFailure";

const host = (code: string, message: string) => Object.assign(new Error(message), { code });
const worker = (message: string) => host("worker_error", message);
const card = (error: unknown, checkpoint = false, disk?: "same" | "unsure" | "gone" | "noFolder") => filesSaveFailureCard({ name: "notes.md", error, checkpoint, disk });

describe("which kind of failed save", () => {
  it.each([
    [worker("The file changed since you opened it. Review the current file before saving again."), "changed"],
    // A guarded save's refusal now carries `conflict` (Stain, round seventy-one); the card reads it the same.
    [host("conflict", "The file changed since you opened it. Review the current file before saving again."), "changed"],
    [new Error(UNVERIFIED_SAVE), "unverified"],
    [worker("Writes are limited to 1.9 MB."), "tooBig"],
    [worker("This file is too large to checkpoint. The 1 MiB storage limit includes JSON quotes and escapes."), "checkpointTooBig"],
    [worker("notes.md is not a regular file and cannot be written here."), "notFile"],
    [host("internal", "write /w/notes.md: No space left on device (os error 28)"), "full"],
    [host("internal", "There is not enough space on the disk. (os error 112)"), "full"],
    [host("forbidden", "write /w/notes.md: Permission denied (os error 13)"), "readonly"],
    [host("internal", "Read-only file system (os error 30)"), "readonlyDisk"],
    [host("capability_not_granted", "host.fs write not granted"), "appReadOnly"],
    [host("forbidden", "dev.mini.files only has read access to this folder"), "appReadOnly"],
    [host("not_found", "/w/gone does not exist"), "gone"],
    [host("network_error", "Failed to fetch"), "host"],
    [host("timeout", "timed out"), "host"],
    [worker("something odd"), "other"],
  ] as const)("%s is %s", (error, kind) => {
    expect(filesSaveFailureKind(error)).toBe(kind);
  });
});

describe("what is safe", () => {
  it("says nothing was written only when a refusal came before the host's write", () => {
    for (const k of ["changed", "unverified", "tooBig", "checkpointTooBig", "notFile", "readonly", "readonlyDisk", "appReadOnly", "gone"] as const) {
      expect(filesDiskUntouched(k, undefined)).toBe(true);
    }
    expect(filesDiskUntouched("full", host("internal", "No space left on device"))).toBe(false);
    expect(filesDiskUntouched("host", host("timeout", "timed out"))).toBe(false);
    expect(filesDiskUntouched("other", worker("odd"))).toBe(false);
    expect(filesDiskUntouched("other", host("internal", "odd"))).toBe(false);
    expect(filesDiskUntouched("other", host("forbidden", "outside the workspace"))).toBe(true);
  });

  it("a refusal before the write says so", () => {
    const c = card(worker("The file changed since you opened it. Review the current file before saving again."));
    expect(c.title).toBe("Files could not save notes.md");
    expect(c.safe).toBe("Your edits are still open here. Files did not write anything to notes.md.");
    expect(c.happened).toContain("changed on disk, or was moved or removed, since you opened it");
    expect(c.action).toBe("compare");
  });

  it("a file that is not there any more is not one to compare with: a copy keeps the edits", () => {
    const stale = worker("The file changed since you opened it. Review the current file before saving again.");
    const gone = card(stale, false, "gone");
    expect(gone.kind).toBe("gone");
    expect(gone.happened).toBe("notes.md was moved, renamed or removed, so there was nothing to save into.");
    expect(gone.action).toBe("copy");
    expect(card(stale, false, "noFolder").action).toBe("copyText");
  });

  it("a full disk says the old version is still there only when the file was read again and is it", () => {
    const full = host("internal", "No space left on device (os error 28)");
    const unread = card(full);
    expect(unread.happened).toBe("The disk is full, so Files could not save notes.md.");
    expect(unread.safe).toBe("Your edits are still open here.");
    const same = card(full, true, "same");
    expect(same.safe).toBe("Your edits are still open here. The version of notes.md you opened is still on the disk.");
    expect(same.happened).not.toContain("incomplete");
    expect(same.action).toBe("retry");
    expect(same.todo).toBe("Free some space on this disk, then press Try again.");
    expect(card(host("timeout", "timed out"), false, "same").safe).toBe("Your edits are still open here."); // it may still be being written
  });

  it("a file that is not as it was never counts as safe, and a checkpoint is named only when one was found", () => {
    const full = host("internal", "No space left on device (os error 28)");
    const without = card(full, false, "unsure");
    expect(without.safe).toBe("Your edits are still open here.");
    expect(without.happened).toContain("may now be incomplete");
    expect(without.action).toBe("compare");
    expect(without.todo).toContain("Compare with disk before deciding how to recover");
    expect(card(full, true, "unsure").safe).toBe("Your edits are still open here. Files has a checkpoint of notes.md as you opened it, under Checkpoints.");
  });

  it("a lost connection claims nothing about the disk", () => {
    const c = card(host("network_error", "Failed to fetch"));
    expect(c.safe).toBe("Your edits are still open here.");
    expect(c.happened).toContain("cannot tell whether the save happened");
  });
});

describe("the one thing to do", () => {
  it("leaves permission and size to the person, with no button", () => {
    const perm = card(host("capability_not_granted", "not granted"));
    expect(perm.action).toBeUndefined();
    expect(perm.todo).toContain("Library › Installed");
    expect(card(worker("Writes are limited to 1.9 MB.")).action).toBeUndefined();
  });

  it("offers a copy where the same file cannot take the save, and the text where there is no folder to save into", () => {
    expect(card(worker("This file is too large to checkpoint.")).action).toBe("copy");
    expect(card(new Error(UNVERIFIED_SAVE)).action).toBe("copy");
    expect(card(host("forbidden", "Permission denied (os error 13)")).action).toBe("copy");
    expect(card(host("not_found", "gone")).action).toBe("copyText");
    expect(card(host("internal", "Read-only file system")).action).toBe("copyText");
  });

  it("keeps the raw words behind Details, and no em dashes in what it says", () => {
    const c = card(worker("something odd"));
    expect(c.details).toBe("something odd");
    expect(c.happened).toBe("Mini could not save notes.md. The reason is under Details.");
    for (const e of [worker("x"), host("not_found", "y"), host("internal", "No space left on device")]) {
      const all = card(e);
      expect([all.title, all.happened, all.safe, all.todo].join(" ")).not.toMatch(/—/);
    }
  });
});
