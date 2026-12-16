// Passing paper's Copy in the Editor (src/duplicate.ts): a duplicate is a new file beside the open one with its current buffer,
// under the first free "copy" name, never over anything; only a copy this view made, still unchanged, is ever removed on discard.
import { describe, expect, it, vi } from "vitest";
import { copyPath, draftPath, makeEditorDuplicate, MAX_TRIES, type DuplicateDeps, type OpenBuffer } from "../src/duplicate";

function setup(over: Partial<DuplicateDeps> = {}, open: OpenBuffer | null = { path: "src/notes.md", name: "notes.md", lang: "markdown", text: "# Notes\nedited, not saved" }) {
  const files = new Map<string, string>([["src/notes.md", "# Notes\n"]]);
  const deps: DuplicateDeps = {
    refusal: () => null,
    open: () => open,
    exists: async (p) => files.has(p),
    create: vi.fn(async (p: string, text: string) => { if (files.has(p)) throw new Error("File exists"); files.set(p, text); }),
    read: async (p) => files.get(p) ?? null,
    unsaved: () => false,
    remove: vi.fn(async (p: string) => { files.delete(p); }),
    changed: vi.fn(),
    forked: vi.fn(async (_copy: string, _original: string | null) => {}),
    ...over,
  };
  return { files, deps, dup: makeEditorDuplicate(() => deps) };
}

describe("copy names", () => {
  it("puts copy before the extension and counts up from 2", () => {
    expect(copyPath("src/notes.md", 1)).toBe("src/notes copy.md");
    expect(copyPath("src/notes.md", 2)).toBe("src/notes copy 2.md");
    expect(copyPath("App.TSX", 1)).toBe("App copy.TSX");
    expect(copyPath("Makefile", 1)).toBe("Makefile copy");
    expect(copyPath("a/.env", 3)).toBe("a/.env copy 3");
    expect(copyPath("archive.tar.gz", 1)).toBe("archive.tar copy.gz");
  });

  it("makes a snippet's name safe for a file and gives it an extension from its language", () => {
    expect(draftPath("Untitled snippet", "typescript")).toBe("Untitled snippet.ts");
    expect(draftPath("a/b: c?", null)).toBe("a-b- c-.txt");
    expect(draftPath("  ", "rust")).toBe("Untitled.rs");
    expect(draftPath("../up", null)).toBe("-up.txt");
    expect(draftPath("query.sql", "javascript")).toBe("query.sql");
  });

  it("does not cut a long snippet name in the middle of an emoji", () => {
    expect(draftPath("a".repeat(79) + "😀", "markdown")).toBe(`${"a".repeat(79)}.md`);
    expect(draftPath("a".repeat(78) + "😀", "markdown")).toBe(`${"a".repeat(78)}😀.md`);
  });
});

describe("a duplicate for Passing paper", () => {
  it("writes the current buffer beside the file and answers the params that open it", async () => {
    const { dup, files, deps } = setup();
    expect(await dup.duplicate({ params: { path: "src/notes.md" } })).toEqual({ params: { path: "src/notes copy.md" }, title: "notes copy.md" });
    expect(files.get("src/notes copy.md")).toBe("# Notes\nedited, not saved");
    expect(files.get("src/notes.md")).toBe("# Notes\n");
    expect(deps.changed).toHaveBeenCalled();
    expect(deps.remove).not.toHaveBeenCalled();
  });

  it("remembers the copy as forked from the file in front, never from a path the request names", async () => {
    const { dup, deps } = setup();
    await dup.duplicate({ params: { path: "other/elsewhere.md" } });
    expect(deps.forked).toHaveBeenCalledTimes(1);
    expect(deps.forked).toHaveBeenCalledWith("src/notes copy.md", "src/notes.md");
  });

  it("a Copy still goes through when the fork can't be remembered", async () => {
    const { dup, files } = setup({ forked: async () => { throw new Error("The workspace changed. Try again."); } });
    expect(await dup.duplicate({ params: null })).toEqual({ params: { path: "src/notes copy.md" }, title: "notes copy.md" });
    expect(files.has("src/notes copy.md")).toBe(true);
  });

  it("never overwrites: a taken name, or one taken between the look and the write, moves on to the next", async () => {
    const { dup, files, deps } = setup();
    files.set("src/notes copy.md", "theirs");
    let raced = false;
    deps.create = vi.fn(async (p: string, text: string) => {
      if (!raced && p === "src/notes copy 2.md") { raced = true; files.set(p, "someone else"); }
      if (files.has(p)) throw new Error("File exists");
      files.set(p, text);
    });
    expect(await dup.duplicate({ params: null })).toEqual({ params: { path: "src/notes copy 3.md" }, title: "notes copy 3.md" });
    expect(files.get("src/notes copy.md")).toBe("theirs");
    expect(files.get("src/notes copy 2.md")).toBe("someone else");
  });

  it("passes a real failure on, and gives up with no free name", async () => {
    const failing = setup({ create: async () => { throw new Error("Editor is not allowed to write files."); } });
    await expect(failing.dup.duplicate({ params: null })).rejects.toThrow("not allowed");
    expect(failing.deps.forked).not.toHaveBeenCalled();
    const full = setup({ exists: async () => true });
    expect(await full.dup.duplicate({ params: null })).toBeNull();
    expect(full.deps.create).not.toHaveBeenCalled();
    expect(full.deps.forked).not.toHaveBeenCalled();
    expect(MAX_TRIES).toBeGreaterThan(1);
  });

  it("copies a snippet that was never saved into the top of the workspace folder", async () => {
    const { dup, files, deps } = setup({}, { path: null, name: "Untitled snippet", lang: "typescript", text: "let a = 1;" });
    expect(await dup.duplicate({ params: { draft: { text: "let a = 1;" } } })).toEqual({ params: { path: "Untitled snippet copy.ts" }, title: "Untitled snippet copy.ts" });
    expect(files.get("Untitled snippet copy.ts")).toBe("let a = 1;");
    // A snippet has no row, so its copy is forked from nothing.
    expect(deps.forked).not.toHaveBeenCalled();
  });

  it("makes nothing with nothing open or with no workspace folder", async () => {
    const none = setup({}, null);
    expect(await none.dup.duplicate({ params: null })).toBeNull();
    const nofolder = setup({ refusal: () => "There is no workspace folder to put a copy in." });
    expect(await nofolder.dup.duplicate({ params: null })).toBeNull();
    expect(none.deps.create).not.toHaveBeenCalled();
    expect(nofolder.deps.create).not.toHaveBeenCalled();
    expect(none.deps.forked).not.toHaveBeenCalled();
    expect(nofolder.deps.forked).not.toHaveBeenCalled();
  });
});

describe("deleting the copy after Undo", () => {
  it("removes it only while it is exactly as it was made, with no unsaved edits", async () => {
    let edits = true;
    const { dup, files, deps } = setup({ unsaved: () => edits });
    const a = await dup.duplicate({ params: null });
    const params = a?.params ?? null;
    files.set("src/notes copy.md", "changed on disk");
    expect(await dup.discard({ params })).toEqual({ deleted: false, reason: "It was changed after it was made, so it stays." });
    files.set("src/notes copy.md", "# Notes\nedited, not saved");
    expect(await dup.discard({ params })).toEqual({ deleted: false, reason: "It has unsaved edits in the Editor, so it stays." });
    expect(deps.remove).not.toHaveBeenCalled();
    edits = false;
    expect(await dup.discard({ params })).toEqual({ deleted: true });
    expect(deps.remove).toHaveBeenCalledWith("src/notes copy.md");
    expect(files.has("src/notes copy.md")).toBe(false);
    expect(files.has("src/notes.md")).toBe(true);
    // The copy taken back is forgotten as a fork too.
    expect(deps.forked).toHaveBeenLastCalledWith("src/notes copy.md", null);
  });

  it("never removes a file it did not make, and only once", async () => {
    const { dup, deps, files } = setup();
    expect(await dup.discard({ params: { path: "src/notes.md" } })).toMatchObject({ deleted: false });
    expect(await dup.discard({ params: null })).toMatchObject({ deleted: false });
    const a = await dup.duplicate({ params: null });
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: true });
    expect(await dup.discard({ params: a?.params ?? null })).toMatchObject({ deleted: false });
    expect(deps.remove).toHaveBeenCalledTimes(1);
    expect(files.get("src/notes.md")).toBe("# Notes\n");
  });

  it("says so when the copy is already gone", async () => {
    const { dup, files } = setup();
    const a = await dup.duplicate({ params: null });
    files.delete("src/notes copy.md");
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: false, reason: "It is no longer in your workspace folder." });
  });
});

it("does not remove the same Editor copy twice when two discard requests overlap", async () => {
  const { dup, deps, files } = setup();
  const copy = await dup.duplicate({ params: null });
  const params = copy?.params ?? null;
  const originalRead = deps.read;
  let finish!: () => void;
  const gate = new Promise<void>(resolve => { finish = resolve; });
  const read = vi.fn(async (path: string) => {
    const text = await originalRead(path);
    await gate;
    return text;
  });
  deps.read = read;
  const first = dup.discard({ params });
  const second = dup.discard({ params });
  finish();
  const results = await Promise.all([first, second]);
  expect(results.map(result => result.deleted)).toEqual([true, false]);
  expect(read).toHaveBeenCalledTimes(1);
  expect(deps.remove).toHaveBeenCalledTimes(1);
  expect(files.get("src/notes.md")).toBe("# Notes\n");
});
