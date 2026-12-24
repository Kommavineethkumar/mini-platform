import { describe, expect, it } from "vitest";
import { blameAt, parsePatch } from "@mini/types";
import { makeGit } from "../src/git";

const PATCH = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1111111..2222222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,3 +1,4 @@",
  " one",
  "-two",
  "+TWO",
  "+three",
  " four",
  "diff --git a/old.txt b/new.txt",
  "similarity index 90%",
  "rename from old.txt",
  "rename to new.txt",
  "diff --git a/img.png b/img.png",
  "new file mode 100644",
  "Binary files /dev/null and b/img.png differ",
  "diff --git a/notes.md b/notes.md",
  "new file mode 100644",
  "--- /dev/null",
  "+++ b/notes.md",
  "@@ -0,0 +1,1 @@",
  "+hello",
  "\\ No newline at end of file",
  "",
].join("\n");

describe("parsePatch", () => {
  it("splits files and numbers hunk lines", () => {
    const files = parsePatch(PATCH);
    expect(files.map((f) => f.path)).toEqual(["src/a.ts", "new.txt", "img.png", "notes.md"]);
    const a = files[0]!;
    expect(a.hunks).toHaveLength(1);
    expect(a.hunks[0]!.lines.map((l) => [l.kind, l.old, l.new])).toEqual([
      ["ctx", 1, 1], ["del", 2, undefined], ["add", undefined, 2], ["add", undefined, 3], ["ctx", 3, 4],
    ]);
    expect(a.text.startsWith("diff --git a/src/a.ts")).toBe(true);
    expect(a.text).not.toContain("old.txt");
    expect(files[1]!.oldPath).toBe("old.txt");
    expect(files[2]!.binary).toBe(true);
    expect(files[2]!.added).toBe(true);
    expect(files[3]!.added).toBe(true);
    expect(files[3]!.hunks[0]!.lines.at(-1)!.kind).toBe("meta");
  });

  it("returns nothing for an empty patch", () => {
    expect(parsePatch("")).toEqual([]);
  });
});

describe("makeGit", () => {
  it("maps calls onto host.git ops", async () => {
    const calls: [string, string, unknown][] = [];
    const git = makeGit({
      async cap(capability, op, args) {
        calls.push([capability, op, args]);
        if (op === "log") return { commits: [{ sha: "abc" }] } as any;
        if (op === "commit") return { commit: { sha: "def" } } as any;
        return {} as any;
      },
      capStream: () => { throw new Error("unused"); },
      request: () => { throw new Error("unused"); },
      fetch: () => { throw new Error("unused"); },
    });
    expect((await git.log({ limit: 5 }))[0]!.sha).toBe("abc");
    expect((await git.commit({ message: "m", all: true })).sha).toBe("def");
    await git.diff({ staged: true });
    await git.worktreeAdd({ branch: "mini/x" });
    expect(calls.map(([c, o]) => `${c}.${o}`)).toEqual(["host.git.log", "host.git.commit", "host.git.diff", "host.git.worktreeAdd"]);
    expect(calls[2]![2]).toEqual({ staged: true });
    const hunk = {repo: "/repo", path: "a", hunkHeader: "@@ -1 +1 @@", patchHash: "hash"};
    await git.stageHunk(hunk);
    await git.unstageHunk(hunk);
    await git.push({repo: "/repo"});
    expect(calls.slice(-3)).toEqual([["host.git", "stageHunk", hunk], ["host.git", "unstageHunk", hunk], ["host.git", "push", {repo: "/repo"}]]);
    await git.merge({ repo: "/repo", branch: "mini/x" });
    expect(calls.at(-1)).toEqual(["host.git", "merge", { repo: "/repo", branch: "mini/x" }]);
  });

  it("maps history, branches, remotes, changes put aside and conflicts", async () => {
    const calls: [string, unknown][] = [];
    const git = makeGit({
      async cap(_capability, op, args) {
        calls.push([op, args]);
        return (op === "stash" && (args as { action: string }).action === "list" ? { stashes: [{ sha: "s1" }] } : {}) as any;
      },
      capStream: () => { throw new Error("unused"); },
      request: () => { throw new Error("unused"); },
      fetch: () => { throw new Error("unused"); },
    });
    await git.show({ path: "a", rev: "HEAD" });
    await git.show({ path: "a", index: true });
    await git.commitInfo({ rev: "HEAD" });
    await git.blame({ path: "a", text: "typed" });
    await git.switchBranch({ branch: "x", create: true, from: "origin/x" });
    await git.fetch();
    await git.pull();
    await git.pushBranch({ remote: "fork" });
    await git.stashSave({ message: "m" });
    expect(await git.stashList()).toEqual([{ sha: "s1" }]);
    await git.stashRestore();
    await git.stashDrop({ ref: "s1" });
    await git.conflicts({ path: "a" });
    await git.resolve({ path: "a", force: true });
    await git.mergeState();
    await git.mergeAbort();
    await git.mergeContinue({ message: "m" });
    await git.amend({ head: "a1", message: "m", paths: ["a"] });
    await git.uncommit({ head: "a1", dryRun: true });
    await git.commitExactly({ head: "a1", message: "m", files: [{ path: "a" }] });
    expect(calls).toEqual([
      ["show", { path: "a", rev: "HEAD" }], ["show", { path: "a", index: true }], ["commitInfo", { rev: "HEAD" }], ["blame", { path: "a", text: "typed" }],
      ["switchBranch", { branch: "x", create: true, from: "origin/x" }], ["fetch", {}], ["pull", {}], ["pushBranch", { remote: "fork" }],
      ["stash", { action: "save", message: "m" }], ["stash", { action: "list" }], ["stash", { action: "restore" }], ["stash", { action: "drop", ref: "s1" }],
      ["conflicts", { path: "a" }], ["resolve", { path: "a", force: true }], ["mergeState", {}], ["mergeAbort", {}], ["mergeContinue", { message: "m" }],
      ["amend", { head: "a1", message: "m", paths: ["a"] }], ["uncommit", { head: "a1", dryRun: true }],
      ["commitExactly", { head: "a1", message: "m", files: [{ path: "a" }] }],
    ]);
  });
});

describe("blameAt", () => {
  const commit = { sha: "a", author: "Ada", at: 1, subject: "s" };
  const blame = { ranges: [{ start: 2, count: 2, sha: "a", origStart: 1 }, { start: 4, count: 1, sha: null }, { start: 9, count: 3, sha: "a", origStart: 7 }], commits: [commit] };
  it("finds the commit of a line", () => {
    expect(blameAt(blame, 3)?.commit).toBe(commit);
    expect(blameAt(blame, 11)?.range.start).toBe(9);
  });
  it("tells a line not committed yet from one that was not blamed", () => {
    expect(blameAt(blame, 4)).toEqual({ range: { start: 4, count: 1, sha: null }, commit: null });
    for (const line of [0, 1, 5, 12]) expect(blameAt(blame, line)).toBeNull();
    expect(blameAt({ ranges: [], commits: [] }, 1)).toBeNull();
  });
});
