import { describe, expect, it, vi } from "vitest";
import { ClosedFiles } from "../src/closed";
import { recentKey, recentMoved, RecentStore, type RecentFile } from "../src/recent";
import { moveKeys, moveSet, renameProblem, stemLength } from "../src/rename";
import { FileRefs } from "../src/seams";

describe("a new name", () => {
  it("is one plain name in the same folder", () => {
    expect(renameProblem(" notes.md ")).toBeNull();
    expect(renameProblem("  ")).toBe("Give it a name.");
    expect(renameProblem("a/b")).toContain("cannot contain /");
    expect(renameProblem("a\\b")).toContain("cannot contain /");
    expect(renameProblem("..")).toContain("are not names");
    expect(renameProblem("n".repeat(256))).toContain("too long");
  });
  it("is typed over without its ending, except for a folder or a dotfile", () => {
    expect(stemLength("notes.md", false)).toBe(5);
    expect(stemLength("a.test.ts", false)).toBe(6);
    expect(stemLength("Makefile", false)).toBe(8);
    expect(stemLength(".gitignore", false)).toBe(10);
    expect(stemLength("v1.2", true)).toBe(4);
  });
});

describe("what follows a rename", () => {
  it("moves the file, or everything in the folder, and nothing whose name only starts the same", () => {
    const map = new Map([["docs/a.md", 1], ["docs", 2], ["docs2/a.md", 3]]);
    moveKeys(map, "docs", "notes");
    expect([...map].sort()).toEqual([["docs2/a.md", 3], ["notes", 2], ["notes/a.md", 1]]);
    expect([...moveSet(new Set(["docs", "docs/x", "src"]), "docs", "notes")]).toEqual(["notes", "notes/x", "src"]);
  });
  it("keeps one line per file in the recent list, the moved one", () => {
    const list: RecentFile[] = [{ path: "b.md", openedAt: 9 }, { path: "docs/a.md", openedAt: 5 }, { path: "docs/c.md", openedAt: 3 }];
    expect(recentMoved(list, "docs", "notes").map((f) => f.path)).toEqual(["b.md", "notes/a.md", "notes/c.md"]);
    expect(recentMoved(list, "docs/a.md", "b.md")).toEqual([{ path: "b.md", openedAt: 5 }, { path: "docs/c.md", openedAt: 3 }]);
  });
  it("writes the recent list after an open that was still being written, and never throws", async () => {
    const data = new Map<string, unknown>();
    const store = new RecentStore({ get: async (k) => data.get(k), set: async (k, v) => { data.set(k, v); } }, { now: () => 1 });
    void store.opened("w", "a.md");
    await store.moved("w", "a.md", "b.md");
    expect(data.get(recentKey("w"))).toEqual([{ path: "b.md", openedAt: 1 }]);
    const log = vi.fn();
    await new RecentStore({ get: async () => { throw new Error("no"); }, set: async () => {} }, { log }).moved("w", "a", "b");
    expect(log).toHaveBeenCalledOnce();
  });
  it("reopens a closed file, and goes back to a quote's file, under the new name", () => {
    const c = new ClosedFiles();
    c.add({ path: "docs/a.md", name: "a.md", lang: "markdown", index: 0 });
    c.moved("docs/a.md", "docs/b.md");
    expect(c.last([])).toMatchObject({ path: "docs/b.md", name: "b.md" });
    const refs = new FileRefs(), ref = refs.refOf("a.md");
    refs.rename("a.md", "b.md"); refs.rename("gone", "x");
    expect(refs.pathOf(ref)).toBe("b.md");
    expect(refs.refOf("b.md")).toBe(ref);
  });
});
