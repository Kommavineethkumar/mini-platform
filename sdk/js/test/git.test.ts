import { describe, expect, it } from "vitest";
import { parsePatch } from "@mini/types";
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
});
