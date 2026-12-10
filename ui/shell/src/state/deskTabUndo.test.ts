// Tab for the desk, Undo of a finished move: the pure part (state/deskTabUndo.ts). A step's reverse is known only for a page Tab
// opened in a tab of its own (close that tab) and an action whose answer carries the app's own undo that Tab may run; the move
// has Undo only when every step has one, and they run last step first.
import { describe, expect, it } from "vitest";
import type { DeskStep } from "./deskTab";
import { reverseOfAction, reverseOfPage, reverseWords, tabToClose, undoOffer, undoWords, type Reverse } from "./deskTabUndo";

const BROWSER = "dev.mini.browser";
const NOTES = "dev.mini.notes";
const page = (url: string, pane = "b1"): Extract<DeskStep, { kind: "navigate" }> => ({ kind: "navigate", at: 0, appId: BROWSER, appName: "Browser", ...(pane ? { pane } : {}), url });
const add: Extract<DeskStep, { kind: "action" }> = { kind: "action", at: 0, appId: NOTES, appName: "Notes", action: "notes.appendLine.v1", title: "Add a line", sideEffect: "local", input: { text: "Row 5" } };
const DEFS = [
  { id: "notes.revisions.restore.v1", title: "Restore an earlier version of a note", sideEffect: "local" as const },
  { id: "notes.delete.v1", title: "Delete a note", sideEffect: "local" as const },
  { id: "notes.export.v1", title: "Export a note", sideEffect: "external" as const },
  { id: "notes.mystery.v1", title: "Mystery", sideEffect: "unknown" as never },
];

describe("a page's reverse", () => {
  it("closes the tab Tab opened, knowing which tabs were there before", () => {
    expect(reverseOfPage(page("https://ex.com/43"), ["t1"])).toEqual({ kind: "close", appId: BROWSER, appName: "Browser", pane: "b1", url: "https://ex.com/43", before: ["t1"] });
  });
  it("has none when a tab already showed the page, or the pane is not known", () => {
    expect(reverseOfPage(page("https://ex.com/43"), null)).toContain("already open");
    expect(reverseOfPage(page("https://ex.com/43", ""), [])).toContain("which pane");
  });
  it("finds the one new tab at that page, else the one new tab of that pane, and never a private, pinned or agent's tab", () => {
    const r = reverseOfPage(page("https://ex.com/43"), ["t1"]) as Extract<Reverse, { kind: "close" }>;
    const t = (id: string, url: string, extra: Record<string, unknown> = {}) => ({ id, appId: BROWSER, url, ownerInstance: "b1", ...extra });
    expect(tabToClose(r, [t("t1", "https://ex.com/43"), t("t2", "https://ex.com/43")])?.id).toBe("t2");
    expect(tabToClose(r, [t("t1", "https://ex.com/42"), t("t2", "https://ex.com/43?ref=1")])?.id).toBe("t2");
    expect(tabToClose(r, [t("t2", "https://ex.com/43?a"), t("t3", "https://ex.com/43?b")])).toBeNull();
    expect(tabToClose(r, [t("t2", "https://ex.com/43", { private: true })])).toBeNull();
    expect(tabToClose(r, [t("t2", "https://ex.com/43", { pinned: true })])).toBeNull();
    expect(tabToClose(r, [t("t2", "https://ex.com/43", { state: { agent: true } })])).toBeNull();
    expect(tabToClose(r, [{ ...t("t2", "https://ex.com/43"), appId: "dev.mini.other" }])).toBeNull();
    expect(tabToClose(r, [])).toBeNull();
  });
});

describe("an action's reverse", () => {
  it("is the app's own undo from the answer, when the app lists it and Tab may run it", () => {
    const r = reverseOfAction(add, { undo: { action: "notes.revisions.restore.v1", input: { id: "n1" }, title: "Put it back" } }, DEFS);
    expect(r).toEqual({ kind: "action", line: "Put it back", step: { kind: "action", at: 0, appId: NOTES, appName: "Notes", action: "notes.revisions.restore.v1", title: "Restore an earlier version of a note", sideEffect: "local", input: { id: "n1" } } });
    expect(reverseWords(r as Reverse)).toBe("Put it back");
  });
  it("is none without an undo, with one the app does not list, or with one Tab never runs (delete, external, unknown)", () => {
    expect(reverseOfAction(add, {}, DEFS)).toBe("Notes gave no way to take back “Add a line”");
    expect(reverseOfAction(add, { undo: { action: "notes.gone.v1" } }, DEFS)).toContain("no longer lists");
    expect(reverseOfAction(add, { undo: { action: "notes.revisions.restore.v1" } }, undefined)).toContain("no longer lists");
    expect(reverseOfAction(add, { undo: { action: "notes.delete.v1", input: { id: "n1" } } }, DEFS)).toContain("a step Tab never runs");
    expect(reverseOfAction(add, { undo: { action: "notes.export.v1" } }, DEFS)).toContain("reaches outside this device");
    expect(reverseOfAction(add, { undo: { action: "notes.mystery.v1" } }, DEFS)).toContain("cannot tell");
    expect(reverseOfAction(add, { undo: { action: "notes.revisions.restore.v1", input: { token: "x" } } }, DEFS)).toContain("gave no way");
  });
});

describe("the move's Undo", () => {
  it("only when every step has a reverse, last step first", () => {
    const close = reverseOfPage(page("https://ex.com/43"), []) as Reverse;
    const back = reverseOfAction(add, { undo: { action: "notes.revisions.restore.v1" } }, DEFS) as Reverse;
    const o = undoOffer([back, close]);
    expect(o).toEqual({ ok: true, reverses: [close, back] });
    expect(o.ok && undoWords(o)).toBe("Close ex.com/43 in Browser, then Restore an earlier version of a note");
    expect(undoOffer([back, "it can't"])).toEqual({ ok: false, why: "it can't" });
    expect(undoOffer([])).toEqual({ ok: false, why: "nothing was done" });
  });
});
