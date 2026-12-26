// Pre-mended's failed-save card in Editor (settings.html#premended, STA-17): the words, what is said to be safe, and the one
// button, for each kind of failure the host gives (crates/mini-caps fs.rs "write", util.rs io_err).
import { describe, expect, it } from "vitest";
import { diskUntouched, saveFailureCard, saveFailureKind } from "../src/saveFailure";

const host = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("which failure it is", () => {
  it("reads the host's codes and the operating system's own words", () => {
    expect(saveFailureKind(host("internal", "file: No space left on device (os error 28)"))).toBe("full");
    expect(saveFailureKind(host("internal", "file: There is not enough space on the disk. (os error 112)"))).toBe("full");
    expect(saveFailureKind(host("internal", "file: Disk quota exceeded (os error 122)"))).toBe("full");
    expect(saveFailureKind(host("internal", "file: Read-only file system (os error 30)"))).toBe("readonlyDisk");
    expect(saveFailureKind(host("forbidden", "file: permission denied by the operating system"))).toBe("readonly");
    expect(saveFailureKind(host("forbidden", "this app only has read access to its folders"))).toBe("appReadOnly");
    expect(saveFailureKind(host("capability_not_granted", "host.fs"))).toBe("appReadOnly");
    expect(saveFailureKind(host("invalid_input", "content is larger than 10 MB"))).toBe("tooBig");
    expect(saveFailureKind(host("not_found", "the folder does not exist (pass createDirs to create it)"))).toBe("gone");
    expect(saveFailureKind(host("network_error", "Could not reach the Mini host"))).toBe("host");
    expect(saveFailureKind(host("forbidden", "that path is outside the app's folders"))).toBe("other");
    expect(saveFailureKind(new Error("something odd"))).toBe("other");
    expect(saveFailureKind("a bare string")).toBe("other");
  });

  it("does not take a number alone for a full disk (the same number means other things elsewhere)", () => {
    expect(saveFailureKind(host("internal", "file: Directory not empty (os error 39)"))).toBe("other");
    expect(saveFailureKind(host("internal", "file: Host is down (os error 112)"))).toBe("other");
  });
});

describe("what is safe", () => {
  it("calls the file on disk unchanged only when the failure came before the host opened it", () => {
    const full = host("internal", "file: No space left on device (os error 28)");
    expect(diskUntouched("full", full, true)).toBe(false); // it may have been written in place
    expect(diskUntouched("full", full, false)).toBe(true); // the check before the write failed: nothing was written
    expect(diskUntouched("readonly", host("forbidden", "file: permission denied by the operating system"), true)).toBe(true);
    expect(diskUntouched("readonlyDisk", host("internal", "file: Read-only file system (os error 30)"), true)).toBe(true);
    expect(diskUntouched("host", host("network_error", "gone"), true)).toBe(false);
    expect(diskUntouched("other", new Error("odd"), true)).toBe(false);
  });

  it("a full disk says the last saved version is still there when the file was read again and is as it was", () => {
    const c = saveFailureCard({ name: "notes.md", error: host("internal", "file: No space left on device (os error 28)"), wrote: true, kept: true, still: true });
    expect(c.happened).toBe("This computer's disk is full, so notes.md could not be written.");
    expect(c.safe).toBe("Your edits are still open in this tab, and Editor keeps a copy of them on this device. The last saved version of notes.md is still on the disk.");
    expect(c.action).toBe("retry");
    expect(saveFailureCard({ name: "a", error: host("network_error", "gone"), wrote: true, kept: false, still: true }).safe).not.toContain("still on the disk");
  });

  it("a full disk after which the file is not as it was says it may be incomplete, and claims no safety for it", () => {
    const c = saveFailureCard({ name: "notes.md", error: host("internal", "file: No space left on device (os error 28)"), wrote: true, kept: true });
    expect(c.title).toBe("Editor could not save notes.md");
    expect(c.happened).toBe("This computer's disk is full, so Mini stopped writing notes.md part way. The file on disk may now be incomplete.");
    expect(c.safe).toBe("Your edits are still open in this tab, and Editor keeps a copy of them on this device.");
    expect(c.safe).not.toContain("not changed");
    expect(c.todo).toBe("Free some space on this disk, then press Try again.");
    expect(c.action).toBe("retry");
    expect(c.details).toBe("file: No space left on device (os error 28)");
  });

  it("says a copy is kept on this device only when it was", () => {
    const c = saveFailureCard({ name: "a.txt", error: host("network_error", "Could not reach the Mini host"), wrote: true, kept: false });
    expect(c.safe).toBe("Your edits are still open in this tab.");
    expect(c.happened).toBe("Editor could not reach Mini to save a.txt.");
    expect(c.action).toBe("retry");
  });
});

describe("the one thing to do", () => {
  it("a file the system will not let Mini write offers Save a copy, and says the file was not changed", () => {
    const c = saveFailureCard({ name: "a.txt", error: host("forbidden", "file: permission denied by the operating system"), wrote: true, kept: true });
    expect(c.happened).toBe("The operating system did not let Mini write to a.txt. The file or its folder may be read-only.");
    expect(c.safe).toBe("Your edits are still open in this tab, and Editor keeps a copy of them on this device. a.txt on disk was not changed.");
    expect(c.action).toBe("copy");
  });

  it("read-only access for Editor is named and left to the person: no button widens it", () => {
    const c = saveFailureCard({ name: "a.txt", error: host("forbidden", "this app only has read access to its folders"), wrote: true, kept: false });
    expect(c.happened).toBe("Editor has read-only access to your workspace folder, so it cannot save.");
    expect(c.todo).toContain("Library › Installed");
    expect(c.action).toBeUndefined();
  });

  it("a read-only disk and a file too large have no button, because no press of Mini's would help", () => {
    expect(saveFailureCard({ name: "a.txt", error: host("internal", "file: Read-only file system (os error 30)"), wrote: true, kept: false }).action).toBeUndefined();
    const big = saveFailureCard({ name: "a.txt", error: host("invalid_input", "content is larger than 10 MB"), wrote: true, kept: false });
    expect(big.happened).toBe("a.txt is larger than the 10 MB Mini can save at once.");
    expect(big.action).toBeUndefined();
  });

  it("a file or folder that is gone offers Save a copy", () => {
    const c = saveFailureCard({ name: "a.txt", error: host("not_found", "file: not found"), wrote: false, kept: true });
    expect(c.kind).toBe("gone");
    expect(c.action).toBe("copy");
    expect(c.safe).toContain("a.txt on disk was not changed.");
  });

  it("anything else keeps the host's words behind Details and offers Try again", () => {
    const c = saveFailureCard({ name: "a.txt", error: new Error("disk full"), wrote: true, kept: false });
    expect(c.kind).toBe("other");
    expect(c.happened).toBe("Mini could not save a.txt. The reason is under Details.");
    expect(c.details).toBe("disk full");
    expect(c.action).toBe("retry");
  });

  it("writes in sentence case with no em dashes", () => {
    const kinds = [
      host("internal", "No space left on device"), host("internal", "Read-only file system"), host("forbidden", "permission denied"),
      host("forbidden", "only has read access"), host("invalid_input", "larger than 10 MB"), host("not_found", "x"), host("network_error", "x"), new Error("x"),
    ];
    for (const error of kinds) {
      const c = saveFailureCard({ name: "a.txt", error, wrote: true, kept: true });
      for (const line of [c.title, c.happened, c.safe, c.todo]) expect(line).not.toContain("—");
    }
  });
});
