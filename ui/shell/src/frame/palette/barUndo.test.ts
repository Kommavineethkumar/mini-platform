import { describe, expect, it } from "vitest";
import type { ActionInfo } from "@mini/types";
import { UNDO_INPUT_MAX, UNDO_TTL_MS, barUndo, forgetBarUndo, isUndoKey, keepUndo, recordBarUndo, undoAction, undoItem, undoOf, undoOfItem } from "./barUndo";

const NOTES = "dev.mini.notes";
const act = (id: string, sideEffect: ActionInfo["sideEffect"], appId = NOTES): ActionInfo =>
  ({ id, appId, appName: "Notes", title: id === "notes.delete.v1" ? "Delete a note" : id, sideEffect, handler: "worker", input: { type: "object", properties: {} } }) as unknown as ActionInfo;
const must = <T>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`${what} is not there`); return v; };
const CATALOG = [act("notes.delete.v1", "destructive"), act("notes.restore.v1", "local"), act("notes.share.v1", "external"), act("files.trash.v1", "local", "dev.mini.files")];
const ran = { id: "notes.create.v1", appId: NOTES, appName: "Notes", title: "Create a note" };

describe("an action's undo hint", () => {
  it("reads the action, its input and its line", () => {
    expect(undoOf({ id: "n_1", undo: { action: "notes.delete.v1", input: { id: "n_1", expectedUpdatedAt: 5 }, title: "Move “Standup” to Trash" } }))
      .toEqual({ action: "notes.delete.v1", input: { id: "n_1", expectedUpdatedAt: 5 }, line: "Move “Standup” to Trash" });
    expect(undoOf({ undo: { action: "notes.restore.v1" } })).toEqual({ action: "notes.restore.v1", input: {}, line: null });
  });

  it("reads Files' hints, whose input nests a path and a content hash, never the file's text", () => {
    const restore = { action: "files.checkpoint.restore.v1", input: { id: "cp_1", review: { path: "docs/a.md", currentHash: "f1eff9f9a5a8626d" } }, title: "Put “a.md” back as it was before the write" };
    expect(undoOf({ path: "docs/a.md", bytes: 3, checkpointId: "cp_1", undo: restore })).toEqual({ action: restore.action, input: restore.input, line: restore.title });
    expect(undoOf({ path: "docs/c.md", from: "docs/a.md", undo: { action: "files.rename.v1", input: { path: "docs/c.md", name: "a.md" }, title: "Rename “c.md” back to “a.md”" } })?.action).toBe("files.rename.v1");
    expect(undoOf({ bookmarks: [], undo: { action: "files.bookmark.add.v1", input: { path: "src" }, title: "Bookmark “src” again" } })?.line).toBe("Bookmark “src” again");
  });

  it("reads the Editor's hint for a write over a file, an id, the path and a hash, and offers it under the Editor", () => {
    const hint = { action: "editor.write.undo.v1", input: { id: "uw_3f1c9a2e-7b44-4d0e-9c1a-5e6f7a8b9c0d", path: "src/util.ts", writtenHash: "h1234567890123456" }, title: "Put “util.ts” back as it was before the write" };
    expect(undoOf({ path: "src/util.ts", bytes: 12, undo: hint })).toEqual({ action: hint.action, input: hint.input, line: hint.title });
    const editor = act("editor.write.undo.v1", "local", "dev.mini.editor");
    const u = must(keepUndo(null, { id: "editor.write.v1", appId: "dev.mini.editor", appName: "Editor", title: "Write a workspace file" }, { undo: hint }, { workspace: "ws", now: 1_000, id: "u1" }));
    expect(undoAction(u, [...CATALOG, editor], "ws", 2_000)).toBe(editor);
    expect(undoAction(u, CATALOG, "ws", 2_000)).toBeNull(); // an Editor that no longer lists it offers nothing
  });

  it("reads Recipes' hint for a pause, the routine's id and how the pause left it, and offers it under Recipes", () => {
    const hint = { action: "recipes.routine.resume.v1", input: { id: "rt_1", expectedRoutine: { updatedAt: 1_733_780_000_000, enabled: false } }, title: "Turn “Morning sweep” back on" };
    expect(undoOf({ routine: { id: "rt_1", enabled: false }, undo: hint })).toEqual({ action: hint.action, input: hint.input, line: hint.title });
    const resume = act("recipes.routine.resume.v1", "local", "dev.mini.recipes");
    const u = must(keepUndo(null, { id: "recipes.routine.pause.v1", appId: "dev.mini.recipes", appName: "Recipes", title: "Pause a routine" }, { undo: hint }, { workspace: "ws", now: 1_000, id: "u1" }));
    expect(undoAction(u, [...CATALOG, resume], "ws", 2_000)).toBe(resume);
  });

  it("makes the line one plain line of at most 80 characters", () => {
    expect(undoOf({ undo: { action: "a.b", title: "Put\nback‮ it" } })?.line).toBe("Put back it");
    expect([...(undoOf({ undo: { action: "a.b", title: "x".repeat(200) } })?.line ?? "")]).toHaveLength(80);
  });

  it("is no undo when malformed, too large or holding a secret", () => {
    for (const out of [null, "done", { undo: "notes.delete.v1" }, { undo: { action: "" } }, { undo: { action: "has space" } }, { undo: { action: "a.b", input: [1] } },
      { undo: { action: "a.b", input: { text: "x".repeat(UNDO_INPUT_MAX) } } }, { undo: { action: "a.b", input: { password: "hunter2" } } },
      { undo: { action: "a.b", input: { nested: { apiToken: "t" } } } }, { undo: { action: "a.b", input: { card: "4111 1111 1111 1111" } } },
      // Round two hundred and fifteen: a card number however its digits are separated, under any key.
      { undo: { action: "a.b", input: { note: "4242.4242.4242.4242" } } }, { undo: { action: "a.b", input: { list: ["4242/4242/4242/4242"] } } },
      { undo: { action: "a.b", input: { note: "4242 4242-4242.4242" } } }, { undo: { action: "a.b", input: { note: "Paid with 4242_4242_4242_4242 today" } } }]) {
      expect(undoOf(out)).toBeNull();
    }
    // A date, an address or a version in the input still leaves the undo.
    for (const note of ["On 10.12.2026 at 10.30", "192.168.1.1", "10.0.19045.4291"]) expect(undoOf({ undo: { action: "a.b", input: { note } } }), note).not.toBeNull();
  });
});

describe("the bar's one undo", () => {
  const ctx = { workspace: "ws", now: 1_000, id: "u1" };
  it("keeps the newest change's undo, and an older one when the newest has none", () => {
    const a = must(keepUndo(null, ran, { undo: { action: "notes.delete.v1", input: { id: "n_1" } } }, ctx), "undo");
    expect(a).toMatchObject({ id: "u1", appId: NOTES, appName: "Notes", from: "Create a note", action: "notes.delete.v1", workspace: "ws", at: 1_000 });
    expect(keepUndo(a, ran, { id: "n_2" }, { ...ctx, id: "u2" })).toBe(a);
    expect(keepUndo(a, ran, { undo: { action: "notes.restore.v1" } }, { ...ctx, id: "u3" })?.id).toBe("u3");
  });

  it("is offered only as the app's own listed action, in its workspace, for ten minutes, and never one that sends", () => {
    const u = must(keepUndo(null, ran, { undo: { action: "notes.restore.v1" } }, ctx), "undo");
    expect(undoAction(u, CATALOG, "ws", 1_000)?.id).toBe("notes.restore.v1");
    expect(undoAction(u, CATALOG, "ws", 1_000 + UNDO_TTL_MS - 1)?.id).toBe("notes.restore.v1");
    expect(undoAction(u, CATALOG, "ws", 1_000 + UNDO_TTL_MS)).toBeNull();
    expect(undoAction(u, CATALOG, "other", 1_000)).toBeNull();
    expect(undoAction(u, [], "ws", 1_000)).toBeNull();
    expect(undoAction({ ...u, action: "files.trash.v1" }, CATALOG, "ws", 1_000)).toBeNull();
    expect(undoAction({ ...u, action: "notes.share.v1" }, CATALOG, "ws", 1_000)).toBeNull();
    expect(undoAction(null, CATALOG, "ws", 1_000)).toBeNull();
  });

  it("reads as one row that names the change, what the undo does, where and when", () => {
    const u = must(keepUndo(null, ran, { undo: { action: "notes.delete.v1", title: "Move “Standup” to Trash" } }, ctx), "undo");
    const row = undoItem(u, must(CATALOG[0], "catalog"), 61_000);
    expect(row.title).toBe("Undo Create a note");
    expect(row.sub).toBe("Move “Standup” to Trash · Notes · 1m ago");
    expect(undoOfItem(row)?.action.id).toBe("notes.delete.v1");
    expect(undoItem({ ...u, line: null }, must(CATALOG[0], "catalog"), 61_000).sub?.startsWith("Delete a note · Notes")).toBe(true);
    expect(undoOfItem({ id: "answer:x", kind: "view", title: "x" })).toBeNull();
  });

  it("⌘Z or Ctrl+Z alone is the key", () => {
    expect(isUndoKey({ key: "z", code: "KeyZ", altKey: false, shiftKey: false }, true)).toBe(true);
    expect(isUndoKey({ key: "z", code: "KeyZ", altKey: false, shiftKey: false }, false)).toBe(false);
    expect(isUndoKey({ key: "Z", code: "KeyZ", altKey: false, shiftKey: true }, true)).toBe(false);
    expect(isUndoKey({ key: "Ω", code: "KeyZ", altKey: true, shiftKey: false }, true)).toBe(false);
  });

  it("lives in memory: recorded, then forgotten once used", () => {
    forgetBarUndo();
    recordBarUndo(ran, { undo: { action: "notes.restore.v1" } }, "ws", 5);
    const id = must(barUndo.value, "the bar undo").id;
    forgetBarUndo("not-it");
    expect(barUndo.value?.id).toBe(id);
    forgetBarUndo(id);
    expect(barUndo.value).toBeNull();
  });
});
