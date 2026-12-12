import { describe, expect, it } from "vitest";
import { conflictSentence, DIVIDER, detect, resolve } from "../src/conflict";
import { MAX_TEXT } from "../src/core";

const base = { seq: 3, text: "hello" };

describe("detect", () => {
  it("concurrent edits: a teammate's newer text over my unsynced edit is a conflict that keeps both texts", () => {
    const v = detect({ base, remote: { seq: 4, text: "hello dana", by: "Dana" }, mine: "hello me", unsynced: true });
    expect(v).toEqual({ kind: "conflict", mine: "hello me", theirs: "hello dana", by: "Dana", deleted: false });
  });
  it("a teammate's edit with nothing of mine waiting is adopted", () => {
    expect(detect({ base, remote: { seq: 4, text: "new" }, mine: "hello", unsynced: false })).toEqual({ kind: "adopt", text: "new" });
  });
  it("offline then reconnect: the queued edit meets a newer remote version", () => {
    expect(detect({ base, remote: { seq: 9, text: "theirs", by: "Dana" }, mine: "mine offline", unsynced: true }).kind).toBe("conflict");
  });
  it("offline then reconnect: no remote change means my queued edit goes through", () => {
    expect(detect({ base, remote: { seq: 3, text: "hello" }, mine: "mine offline", unsynced: true })).toEqual({ kind: "none" });
  });
  it("my own queued write, and its acknowledged echo, are not a teammate's edit", () => {
    expect(detect({ base, remote: { text: "mine", pending: true }, mine: "mine", unsynced: true })).toEqual({ kind: "none" });
    expect(detect({ base: { ...base, saved: "mine v1" }, remote: { seq: 5, text: "mine v1" }, mine: "mine v2", unsynced: true })).toEqual({ kind: "none" });
  });
  it("delete versus late write: a delete over unsaved edits is a conflict; with nothing unsaved it is not", () => {
    expect(detect({ base, remote: null, mine: "typing", unsynced: true })).toEqual({ kind: "conflict", mine: "typing", theirs: "", deleted: true });
    expect(detect({ base, remote: null, mine: "hello", unsynced: false })).toEqual({ kind: "none" });
  });
  it("versions that differ only in kind (or pin) are not a divergence: the text is all that is compared", () => {
    // A teammate reclassified the note (a newer seq, the same text) while I have unsaved typing: nothing to choose. My
    // save is then made on the room's latest entry (collab.ts `update`), so it keeps their kind under my text.
    expect(detect({ base, remote: { seq: 4, text: "hello", by: "Dana" }, mine: "hello me", unsynced: true })).toEqual({ kind: "none" });
    // And with nothing of mine waiting there is no text to adopt either.
    expect(detect({ base, remote: { seq: 4, text: "hello", by: "Dana" }, mine: "hello", unsynced: false })).toEqual({ kind: "none" });
  });
  it("an identical edit is no conflict", () => {
    expect(detect({ base, remote: { seq: 4, text: "same" }, mine: "same", unsynced: true })).toEqual({ kind: "none" });
  });
  it("old entries without a version: compared by text", () => {
    expect(detect({ base: { text: "hello" }, remote: { text: "hello" }, mine: "x", unsynced: true })).toEqual({ kind: "none" });
    expect(detect({ base: { text: "hello" }, remote: { text: "changed" }, mine: "x", unsynced: true }).kind).toBe("conflict");
    expect(detect({ base: undefined, remote: { text: "changed" }, mine: "x", unsynced: true }).kind).toBe("conflict");
    expect(detect({ base: undefined, remote: { text: "changed" }, mine: "x", unsynced: false }).kind).toBe("adopt");
  });
  it("an older or equal sequence is already seen", () => {
    expect(detect({ base, remote: { seq: 2, text: "old" }, mine: "x", unsynced: true })).toEqual({ kind: "none" });
  });
});

describe("resolve", () => {
  it("counts JSON-escaped text when both versions cannot fit a shared entry", () => {
    const mine = "\\".repeat(18_000), theirs = "\\".repeat(18_001);
    expect(resolve("both", mine, theirs).ok).toBe(false);
    expect(resolve("mine", mine, theirs)).toEqual({ ok: true, text: mine });
  });
  it("keeps mine, theirs, or both (theirs below mine, divided)", () => {
    expect(resolve("mine", "a", "b")).toEqual({ ok: true, text: "a" });
    expect(resolve("theirs", "a", "b")).toEqual({ ok: true, text: "b" });
    expect(resolve("both", "a", "b")).toEqual({ ok: true, text: `a${DIVIDER}b` });
  });
  it("refuses a combination that no longer fits a note, instead of cutting text", () => {
    const r = resolve("both", "a".repeat(MAX_TEXT - 1), "b".repeat(10));
    expect(r.ok).toBe(false);
  });
});

describe("conflictSentence", () => {
  it("names the person and the situation", () => {
    expect(conflictSentence("Dana", false, true)).toBe("Dana edited this note while you were offline.");
    expect(conflictSentence(undefined, false, false)).toBe("Someone edited this note while you were editing it.");
    expect(conflictSentence("Dana", true, false)).toBe("Dana deleted this note while you had unsaved changes.");
  });
});
