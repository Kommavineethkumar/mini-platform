// Changes since your last commit (Labs, `labsGitChanges`): the list, the words, the order and the hand-off, as plain data.
import { describe, expect, it } from "vitest";
import type { GitDiff, GitDiffFile, GitStatus, GitStatusFile } from "@mini/types";
import { pathSafety } from "../../files/src/policy";
import { changedFiles, kindWords, lineNow, MAX_REVIEW_CHARS, nextFile, reviewAsk, reviewPaths, specOf, totals, whyNot } from "../src/gitchanges/model";
import { maySecret } from "../src/gitchanges/secrets";

/** `XY path`, as git's short words for a file: index, then the folder. */
const st = (...rows: string[]): GitStatus => ({ repo: "/w", branch: "main", head: "abc", upstream: null, ahead: 0, behind: 0, clean: !rows.length, files: rows.map((r): GitStatusFile => {
  const [xy = "..", rest = ""] = [r.slice(0, 2), r.slice(3)], [path = "", from] = rest.split(" < ");
  return { path, origPath: from ?? null, index: xy[0] ?? ".", worktree: xy[1] ?? ".", staged: false, unstaged: false, untracked: xy === "??", conflicted: xy === "UU" };
}) });
const df = (...files: (Partial<GitDiffFile> & { path: string })[]): GitDiff => ({ files: files.map((f) => ({ additions: 0, deletions: 0, binary: false, ...f })), patch: null, truncated: false, additions: 0, deletions: 0, staged: false, base: "HEAD" });
const part = (path: string, lines = 1) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,0 +2,${lines} @@\n${"+some text\n".repeat(lines)}`;

describe("the list", () => {
  it("puts each file in one word against the last commit, whether or not it is staged", () => {
    const files = changedFiles(st(".M b.ts", "M. a.ts", "A. new.ts", "?? loose.ts", ".D gone.ts", "D. out.ts", "R. now.ts < was.ts", "RM lib/x.ts < x.ts", "RD left.ts < old.ts", "AD never.ts", "UU both.ts", "T. link", "C. copy.ts < a.ts", "?? sub/", "D. kept.ts", "?? kept.ts"));
    expect(files.map((f) => [f.path, kindWords(f)])).toEqual([
      ["a.ts", "Changed"], ["b.ts", "Changed"], ["both.ts", "Two versions to settle"], ["copy.ts", "New"], ["gone.ts", "Deleted"], ["kept.ts", "Changed"], ["lib/x.ts", "Moved from x.ts"],
      ["link", "Changed"], ["loose.ts", "New"], ["new.ts", "New"], ["now.ts", "Renamed from was.ts"], ["old.ts", "Deleted"], ["out.ts", "Deleted"], ["sub/", "New folder"],
    ]);
  });

  it("adds the counts, says which files have no lines to show, and leaves out one that is as it was again", () => {
    const status = st(".M a.ts", "MM same.ts", "?? pic.png", "?? n.md", "D. kept.ts", "?? kept.ts");
    const files = changedFiles(status, df({ path: "a.ts", additions: 3, deletions: 1 }, { path: "pic.png", binary: true, untracked: true }, { path: "n.md", additions: 2, untracked: true }, { path: "kept.ts", deletions: 5 }, { path: "kept.ts", additions: 6, untracked: true }));
    expect(files.map((f) => [f.path, f.added, f.removed, f.noLines])).toEqual([["a.ts", 3, 1, undefined], ["kept.ts", 6, 5, undefined], ["n.md", 2, 0, undefined], ["pic.png", undefined, undefined, true]]);
    expect(totals(files)).toEqual({ added: 11, removed: 6 });
    expect(totals(changedFiles(status))).toBeNull();
    expect(changedFiles(st())).toEqual([]);
  });

  it("goes on to the next file that can be opened, also from a file that did not change, and stops at the end", () => {
    const files = changedFiles(st(".M a.ts", ".D b.ts", "?? c/", ".M d10.ts", ".M d9.ts"));
    expect(nextFile(files, "a.ts")?.path).toBe("d9.ts");
    expect(nextFile(files, "d9.ts")?.path).toBe("d10.ts");
    expect(nextFile(files, "d10.ts")).toBeUndefined();
    expect(nextFile(files, "aa.ts")?.path).toBe("d9.ts");
  });

  it("finds a line again after edits that are not saved", () => {
    const was = "1\n2\n3\n4\n5";
    expect(lineNow(was, "0\n0\n1\n2\n3\n4\n5", 4)).toBe(6);
    expect(lineNow(was, "1\n2\nx\n4\n5", 3)).toBe(2);
    expect(lineNow(was, was, 9)).toBe(9);
  });
});

describe("why there is nothing to compare with", () => {
  it("says one plain sentence for each, and what kind it is", () => {
    const kind = (e: unknown) => whyNot(e).kind;
    expect(kind({ code: "capability_not_granted", message: "Editor has not been allowed to use host.git." })).toBe("access");
    expect(kind({ code: "not_found", message: "that folder is not inside a git repository", detail: { reason: "not_a_repository" } })).toBe("never");
    expect(kind({ code: "forbidden", message: "that repository reaches outside the folders this app may use" })).toBe("never");
    expect(kind({ code: "not_found", message: "git is not installed on this computer" })).toBe("never");
    expect(kind({ code: "unsupported_role", message: "no" })).toBe("never");
    expect(kind({ code: "timeout", message: "git took too long and was stopped" })).toBe("failed");
    expect(kind(new TypeError("mini.git is undefined"))).toBe("failed");
  });
});

describe("what may be handed over", () => {
  it("holds back the same files as Files does", () => {
    const some = [".env", "app/.env.local", "a/.ENV", "server.pem", "x/id.key", ".ssh/config", "a/.aws/x", "tokens/a.json", "token.ts", "src/tokens.css", "a/.config/gcloud/x", ".config/x", "Library/Keychains/a", "Library/x", "Application Support/Mini/db", "AppData/Roaming/Mini/x", "AppData/Mini", ".local/share/mini/x", "credentials/a", "credentials.ts", "src/key.ts", "keys/a.txt", "env.ts", ".docker/config.json", "", "a.env"];
    for (const p of some) expect(maySecret(p), p).toBe(pathSafety(p).blocked);
  });

  it("asks git only for files that hold no secrets, under both names of a renamed one, and in a form it takes", () => {
    const files = changedFiles(st(".M a.ts", ".M .env", "R. notes.txt < .env.old", "R. b.ts < old.ts", "?? sub/", "?? -x.ts"));
    expect(reviewPaths(files)).toEqual(["./-x.ts", "a.ts", "b.ts", "old.ts"]);
    expect(specOf(":x")).toBe("./:x");
  });

  it("fills in the question and attaches the patch, without a part about a secret file even when it is in there", () => {
    const files = changedFiles(st(".M a.ts", ".M .env"));
    const ask = reviewAsk(part("a.ts") + part(".env"), files);
    expect(ask?.data.prompt).toBe("Review these changes before I commit. 1 changed file is not attached, because it may hold passwords or keys.");
    expect(ask?.data.attachments).toHaveLength(1);
    expect(ask?.data.attachments[0]?.text).toMatch(/^```diff\ndiff --git a\/a\.ts/);
    expect(ask?.data.attachments[0]?.text).not.toContain(".env");
    expect(reviewAsk(part(".env"), changedFiles(st(".M .env")))).toBeNull();
    // One that was a secret file under its old name.
    expect(reviewAsk("diff --git a/.env b/x.txt\nsimilarity index 90%\nrename from .env\nrename to x.txt\n--- a/.env\n+++ b/x.txt\n@@ -1 +1 @@\n-A=1\n+A=2\n", changedFiles(st("R. x.txt < .env")))).toBeNull();
    expect(reviewAsk("", files)).toBeNull();
  });

  it("keeps within what the Agent takes: whole files as they fit, else the start of the first, and says what is missing", () => {
    const files = changedFiles(st(".M a.ts", ".M b.ts", ".M c.ts"));
    const some = reviewAsk(part("a.ts") + part("b.ts", 5_000) + part("c.ts"), files);
    expect(some?.data.prompt).toBe("Review these changes before I commit. 1 more changed file is not attached: too long, or not text.");
    expect(some?.data.attachments[0]?.text).toContain("b/c.ts");
    const first = reviewAsk(part("a.ts", 5_000) + part("b.ts"), files), text = first?.data.attachments[0]?.text ?? "";
    expect(first?.data.prompt).toContain("Only the first part of a.ts is attached. 2 more changed files are not attached");
    expect(text.length).toBeLessThanOrEqual(MAX_REVIEW_CHARS + 20);
    expect(text.trimEnd().endsWith("+some text\n```")).toBe(true);
  });
});
