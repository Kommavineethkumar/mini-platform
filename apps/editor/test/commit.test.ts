// Review and commit (Labs, `labsCommit`): what git says, in the Editor's words and choices, and what is refused in plain ones.
import { describe, expect, it } from "vitest";
import type { GitStatusFile } from "@mini/types";
import { branchWord, buttonWord, changesOf, countWord, doingOf, firstChange, foldersOf, forgetTicks, heldBy, lineAt, marksOf, newRows, NO_TICKS, noteOf, planOf, remoteOf, rowsOf, setTicks, suggested, ticked, tidyMessage, withCounts } from "../src/commit/model";
import { commitTrouble, plainTrouble, sendTrouble, fixTrouble, getTrouble, shutOut } from "../src/commit/trouble";

/** As `host.git status` answers one: the two letters and the path. */
const f = (xy: string, path: string, origPath?: string): GitStatusFile => {
  const [x, y] = [xy[0] ?? ".", xy[1] ?? "."], conflicted = xy === "UU";
  return { path, origPath, index: x, worktree: y, untracked: x === "?", conflicted, staged: !conflicted && x !== "." && x !== "?", unstaged: !conflicted && y !== "." && y !== "?" };
};
const of = (...files: GitStatusFile[]) => changesOf({ files });
const kinds = (...files: GitStatusFile[]) => of(...files).map((c) => `${c.path} ${c.kind} ${c.staged}`);

describe("what changed", () => {
  it("says each file once, in words, conflicts first and new files last", () => {
    expect(kinds(f("??", "new.md"), f(".M", "b.ts"), f("M.", "a.ts"), f("MM", "c.ts"), f(".D", "d.ts"), f("UU", "z.ts"), f("R.", "to.ts", "from.ts"), f("A.", "added.ts")))
      .toEqual(["z.ts conflict no", "a.ts changed all", "added.ts new all", "b.ts changed no", "c.ts changed part", "d.ts deleted no", "to.ts renamed all", "new.md new no"]);
    expect(of(f("R.", "to.ts", "from.ts"))[0]?.paths).toEqual(["from.ts", "to.ts"]);
  });
  it("leaves out what was added and is gone again, and keeps a repository inside this one apart", () => {
    expect(of(f("AD", "gone.ts"))).toEqual([]);
    const [repo] = of(f("??", "vendor/lib/"));
    expect(repo?.kind).toBe("repo");
    expect(repo && ticked(repo, NO_TICKS)).toBe(false);
  });
  it("a file staged as removed that is still there is one file, with a choice to make", () => {
    const [c, ...rest] = of(f("D.", "notes.env"), f("??", "notes.env"));
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ kind: "changed", staged: "part", untracks: true });
    expect(c && noteOf(c, null, false)).toContain("Staged as removed");
  });
  it("adds the line counts, and sets aside a file whose staged version is nowhere on disk", () => {
    const r = withCounts(of(f(".M", "a.ts"), f("MM", "same.ts"), f("??", "n.md")), [{ path: "a.ts", additions: 2, deletions: 1, binary: false }, { path: "n.md", additions: 4, deletions: 0, binary: false, untracked: true }]);
    expect(r.changes.map((c) => [c.path, c.added, c.removed])).toEqual([["a.ts", 2, 1], ["n.md", 4, 0]]);
    expect(r.stagedOnly).toEqual(["same.ts"]);
  });
});

describe("what goes in", () => {
  it("everything but a partly staged file is ticked, and the person's choice stays", () => {
    const [a, part] = of(f(".M", "a.ts"), f("MM", "part.ts"));
    if (!a || !part) throw new Error("two files");
    expect([ticked(a, NO_TICKS), ticked(part, NO_TICKS)]).toEqual([true, false]);
    const t = setTicks(setTicks(NO_TICKS, [a], false), [part], true);
    expect([ticked(a, t), ticked(part, t)]).toEqual([false, true]);
    expect(ticked(part, forgetTicks(t, [part]))).toBe(false);
  });
  it("names the files, tells git of new ones first, and gives a renamed file both its names", () => {
    expect(planOf(of(f(".M", "a.ts"), f("R.", "to.ts", "from.ts"), f("??", "n.md")), null)).toEqual({ add: ["n.md"], paths: ["a.ts", "from.ts", "to.ts", "n.md"] });
  });
  it("finishing a merge names none: what the merge staged goes in, with what else is ticked", () => {
    const all = of(f("M.", "merged.ts"), f("RM", "to.ts", "from.ts"), f(".M", "mine.ts"));
    expect(all.map((c) => ticked(c, setTicks(NO_TICKS, all, false), "merge"))).toEqual([true, false, true]);
    expect(planOf(all, "merge")).toEqual({ add: ["mine.ts", "to.ts"], paths: [] });
  });
  it("says why there can be no commit, and the button never says less than it does", () => {
    expect(heldBy(of(f("UU", "a.ts"), f(".M", "b.ts")), 1, "merge")).toContain("One file is in conflict");
    expect(heldBy(of(f(".M", "b.ts")), 0, null)).toBe("Tick the files that go into this commit.");
    expect(heldBy(of(f(".M", "b.ts")), 1, "rebase")).toContain("git rebase --continue");
    expect([buttonWord(3, 0, null), buttonWord(1, 0, null), buttonWord(2, 1, null), buttonWord(0, 0, "merge"), buttonWord(1, 1, "merge")])
      .toEqual(["Commit 3 files", "Commit 1 file", "Save and commit 2 files", "Finish the merge", "Save and finish the merge"]);
  });
});

it("the status bar's words", () => {
  expect([branchWord({ branch: "main" }), branchWord({ branch: null })]).toEqual(["main", "No branch"]);
  expect(countWord(of(f(".M", "a"), f("??", "b")), null)).toBe("2 changed");
  expect(countWord([], null)).toBe("");
  expect(countWord([], "merge")).toBe("merging");
  expect(countWord(of(f("UU", "a"), f(".M", "b")), "merge")).toBe("1 file in conflict");
  expect(countWord(of(f(".M", "a")), null, 2301)).toBe("2,301 changed");
});

it("reads git's folder: what is under way, a merge's message, and where the branch would be sent", () => {
  expect([doingOf(["HEAD", "MERGE_HEAD"]), doingOf(["rebase-merge", "CHERRY_PICK_HEAD"]), doingOf(["HEAD"])]).toEqual(["merge", "rebase", null]);
  expect(suggested("Merge branch 'spring'\n\n# Conflicts:\n#\tREADME.md\n")).toBe("Merge branch 'spring'");
  const config = (url: string, push = "") => `[core]\n\turl = no\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*\n${push}[branch "main"]\n\tremote = origin\n`;
  expect(remoteOf(config("git@github.com:a/b.git"))).toBe("github");
  expect(remoteOf(config("https://github.com/a/b"))).toBe("github");
  expect(remoteOf(config("https://gitlab.com/a/b"))).toBe("other");
  expect(remoteOf(config("https://github.com/a/b", "\tpushurl = /srv/b.git\n"))).toBe("other");
  expect(remoteOf('[remote "upstream"]\n\turl = https://github.com/a/b\n')).toBe("github");
});

it("marks files and the folders they are in, and picks the folders worth following", () => {
  const all = of(f(".M", "src/ui/a.ts"), f("??", "src/b.ts"), f(".D", "src/ui/gone.ts"), f(".M", "top.md"));
  const m = marksOf(all);
  expect([...m.files]).toEqual([["src/ui/a.ts", "changed"], ["top.md", "changed"], ["src/b.ts", "new"]]);
  expect([...m.folders]).toEqual([["src/ui", 2], ["src", 3]]);
  expect(foldersOf(all)).toEqual(["src/ui", "src"]);
});

describe("one file's change", () => {
  const patch = "diff --git a/a.ts b/a.ts\nindex 1..2 100644\n--- a/a.ts\n+++ b/a.ts\n@@ -5,3 +5,3 @@ x\n five\n-six\n+SIX\n seven\n@@ -20,2 +20,3 @@\n twenty\n+more\n last\n";
  it("folds what is between the parts, with the line numbers of both sides", () => {
    const { rows, note } = rowsOf(patch);
    expect(note).toBeUndefined();
    expect(rows).toEqual([
      { kind: "gap", count: 4 }, { kind: "ctx", a: 5, b: 5, text: "five" }, { kind: "del", a: 6, text: "six" }, { kind: "add", b: 6, text: "SIX" }, { kind: "ctx", a: 7, b: 7, text: "seven" },
      { kind: "gap", count: 12 }, { kind: "ctx", a: 20, b: 20, text: "twenty" }, { kind: "add", b: 21, text: "more" }, { kind: "ctx", a: 21, b: 22, text: "last" },
    ]);
    expect(firstChange(rows)).toBe(2);
    expect([lineAt(rows, 2), lineAt(rows, 5), lineAt(rows, 99), lineAt([], 0)]).toEqual([6, 20, 22, 1]);
  });
  it("says what has no lines to show", () => {
    expect(rowsOf("diff --git a/a.png b/a.png\nindex 1..2 100644\nBinary files a/a.png and b/a.png differ\n").binary).toBe(true);
    expect(rowsOf("diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n").note).toBe("Only its permissions changed.");
    expect(rowsOf("diff --git a/a b/b\nsimilarity index 100%\nrename from a\nrename to b\n").note).toBe("Only its name changed.");
    expect(rowsOf("diff --git a/w.txt b/w.txt\nindex 1..2 100644\n--- a/w.txt\n+++ b/w.txt\n@@ -1 +1 @@\n-x\n+x\r\n").note).toContain("line endings");
    expect(rowsOf(patch, true).note).toContain("Only the start");
  });
  it("a new file is every line added", () => {
    expect(newRows("a\r\nb\n").rows).toEqual([{ kind: "add", b: 1, text: "a" }, { kind: "add", b: 2, text: "b" }]);
    expect(newRows("").note).toBe("The file is empty.");
  });
});

it("the message loses its loose ends only", () => expect(tidyMessage("\n Title  \n\nBody\t\n\n")).toBe("Title\n\nBody"));

describe("refusals, in plain words", () => {
  const e = (code: string, message: string, stderr?: string, exit = 1) => Object.assign(new Error(message), { code, ...(stderr === undefined ? {} : { detail: { stderr, code: exit } }) });
  const git = (stderr: string, exit = 1) => e("conflict", `git: ${stderr.split("\n")[0]}`, stderr, exit);
  it("git can't be asked: not allowed, an older copy, no repository, a part of one", () => {
    expect(shutOut(e("capability_not_granted", "x"))).toMatchObject({ kind: "access" });
    expect(shutOut(e("capability_not_declared", "x"))?.text).toContain("Update the Editor");
    expect(shutOut(Object.assign(new Error("that folder is not inside a git repository"), { code: "not_found", detail: { reason: "not_a_repository" } }))?.kind).toBe("no-repo");
    expect(shutOut(e("forbidden", "that repository reaches outside the folders this app may use"))?.kind).toBe("outside");
    expect(shutOut(e("not_found", "git is not installed on this computer"))?.kind).toBe("no-git");
    expect(shutOut(git("fatal: bad object"))).toBeNull();
  });
  it("a commit: no name yet, a hook, nothing to do, another git at work, too slow", () => {
    const who = commitTrouble(git("Author identity unknown\n\n*** Please tell me who you are.\n\nfatal: no email was given and auto-detection is disabled", 128));
    expect([who.kind, who.commands?.length]).toEqual(["identity", 2]);
    const hook = commitTrouble(git("\u001b[31merror\u001b[0m a.ts\r\n  1:2  no\n\n1 problem\n"));
    expect([hook.kind, hook.output]).toEqual(["hook", "error a.ts\n  1:2  no\n\n1 problem"]);
    expect(commitTrouble(git("")).text).toContain("gave no reason");
    expect(commitTrouble(git("nothing added to commit but untracked files present")).kind).toBe("nothing");
    expect(commitTrouble(git("fatal: Unable to create '/w/.git/index.lock': File exists.", 128)).kind).toBe("busy");
    expect(commitTrouble(e("timeout", "git took too long and was stopped")).kind).toBe("slow");
    const other = commitTrouble(git("fatal: something of git's own", 128));
    expect([other.text, other.details]).toEqual(["git did not make the commit.", "fatal: something of git's own"]);
  });
  it("a hook's long words say that they are only the start", () => expect(commitTrouble(git("x".repeat(4000))).text).toContain("The start of what it said"));
  it("sending: the other side is ahead, no sign-in, no place, a hook, offline; never a password in an address", () => {
    expect(sendTrouble(git("To github.com:a/b\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs")).kind).toBe("ahead");
    expect(sendTrouble(git("fatal: could not read Username for 'https://github.com': terminal prompts disabled", 128)).kind).toBe("sign-in");
    expect(sendTrouble(git("git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.", 128)).kind).toBe("sign-in");
    expect(sendTrouble(git("error: No such remote 'origin'", 2)).kind).toBe("no-remote");
    const why = (reason: string, over: object = {}) => Object.assign(new Error("x"), { code: "conflict", detail: { reason, ...over } });
    expect(sendTrouble(why("behind")).kind).toBe("ahead");
    expect(sendTrouble(why("sign_in_needed"), "store").text).toContain("Store did not let you in");
    expect(sendTrouble(why("refused_by_remote", { stderr: "pre-receive hook declined" })).text).toContain("may be protected");
    expect(getTrouble(why("diverged", { ahead: 1, behind: 2, upstream: "store/main" }))).toMatchObject({ kind: "split", text: expect.stringContaining("you made 1 commit here while 2 other commits arrived on store/main") });
    expect(getTrouble(why("would_overwrite", { files: ["src/a.ts"] })).text).toContain("also change a.ts");
    expect([fixTrouble(why("already_sent", { on: "store/main" })), fixTrouble(new Error("host.git has no operation uncommit."))]).toEqual(["It is already on store/main, so others may have it.", ""]);
    expect(sendTrouble(git("tests failed: 2\nerror: failed to push some refs to 'github.com:a/b'"))).toMatchObject({ kind: "hook", output: "tests failed: 2" });
    const off = sendTrouble(git("fatal: unable to access 'https://me:s3cret@github.com/a/b/': Could not resolve host: github.com", 128));
    expect(off.kind).toBe("offline");
    expect(off.details).not.toContain("s3cret");
  });
  it("anything else keeps git's words behind the sentence", () => expect(plainTrouble(git("fatal: odd", 128), "Could not look.")).toEqual({ kind: "other", text: "Could not look.", details: "fatal: odd" }));
});
