// Switch branches from the Editor (Labs, `labsBranches`): order, names out of plain words, words, and every refusal of git with its way on.
import { describe, expect, it } from "vitest";
import type { GitBranch, GitStash } from "@mini/types";
import { branchName, findRows, groupsOf, hasRemote, named, readRecent, rowsOf, rowState, validBranch, waitingFor, withRecent } from "../src/branches/model";
import { type Doing, stopOf, unsavedStop } from "../src/branches/trouble";

const b = (name: string, o: Partial<GitBranch> = {}): GitBranch => ({ name, head: "abc", upstream: null, current: false, remote: false, at: 0, subject: `last on ${name}`, ...o });

describe("the list", () => {
  it("puts the open one first, then those used lately, then the rest by age, and the server's own apart", () => {
    const rows = rowsOf([
      b("main", { at: 5, upstream: "origin/main", ahead: 0, behind: 2 }), b("old", { at: 1 }), b("rota", { at: 3, current: true }), b("new", { at: 9 }), b("lately", { at: 2 }),
      b("origin/main", { remote: true, at: 6 }), b("origin/parking", { remote: true, at: 4 }), b("origin/team/van", { remote: true, at: 8 }),
    ], ["rota", "lately", "gone"]);
    expect(rows.map((r) => `${r.place}:${r.name}`)).toEqual(["open:rota", "here:lately", "here:new", "here:main", "here:old", "server:team/van", "server:parking"]);
    expect(rows.find((r) => r.name === "team/van")).toMatchObject({ ref: "origin/team/van" });
    expect(rows.find((r) => r.name === "main")).toMatchObject({ send: 0, get: 2 });
    expect(rows.find((r) => r.name === "old")?.onlyHere).toBe(true);
    expect(groupsOf(rows).map((g) => [g.title, g.rows.length])).toEqual([["On this computer", 5], ["Only on the server", 2]]);
  });
  it("leaves out a server's branch that one here follows under another name, and names the server when there are several", () => {
    const rows = rowsOf([b("mine", { upstream: "origin/theirs" }), b("origin/theirs", { remote: true }), b("fork/theirs", { remote: true }), b("fork/x", { remote: true, at: 2 }), b("origin/x", { remote: true, at: 1 })]);
    expect(rows.map((r) => [r.ref, r.server])).toEqual([["mine", undefined], ["origin/x", "origin"], ["fork/theirs", "fork"]]);
  });
  it("says nothing of a server where there is none", () => { expect(rowsOf([b("a")])[0]?.onlyHere).toBeUndefined(); });
  it("finds by name, by plain words and by the last commit's words, the exact name first", () => {
    const rows = rowsOf([b("rota-fix-2", { at: 9 }), b("rota-fix", { at: 1 }), b("main", { at: 5, subject: "Parking behind the hall" })]);
    expect(findRows(rows, "rota fix").map((r) => r.name)).toEqual(["rota-fix", "rota-fix-2"]);
    expect(findRows(rows, "behind").map((r) => r.name)).toEqual(["main"]);
    expect(findRows(rows, "zzz")).toEqual([]);
    expect(findRows(rows, "  ")).toHaveLength(3);
  });
  it("says what is to send and to get, else what sets a branch apart", () => {
    const row = (o: object) => rowState({ name: "a", ref: "a", place: "here", subject: "", at: 0, ...o });
    expect(row({ send: 2, get: 1, merged: true })).toBe("2 to send, 1 to get");
    expect(row({ send: 0, get: 0 })).toBe("");
    expect(row({ onlyHere: true })).toBe("not on the server");
    expect(row({ onlyHere: true, merged: true })).toBe("merged");
    expect(row({ gone: true, get: 3 })).toBe("deleted on the server");
  });
  it("keeps the last few used, each once, and reads only names out of what was stored", () => {
    expect(withRecent(["a", "b"], "b")).toEqual(["b", "a"]);
    expect(withRecent(Array.from({ length: 20 }, (_, i) => `n${i}`), "x")).toHaveLength(8);
    expect(readRecent(["ok", 3, "--bad", "a b", null])).toEqual(["ok"]);
    expect(readRecent({})).toEqual([]);
  });
});

describe("a name out of plain words", () => {
  it.each([
    ["Fix the rota, again!", "fix-the-rota-again"], ["JIRA-12", "JIRA-12"], ["feat/Van", "feat/Van"], ["  spring  ", "spring"], ["Don't lose Omar's edits", "dont-lose-omars-edits"],
    ["feat / new van", "feat/new-van"], ["été à Lyon", "été-à-lyon"], ["修正 名前", "修正-名前"], ["a..b", "a.b"], ["-x", "x"], ["what?", "what"], ["x.lock", "x"], ["HEAD", ""], ["!!!", ""], ["", ""], ["a ~ b ^ c", "a-b-c"], ["fix (#12)", "fix-#12"],
  ])("%s → %s", (typed, name) => { expect(branchName(typed)).toBe(name); if (name) expect(validBranch(name)).toBe(true); });
  it("stays within what git takes, however long", () => {
    const name = branchName("a very long story about the parking ".repeat(20));
    expect(name.length).toBeLessThanOrEqual(100); expect(validBranch(name)).toBe(true);
    expect(validBranch(branchName(`${"修".repeat(300)} 正`))).toBe(true);
  });
  it("refuses what the host refuses", () => { for (const bad of ["", "-a", "/a", "a/", "a.", "a.lock", "a..b", "a//b", "a@{1}", "@", "a b", "a~1", "a:b", "x/.y", "HEAD"]) expect(validBranch(bad), bad).toBe(false); });
});

describe("words", () => {
  it("names files", () => { expect([named(["a/x.ts"]), named(["x", "y"]), named(["x", "y", "z", "w"])]).toEqual(["x.ts", "x and y", "x, y and 2 more"]); });
  it("offers only what was put aside on the way out of this branch", () => {
    const s = (sha: string, branch: string | null, message: string | null): GitStash => ({ ref: "stash@{0}", sha, branch, message, at: 1 });
    const list = [s("1", "main", "Half an idea"), s("2", "rota", "Before switching to main"), s("3", "main", "Before switching to rota")];
    expect(waitingFor(list, "main")?.sha).toBe("3");
    expect(waitingFor(list, "main", new Set(["3"]))).toBeUndefined();
    expect(waitingFor(list, null)).toBeUndefined();
  });
  it("sees whether there is a server", () => { expect(hasRemote('[core]\n\tx = 1\n[remote "origin"]\n\turl = x\n')).toBe(true); expect(hasRemote("[core]\n")).toBe(false); });
});

describe("every refusal is a plain sentence, with the way on", () => {
  const at = { branch: "main", open: "rota" };
  const no = (reason: string, detail: object = {}, doing: Doing = "switch", code = "conflict") => stopOf(Object.assign(new Error("git: said so"), { code, detail: { reason, ...detail } }), doing, at);
  it("files that would be written over are named, and can be put aside for each thing pressed", () => {
    expect(no("would_overwrite", { files: ["a.ts", "b.ts"], count: 9 })).toEqual({ text: "main has other versions of files you changed and did not commit.", files: ["a.ts", "b.ts"], count: 9, ways: [{ do: "aside", words: "Put my changes aside, then switch" }] });
    expect(no("would_overwrite", { files: ["a"] }, "get").ways).toEqual([{ do: "aside", words: "Put my changes aside, then get them" }]);
    expect(no("would_overwrite", { files: ["a"] }, "bring").ways).toEqual([{ do: "aside", words: "Put my changes aside, then bring it in" }]);
    expect(no("would_overwrite", { files: ["a"] }, "back").ways).toEqual([]);
  });
  it("has words for every reason the host has", () => {
    const reasons = ["in_progress", "unresolved", "branch_exists", "no_such_branch", "in_other_worktree", "commits_not_on_branch", "no_commits", "detached", "no_upstream", "upstream_gone", "diverged", "behind", "no_remote", "no_such_remote", "which_remote", "refused_by_remote",
      "sign_in_needed", "unknown_host_key", "offline", "repository_not_found", "remote_outside", "remote_address", "no_such_stash", "branch_open", "not_merged", "unrelated"];
    for (const r of reasons) { const s = no(r); expect(s.text, r).not.toMatch(/git: said so|undefined|null|NaN|!/); expect(s.text, r).toMatch(/[.?:]$/); }
  });
  it("counts, and leads on", () => {
    expect(no("diverged", { ahead: 2, behind: 3 }, "get")).toMatchObject({ text: "You and the server both have new commits on rota: 2 here, 3 there. They have to be put together.", ways: [{ do: "bringTheirs" }] });
    expect(no("behind", {}, "send").ways[0]).toMatchObject({ do: "get" });
    expect(no("no_upstream", {}, "get").ways[0]).toMatchObject({ do: "send", words: "Send rota" });
    expect(no("which_remote", { remotes: ["origin", "fork"] }, "send").ways).toEqual([{ do: "sendTo", words: "Send to origin", to: "origin" }, { do: "sendTo", words: "Send to fork", to: "fork" }]);
    expect(no("commits_not_on_branch", { count: 1 }).text).toBe("1 commit made here is on no branch, and would be lost. Start a branch here first to keep it.");
    expect(no("no_remote", {}, "send").commands).toEqual(["git remote add origin <address>"]);
    expect(no("sign_in_needed", { stderr: "fatal: no" }, "send", "upstream_error")).toMatchObject({ commands: ["git push"], details: "fatal: no" });
  });
  it("falls back to what is known of a commit, or of git itself", () => {
    expect(stopOf(Object.assign(new Error("x"), { code: "capability_not_granted" }), "switch", at).text).toMatch(/not allowed to use git/);
    expect(stopOf(Object.assign(new Error("git: x"), { code: "conflict", detail: { stderr: "Please tell me who you are.", code: 128 } }), "bring", at).commands).toHaveLength(2);
    expect(stopOf(Object.assign(new Error("x"), { code: "timeout" }), "send", at).text).toMatch(/took too long/);
    expect(stopOf(new Error("odd"), "switch", at)).toMatchObject({ text: "Could not switch to main.", details: "odd" });
  });
  it("asks about edits that are not saved", () => {
    expect(unsavedStop("switch", "main", ["a"])).toMatchObject({ text: "One open file has edits that are not saved, and main has another version.", ways: [{ do: "aside", words: "Save, put aside, then switch" }] });
  });
});
