import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { contentHash } from "../src/core";
import { undoBookmark, undoRename, undoRestore, undoWrite, type FilesUndo } from "../src/undo";
import { fakeCtx } from "./fake-ctx";

type Ctx = ReturnType<typeof fakeCtx>["ctx"];
const ids = new Set(manifest.actions.map((a) => a.id));

/** Runs an undo hint as the bar would on the person's press: the app's own action with the kept input. */
async function runUndo(u: FilesUndo, ctx: Ctx): Promise<unknown> {
  const fn = (worker as unknown as Record<string, (input: unknown, ctx: Ctx) => Promise<unknown>>)[u.action];
  if (!fn) throw new Error(`no action ${u.action}`);
  return fn(u.input, ctx);
}

/** The contract's limits (CONTRACT "Undo from the bar"): Files' own action, not one that sends data out, at most 8 KB, one line of 80. */
function checkHint(u: FilesUndo | undefined): FilesUndo {
  expect(u).toBeDefined();
  const hint = u as FilesUndo;
  expect(ids.has(hint.action)).toBe(true);
  expect(manifest.actions.find((a) => a.id === hint.action)?.sideEffect).toBe("local");
  expect(new TextEncoder().encode(JSON.stringify(hint.input)).length).toBeLessThanOrEqual(8 * 1024);
  expect([...hint.title].length).toBeLessThanOrEqual(80);
  expect(hint.title).not.toMatch(/\n|—/);
  return hint;
}

describe("Files' undo hints, pure", () => {
  it("a write or restore offers one only with a kept checkpoint and a real change", () => {
    expect(undoWrite("a.md", undefined, undefined, "x")).toBeUndefined();
    expect(undoWrite("a.md", "cp_1", contentHash("x"), "x")).toBeUndefined();
    expect(undoWrite("docs/a.md", "cp_1", contentHash("old"), "new")).toEqual({
      action: "files.checkpoint.restore.v1",
      input: { id: "cp_1", review: { path: "docs/a.md", currentHash: contentHash("new") } },
      title: "Put “a.md” back as it was before the write",
    });
    expect(undoRestore("a.md", undefined, undefined, "x")).toBeUndefined();
    expect(undoRestore("a.md", "cp_2", contentHash("x"), "x")).toBeUndefined();
    expect(undoRestore("a.md", "cp_2", contentHash("y"), "x")?.title).toBe("Put “a.md” back as it was before the restore");
  });
  it("a rename goes back to its old name, in the same folder only", () => {
    expect(undoRename("docs/a.md", "docs/c.md")).toEqual({ action: "files.rename.v1", input: { path: "docs/c.md", name: "a.md" }, title: "Rename “c.md” back to “a.md”" });
    expect(undoRename("a.md", "a.md")).toBeUndefined();
    expect(undoRename("docs/a.md", "other/a.md")).toBeUndefined();
  });
  it("a bookmark offers the other press only when the list changed", () => {
    expect(undoBookmark("src", true, [], ["src"])?.action).toBe("files.bookmark.remove.v1");
    expect(undoBookmark("src", true, ["src"], ["src"])).toBeUndefined();
    expect(undoBookmark("src", true, ["a"], ["a"])).toBeUndefined(); // full: dropped
    expect(undoBookmark("src", false, ["src"], [])?.action).toBe("files.bookmark.add.v1");
    expect(undoBookmark("src", false, [], [])).toBeUndefined();
    expect(undoBookmark("", true, [], [""])?.title).toBe("Remove the bookmark on the workspace folder");
  });
  it("keeps a long name inside the shell's one line", () => {
    const long = `${"n".repeat(70)}.md`;
    const u = checkHint(undoRename(`d/${long}`, `d/${long}x`));
    expect(u.title).toContain("…");
  });
});

describe("Files' actions answer with an undo that takes the change back", () => {
  it("a write: the undo puts the file back, and its own answer can put the write back again", async () => {
    const { ctx, files } = fakeCtx({ "notes/a.md": "zebra-old\n" });
    const out = await worker["files.write.v1"]({ path: "notes/a.md", content: "zebra-new\n" }, ctx);
    const u = checkHint(out.undo);
    expect(JSON.stringify(u)).not.toContain("zebra-old"); // never the file's text
    expect(JSON.stringify(u)).not.toContain("zebra-new");
    const back = await runUndo(u, ctx) as { undo?: FilesUndo };
    expect(files.get("notes/a.md")?.content).toBe("zebra-old\n");
    await runUndo(checkHint(back.undo), ctx);
    expect(files.get("notes/a.md")?.content).toBe("zebra-new\n");
  });
  it("a write's undo refuses once the file changed since, and leaves it as it is", async () => {
    const { ctx, files } = fakeCtx({ "a.md": "one" });
    const u = checkHint((await worker["files.write.v1"]({ path: "a.md", content: "two" }, ctx)).undo);
    files.set("a.md", { content: "three", kind: "file", mtime: 9 });
    await expect(runUndo(u, ctx)).rejects.toThrow(/changed since/);
    expect(files.get("a.md")?.content).toBe("three");
  });
  it("offers none for a write over a file with no checkpoint, or a write that changed nothing", async () => {
    const { ctx } = fakeCtx({ "a.md": "same" });
    expect((await worker["files.write.v1"]({ path: "a.md", content: "other", checkpoint: false }, ctx)).undo).toBeUndefined();
    expect((await worker["files.write.v1"]({ path: "a.md", content: "other" }, ctx)).undo).toBeUndefined();
    expect("undo" in (await worker["files.checkpoint.create.v1"]({ path: "a.md" }, ctx))).toBe(false);
  });
  it("a new file: the undo moves it to Trash, only while it holds what was written, and can itself be undone", async () => {
    const { ctx, files } = fakeCtx({ "a.md": "same" });
    for (const make of [() => worker["files.write.v1"]({ path: "new/n.md", content: "zebra", createDirs: true }, ctx), () => worker["files.create.v1"]({ path: "new/m.md" }, ctx)]) {
      const out = await make();
      const u = checkHint(out.undo);
      expect(JSON.stringify(u)).not.toContain("zebra");
      const away = await runUndo(u, ctx) as { undo?: FilesUndo };
      expect(files.has(out.path)).toBe(false);
      await runUndo(checkHint(away.undo), ctx);
      expect(files.has(out.path)).toBe(true);
    }
    const u = checkHint((await worker["files.write.v1"]({ path: "b.md", content: "one" }, ctx)).undo);
    files.set("b.md", { content: "two", kind: "file", mtime: 1 });
    await expect(runUndo(u, ctx)).rejects.toMatchObject({ code: "conflict", message: "“b.md” changed since, so it was left as it is." });
    expect(files.get("b.md")?.content).toBe("two");
  });
  it("a copy, of a file or a folder, takes words in its name, and goes to Trash only while nothing in it changed", async () => {
    const { ctx, files } = fakeCtx({ "docs/a.md": "a", "docs/in/b.md": "b", "docs/pic": "p" });
    const folder = await worker["files.copy.v1"]({ path: "docs", addToName: "2026-12-24" }, ctx);
    expect(folder.path).toBe("docs 2026-12-24");
    expect((await worker["files.copy.v1"]({ path: "docs/a.md", addToName: "2026-12-24" }, ctx)).path).toBe("docs/a 2026-12-24.md");
    const again = await worker["files.copy.v1"]({ path: "docs", addToName: "2026-12-24" }, ctx);
    expect(again.path).toBe("docs 2026-12-24 2");
    await expect(worker["files.copy.v1"]({ path: "docs", addToName: "a/b" }, ctx)).rejects.toThrow(/cannot contain/);
    files.set(`${again.path}/in/new.md`, { content: "mine", kind: "file", mtime: 1 });
    await expect(runUndo(checkHint(again.undo), ctx)).rejects.toMatchObject({ code: "conflict" });
    await runUndo(checkHint(folder.undo), ctx);
    expect([...files.keys()].some((k) => k.startsWith("docs 2026-12-24/"))).toBe(false);
    expect(files.get("docs/in/b.md")?.content).toBe("b");
  });
  it("a restore: the undo puts back what the restore replaced, under the same check", async () => {
    const { ctx, files } = fakeCtx({ "a.md": "v1" });
    const cp = await worker["files.checkpoint.create.v1"]({ path: "a.md" }, ctx);
    files.set("a.md", { content: "v2", kind: "file", mtime: 5 });
    const out = await worker["files.checkpoint.restore.v1"]({ id: cp.checkpoint.id }, ctx);
    expect(files.get("a.md")?.content).toBe("v1");
    await runUndo(checkHint(out.undo), ctx);
    expect(files.get("a.md")?.content).toBe("v2");
  });
  it("a rename: the undo renames it back, with its checkpoints and bookmarks, and refuses when the old name is taken", async () => {
    const { ctx, files } = fakeCtx({ "docs/a.md": "a", "docs/b.md": "b" });
    await worker["files.bookmark.add.v1"]({ path: "docs" }, ctx);
    const folder = checkHint((await worker["files.rename.v1"]({ path: "docs", name: "guides" }, ctx)).undo);
    expect(folder.title).toBe("Rename “guides” back to “docs”");
    await runUndo(folder, ctx);
    expect(files.has("docs/a.md")).toBe(true);
    expect((await worker["files.bookmark.list.v1"](undefined, ctx)).bookmarks).toEqual(["docs"]);
    const u = checkHint((await worker["files.rename.v1"]({ path: "docs/a.md", name: "c.md" }, ctx)).undo);
    files.set("docs/a.md", { content: "new", kind: "file", mtime: 7 });
    await expect(runUndo(u, ctx)).rejects.toThrow(/already exists/);
    expect(files.get("docs/c.md")?.content).toBe("a");
    expect((await worker["files.rename.v1"]({ path: "docs/b.md", name: "b.md" }, ctx)).undo).toBeUndefined();
  });
  it("a bookmark: added takes it off again, removed puts it back", async () => {
    const { ctx } = fakeCtx({ "src/a.ts": "x" });
    const added = checkHint((await worker["files.bookmark.add.v1"]({ path: "src" }, ctx)).undo);
    expect((await worker["files.bookmark.add.v1"]({ path: "src" }, ctx)).undo).toBeUndefined();
    await runUndo(added, ctx);
    expect((await worker["files.bookmark.list.v1"](undefined, ctx)).bookmarks).toEqual([]);
    expect((await worker["files.bookmark.remove.v1"]({ path: "src" }, ctx)).undo).toBeUndefined();
    await worker["files.bookmark.add.v1"]({ path: "src" }, ctx);
    const removed = checkHint((await worker["files.bookmark.remove.v1"]({ path: "src" }, ctx)).undo);
    await runUndo(removed, ctx);
    expect((await worker["files.bookmark.list.v1"](undefined, ctx)).bookmarks).toEqual(["src"]);
  });
});
