// The bar knows the pane, Files' dry runs (src/barPreview.ts): what Files would draw for each of its changing actions, worked
// out only from what the view holds, and the one sentence it tells the bar.
import { describe, expect, it } from "vitest";
import { checkActionPreview } from "@mini/types";
import manifest from "../manifest.json";
import { changeFromDiff, changeOf, dryRowMark, dryUndo, DRY_LINES, filesDryRun, lineCount, MAX_BOOKMARKS, type FilesDryContext } from "../src/barPreview";
import type { Checkpoint, FileEntry } from "../src/core";
import { unifiedDiff } from "../src/core";

/** The value, or a thrown error naming what was missing, in place of a non-null assertion. */
const must = <T,>(v: T | null | undefined): T => {
  if (v == null) throw new Error("expected a value");
  return v;
};

const entry = (path: string, kind = "file"): FileEntry => ({ path, name: must(path.split("/").at(-1)), kind, size: 10, mtime: 1, hidden: false, blocked: false });
const cp = (id: string, path: string, label = "Before write"): Checkpoint => ({ id, path, hash: "h", contentKey: `k${id}`, size: 5, createdAt: Date.UTC(2026, 11, 10, 10, 42), label });
const ctx = (over: Partial<FilesDryContext> = {}): FilesDryContext => ({
  folder: "docs", entries: [entry("docs/draft.md"), entry("docs/old.md"), entry("docs/assets", "dir")],
  selection: "docs/draft.md", text: "one\ntwo\nthree\n", dirty: false, bookmarks: [], checkpoints: [], inspected: null, ...over,
});
const ask = (action: string, input: Record<string, string | number | boolean>) => ({ action, input });

describe("rename", () => {
  it("names the old and the new name and marks the row", () => {
    const r = must(filesDryRun(ask("files.rename.v1", { path: "docs/draft.md", name: "final.md" }), ctx()));
    expect(r.run).toMatchObject({ kind: "rename", from: "docs/draft.md", to: "docs/final.md", state: "ok", dir: false });
    expect(r.label).toBe("“draft.md” would be renamed “final.md”, in the same folder");
    expect(dryRowMark(r.run, "docs")).toEqual({ path: "docs/draft.md", ghost: false, name: "final.md" });
  });
  it("says a folder moves with everything in it", () => {
    expect(must(filesDryRun(ask("files.rename.v1", { path: "docs/assets", name: "media" }), ctx())).label).toBe("The folder “assets” would be renamed “media”, with everything in it");
  });
  it("warns when the name is taken, unchanged or the row is gone", () => {
    expect(must(filesDryRun(ask("files.rename.v1", { path: "docs/draft.md", name: "old.md" }), ctx())).run).toMatchObject({ state: "taken" });
    expect(must(filesDryRun(ask("files.rename.v1", { path: "docs/draft.md", name: "draft.md" }), ctx())).run).toMatchObject({ state: "same" });
    expect(must(filesDryRun(ask("files.rename.v1", { path: "docs/gone.md", name: "x.md" }), ctx())).label).toContain("would likely fail");
  });
  it("cannot check a folder that is not on screen, and says so", () => {
    const r = must(filesDryRun(ask("files.rename.v1", { path: "src/app.ts", name: "main.ts" }), ctx()));
    expect(r.run).toMatchObject({ state: "unseen" });
    expect(dryRowMark(r.run, "docs")).toBeNull();
  });
  it("says what the worker would refuse: a separator, a secret name, leaving the workspace, the workspace itself", () => {
    expect(must(filesDryRun(ask("files.rename.v1", { path: "docs/draft.md", name: "a/b.md" }), ctx())).run.kind).toBe("refused");
    expect(must(filesDryRun(ask("files.rename.v1", { path: "docs/draft.md", name: ".env" }), ctx())).label).toMatch(/^Files would refuse this rename/);
    expect(must(filesDryRun(ask("files.rename.v1", { path: "../etc/passwd", name: "x" }), ctx())).run.kind).toBe("refused");
    expect(must(filesDryRun(ask("files.rename.v1", { path: "/", name: "x" }), ctx())).run.kind).toBe("refused");
  });
  it("draws nothing until both inputs are typed", () => {
    expect(filesDryRun(ask("files.rename.v1", { path: "docs/draft.md" }), ctx())).toBeNull();
  });
});

describe("create", () => {
  it("draws a ghost row in the folder on screen", () => {
    const r = must(filesDryRun(ask("files.create.v1", { path: "docs/new.md", content: "# Title\nbody\n" }), ctx()));
    expect(r.run).toMatchObject({ kind: "create", state: "ok", lines: 2 });
    expect(r.label).toBe("“new.md” would be created in “docs”, with 2 lines");
    expect(dryRowMark(r.run, "docs")).toEqual({ path: "docs/new.md", ghost: true, name: "new.md" });
  });
  it("says an existing name stops it, and an empty file is empty", () => {
    expect(must(filesDryRun(ask("files.create.v1", { path: "docs/old.md" }), ctx())).label).toBe("“old.md” is already in this folder, so nothing would be created");
    expect(must(filesDryRun(ask("files.create.v1", { path: "top.md" }), ctx())).label).toBe("“top.md” would be created in the workspace folder, empty");
  });
});

describe("write", () => {
  it("shows the changed lines of the open file", () => {
    const r = must(filesDryRun(ask("files.write.v1", { path: "docs/draft.md", content: "one\n2\nthree\nfour\n" }), ctx()));
    expect(r.label).toBe("“draft.md” would change: 2 lines added, 1 taken away");
    expect(r.run).toMatchObject({ kind: "write", state: "change", checkpoint: true, dirty: false });
    if (r.run.kind !== "write") throw new Error("not a write");
    expect(must(r.run.change).lines).toEqual([{ sign: "+", text: "2" }, { sign: "-", text: "two" }, { sign: "+", text: "four" }]);
  });
  it("says when nothing would change, and when the open file has unsaved edits", () => {
    expect(must(filesDryRun(ask("files.write.v1", { path: "docs/draft.md", content: "one\ntwo\nthree\n" }), ctx())).run).toMatchObject({ state: "same" });
    expect(must(filesDryRun(ask("files.write.v1", { path: "docs/draft.md", content: "x" }), ctx({ dirty: true }))).run).toMatchObject({ dirty: true });
  });
  it("tells a new file, a file not open and a folder not on screen apart", () => {
    expect(must(filesDryRun(ask("files.write.v1", { path: "docs/new.md", content: "a\nb" }), ctx())).run).toMatchObject({ state: "new", checkpoint: false, lines: 2 });
    expect(must(filesDryRun(ask("files.write.v1", { path: "docs/old.md", content: "a" }), ctx())).label).toBe("“old.md” would be replaced with 1 line");
    expect(must(filesDryRun(ask("files.write.v1", { path: "src/a.ts", content: "a", checkpoint: false }), ctx())).run).toMatchObject({ state: "unseen", checkpoint: false });
    expect(must(filesDryRun(ask("files.write.v1", { path: "docs/assets", content: "a" }), ctx())).run.kind).toBe("refused");
  });
  it("counts every change but lists only the first few, and gives up on a very long file", () => {
    const before = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
    const after = Array.from({ length: 20 }, (_, i) => `LINE ${i}`).join("\n");
    const c = must(changeOf(before, after));
    expect(c.added + c.removed).toBe(40);
    expect(c.lines).toHaveLength(DRY_LINES);
    expect(c.more).toBe(40 - DRY_LINES);
    expect(changeOf(Array.from({ length: 700 }, () => "x").join("\n"), "y")).toBeNull();
    expect(must(filesDryRun(ask("files.write.v1", { path: "docs/draft.md", content: "y" }), ctx({ text: Array.from({ length: 700 }, () => "x").join("\n") }))).run).toMatchObject({ state: "large" });
  });
  it("says only lines added when the open file is empty", () => {
    expect(changeOf("", "a\nb\n")).toMatchObject({ added: 2, removed: 0 });
    expect(changeOf("", "a")).toEqual({ added: 1, removed: 0, lines: [{ sign: "+", text: "a" }], more: 0 });
    expect(changeOf("a\nb", "")).toMatchObject({ added: 0, removed: 2 });
    expect(must(filesDryRun(ask("files.write.v1", { path: "docs/draft.md", content: "a" }), ctx({ text: "" }))).label).toBe("“draft.md” would change: 1 line added");
  });
  it("never reads a file that is not open: a binary or unread preview counts as not open", () => {
    expect(must(filesDryRun(ask("files.write.v1", { path: "docs/draft.md", content: "a" }), ctx({ text: undefined }))).run).toMatchObject({ state: "replace" });
  });
});

describe("restore", () => {
  const diff = unifiedDiff("old one\nkept\n", "new one\nkept\nextra\n");
  it("reads the comparison the person opened backwards: what is there now goes, what the checkpoint held comes back", () => {
    const r = must(filesDryRun(ask("files.checkpoint.restore.v1", { id: "cp_1" }), ctx({ checkpoints: [cp("cp_1", "docs/draft.md")], inspected: { id: "cp_1", diff } })));
    expect(r.label).toBe("“draft.md” would go back to “Before write”: 1 line added, 2 taken away");
    if (r.run.kind !== "restore") throw new Error("not a restore");
    expect(must(r.run.change).lines).toEqual([{ sign: "-", text: "new one" }, { sign: "+", text: "old one" }, { sign: "-", text: "extra" }]);
    expect(dryRowMark(r.run, "docs")).toEqual({ path: "docs/draft.md", ghost: false, name: null });
  });
  it("names the checkpoint without lines when its comparison is not open, and says when it lists no such checkpoint", () => {
    expect(must(filesDryRun(ask("files.checkpoint.restore.v1", { id: "cp_1" }), ctx({ checkpoints: [cp("cp_1", "docs/draft.md")] }))).label).toBe("“draft.md” would go back to the checkpoint “Before write”");
    expect(must(filesDryRun(ask("files.checkpoint.restore.v1", { id: "cp_1" }), ctx({ checkpoints: [cp("cp_1", "a.md")], inspected: { id: "cp_2", diff } }))).run).toMatchObject({ change: null });
    expect(must(filesDryRun(ask("files.checkpoint.restore.v1", { id: "cp_9" }), ctx())).run).toMatchObject({ path: null });
  });
  it("does not trust a comparison it cannot read", () => {
    expect(changeFromDiff("Diff too large to display safely.", true)).toBeNull();
    expect(changeFromDiff(`${unifiedDiff("a", "b")}\n… diff truncated`, true)).toBeNull();
  });
});

describe("checkpoints and bookmarks", () => {
  it("keeps a checkpoint of a file, not a folder", () => {
    expect(must(filesDryRun(ask("files.checkpoint.create.v1", { path: "docs/draft.md", label: "Before refactor" }), ctx())).label).toBe("A checkpoint of “draft.md” as it is now would be kept, named “Before refactor”");
    expect(must(filesDryRun(ask("files.checkpoint.create.v1", { path: "docs/assets" }), ctx())).run).toMatchObject({ state: "folder" });
  });
  it("says when a bookmark would change nothing, or would not be kept past the limit", () => {
    expect(must(filesDryRun(ask("files.bookmark.add.v1", { path: "docs" }), ctx())).label).toBe("“docs” would join the folder bookmarks");
    expect(must(filesDryRun(ask("files.bookmark.add.v1", { path: "docs" }), ctx({ bookmarks: ["docs"] }))).run).toMatchObject({ state: "already" });
    expect(must(filesDryRun(ask("files.bookmark.add.v1", { path: "docs" }), ctx({ bookmarks: Array.from({ length: MAX_BOOKMARKS }, (_, i) => `f${i}`) }))).run).toMatchObject({ state: "full" });
    expect(must(filesDryRun(ask("files.bookmark.remove.v1", { path: "docs" }), ctx())).run).toMatchObject({ state: "absent" });
    expect(must(filesDryRun(ask("files.bookmark.remove.v1", { path: "docs" }), ctx({ bookmarks: ["docs"] }))).label).toBe("“docs” would leave the folder bookmarks");
  });
});

describe("whether Undo in the bar could take it back", () => {
  const undo = (action: string, input: Record<string, string | number | boolean>, over: Partial<FilesDryContext> = {}) => dryUndo(must(filesDryRun(ask(action, input), ctx(over))).run);
  it("names the way back for each change Files answers with an undo", () => {
    expect(undo("files.rename.v1", { path: "docs/draft.md", name: "final.md" })).toBe("For 10 minutes, Undo in the bar can rename it back, if the old name is still free.");
    expect(undo("files.write.v1", { path: "docs/draft.md", content: "one\n" })).toBe("For 10 minutes, Undo in the bar can put it back from that checkpoint, if nothing else changes it first.");
    expect(undo("files.write.v1", { path: "notes/x.md", content: "one\n" })).toContain("If the file is already there, Undo in the bar can put it back");
    expect(undo("files.checkpoint.restore.v1", { id: "cp_1" }, { checkpoints: [cp("cp_1", "docs/draft.md")] })).toBe("For 10 minutes, Undo in the bar can put the file back as it is now, if nothing else changes it first.");
    expect(undo("files.bookmark.add.v1", { path: "docs" })).toBe("For 10 minutes, Undo in the bar can remove the bookmark again.");
    expect(undo("files.bookmark.remove.v1", { path: "docs" }, { bookmarks: ["docs"] })).toBe("For 10 minutes, Undo in the bar can bookmark it again.");
  });
  it("does not promise Undo for an unseen checkpoint or when the file may have to be recreated", () => {
    expect(undo("files.checkpoint.restore.v1", { id: "not-listed" })).toBeNull();
    expect(undo("files.checkpoint.restore.v1", { id: "cp_1" }, { checkpoints: [cp("cp_1", "docs/gone.md")] })).toBe(
      "If the file still exists, Undo in the bar can put it back as it is now for 10 minutes, if nothing else changes it first. Undo can't take a recreated file away.",
    );
  });
  it("says a new file or a write with no checkpoint can't be taken back", () => {
    expect(undo("files.create.v1", { path: "docs/new.md" })).toBe("For 10 minutes, Undo in the bar can move the new file to Trash, if nothing else changes it first.");
    expect(undo("files.write.v1", { path: "docs/new.md", content: "x" })).toBe("For 10 minutes, Undo in the bar can move the new file to Trash, if nothing else changes it first.");
    expect(undo("files.write.v1", { path: "docs/draft.md", content: "x", checkpoint: false })).toBe("With no checkpoint kept first, Undo in the bar can't take this write back.");
  });
  it("says nothing when nothing would change, or Files would refuse", () => {
    expect(undo("files.write.v1", { path: "docs/draft.md", content: "one\ntwo\nthree\n" })).toBeNull();
    expect(undo("files.rename.v1", { path: "docs/draft.md", name: "old.md" })).toBeNull();
    expect(undo("files.rename.v1", { path: "docs/gone.md", name: "x.md" })).toBeNull();
    expect(undo("files.create.v1", { path: "docs/old.md" })).toBeNull();
    expect(undo("files.bookmark.add.v1", { path: "docs" }, { bookmarks: ["docs"] })).toBeNull();
    expect(undo("files.checkpoint.create.v1", { path: "docs/draft.md" })).toBeNull();
    expect(undo("files.rename.v1", { path: "../x", name: "y" })).toBeNull();
    const same = unifiedDiff("kept\n", "kept\n");
    expect(undo("files.checkpoint.restore.v1", { id: "cp_1" }, { checkpoints: [cp("cp_1", "docs/draft.md")], inspected: { id: "cp_1", diff: same } })).toBeNull();
  });
});

describe("the edges", () => {
  it("draws nothing for reads, searches and actions it does not know", () => {
    expect(filesDryRun(ask("files.search.v1", { query: "x" }), ctx())).toBeNull();
    expect(filesDryRun(ask("files.read.v1", { path: "docs/draft.md" }), ctx())).toBeNull();
    expect(filesDryRun(ask("notes.create.v1", { text: "x" }), ctx())).toBeNull();
  });
  it("keeps every label to one plain line the bar takes (120 characters, nothing hidden)", () => {
    const long = `${"a".repeat(200)}.md`;
    const labels = [
      must(filesDryRun(ask("files.rename.v1", { path: `docs/${long}`, name: `b${long}` }), ctx({ entries: [entry(`docs/${long}`)] }))).label,
      must(filesDryRun(ask("files.create.v1", { path: `docs/x‮y.md` }), ctx())).label,
      must(filesDryRun(ask("files.checkpoint.restore.v1", { id: "c".repeat(300) }), ctx())).label,
      must(filesDryRun(ask("files.rename.v1", { path: "docs/draft.md", name: "x".repeat(300) }), ctx())).label,
    ];
    for (const l of labels) {
      expect(l.length).toBeLessThanOrEqual(120);
      expect(l).not.toMatch(/[\p{Cc}\p{Cf}]/u);
    }
  });
  it("counts lines the way a person does", () => {
    expect(lineCount("")).toBe(0);
    expect(lineCount("a")).toBe(1);
    expect(lineCount("a\n")).toBe(1);
    expect(lineCount("a\r\nb")).toBe(2);
  });
  it("declares a valid preview on every action it draws, and on none it does not", () => {
    // Other apps' and the Agent's calls: its sentence is the whole preview, with nothing to draw in the pane.
    const wordsOnly = new Set(["files.picture.keep.v1", "files.recording.keep.v1", "files.pdf.keep.v1", "files.made.keep.v1", "files.folder.checkpoint.create.v1", "files.folder.checkpoint.restore.v1"]);
    const drawn = new Set(["files.rename.v1", "files.create.v1", "files.write.v1", "files.checkpoint.restore.v1", "files.checkpoint.create.v1", "files.bookmark.add.v1", "files.bookmark.remove.v1"]);
    for (const a of (manifest as { actions: Array<{ id: string; preview?: unknown; input?: unknown; sideEffect: string }> }).actions) {
      if (!drawn.has(a.id) && !wordsOnly.has(a.id)) { expect(a.preview, a.id).toBeUndefined(); continue; }
      expect(checkActionPreview(a.preview, a.input), a.id).toMatchObject({ ok: true });
      expect(a.sideEffect, a.id).toBe("local");
    }
  });
});
