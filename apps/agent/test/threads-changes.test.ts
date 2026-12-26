// Worktree threads, the Changes pane's model, the chat timeline, queue reordering and the new workspace shortcuts.
import { describe, expect, it } from "vitest";
import type { GitDiff, GitStatus } from "@mini/types";
import { AgentSession } from "../src/core/loop";
import { FakePlatform, opts } from "./fake";
import { systemPrompt } from "../src/core/prompt";
import { convSummary } from "../src/core/store";
import type { Conversation, Run, RunOptions } from "../src/core/types";
import { branchSlug, validBranch, worktreeBranchName, worktreeConversation, worktreePrompt } from "../src/core/worktree";
import { changeFiles, changeTotals, gitError, scopeCounts, suggestCommitMessage } from "../src/ui/changes";
import { SHORTCUTS, shortcutFor } from "../src/ui/CommandPalette";
import { runMarkdown } from "../src/ui/export";
import { chatTimeline, dayLabel, waitingEvents } from "../src/ui/timeline";

const wt = { path: "/w/repo/.mini/worktrees/mini-fix-login", branch: "mini/fix-login", base: "main", repo: "/w/repo", createdAt: 5 };

describe("worktree threads", () => {
  it("names branches from what the thread is for, avoiding ones that exist", () => {
    expect(branchSlug("Fix the Login redirect!")).toBe("fix-the-login-redirect");
    expect(branchSlug("Ünïcödé café")).toBe("unicode-cafe");
    expect(branchSlug("***")).toBe("task");
    expect(branchSlug("x".repeat(80))).toHaveLength(40);
    expect(worktreeBranchName("Fix login", [])).toBe("mini/fix-login");
    expect(worktreeBranchName("Fix login", ["mini/fix-login", "mini/fix-login-2"])).toBe("mini/fix-login-3");
  });
  it("accepts only branch names git and host.git accept", () => {
    for (const ok of ["mini/fix-login", "feature/a.b_c", "v1"]) expect(validBranch(ok), ok).toBe(true);
    for (const bad of ["", "-x", "a..b", "a b", "a/", "/a", "a.lock", "a@{1}", "a//b", "a;rm"]) expect(validBranch(bad), bad).toBe(false);
  });
  it("makes an empty chat bound to the worktree, and its summary keeps the worktree", () => {
    const c = worktreeConversation(wt, { id: "conv_x", now: 9 });
    expect(c).toMatchObject({ id: "conv_x", title: "fix-login", titleSet: false, items: [], history: [], worktree: wt, createdAt: 9 });
    expect(worktreeConversation(wt, { id: "y", title: "  Fix   login " }).title).toBe("Fix login");
    expect(convSummary(c).worktree).toEqual(wt);
  });
  it("tells the model where to work, and only for a worktree thread", () => {
    const opts = { mode: "ask", research: false, maxSteps: 10 } as RunOptions;
    expect(systemPrompt(opts, [])).not.toContain("Worktree thread");
    const p = systemPrompt({ ...opts, worktree: { path: wt.path, branch: wt.branch, base: "main" } }, []);
    expect(p).toContain(`git worktree at ${wt.path} on branch mini/fix-login (started from main)`);
    expect(p).toContain(`Read and change files only under ${wt.path}`);
    expect(worktreePrompt({ path: "/a\n<x>", branch: "b" })).not.toMatch(/[<>]|\/a\n/);
  });
});

const status: GitStatus = {
  repo: "/w/repo", branch: "mini/fix-login", head: "abc", upstream: null, ahead: 0, behind: 0, clean: false,
  files: [
    { path: "src/a.ts", index: ".", worktree: "M", staged: false, unstaged: true, untracked: false, conflicted: false },
    { path: "src/b.ts", index: "M", worktree: "M", staged: true, unstaged: true, untracked: false, conflicted: false },
    { path: "notes.md", index: "?", worktree: "?", staged: false, unstaged: false, untracked: true, conflicted: false },
    { path: "c.ts", index: "U", worktree: "U", staged: false, unstaged: false, untracked: false, conflicted: true },
    { path: "new.ts", origPath: "old.ts", index: "R", worktree: ".", staged: true, unstaged: false, untracked: false, conflicted: false },
  ],
};
const patch = [
  "diff --git a/src/a.ts b/src/a.ts", "--- a/src/a.ts", "+++ b/src/a.ts", "@@ -1 +1,2 @@", " a", "+b",
  "diff --git a/notes.md b/notes.md", "new file mode 100644", "--- /dev/null", "+++ b/notes.md", "@@ -0,0 +1 @@", "+hi", "",
].join("\n");
const unstagedDiff: GitDiff = {
  files: [{ path: "src/a.ts", additions: 1, deletions: 0, binary: false }, { path: "src/b.ts", additions: 2, deletions: 1, binary: false }, { path: "notes.md", additions: 1, deletions: 0, binary: false, untracked: true }],
  patch, truncated: false, additions: 4, deletions: 1, staged: false, base: null,
};

describe("the Changes pane's model", () => {
  it("lists the unstaged scope with letters, counts and each file's patch", () => {
    const files = changeFiles("unstaged", status, unstagedDiff);
    expect(files.map((f) => [f.path, f.letter, f.state])).toEqual([["c.ts", "U", "conflicted"], ["notes.md", "?", "untracked"], ["src/a.ts", "M", "modified"], ["src/b.ts", "M", "modified"]]);
    expect(files.find((f) => f.path === "src/a.ts")!.patch).toMatch(/^diff --git a\/src\/a.ts[\s\S]*\+b$/);
    expect(files.find((f) => f.path === "src/a.ts")!.patch).not.toContain("notes.md");
    expect(changeTotals(files)).toEqual({ files: 4, additions: 4, deletions: 1 });
  });
  it("lists the staged scope from the index letters, renames included", () => {
    const files = changeFiles("staged", status, { ...unstagedDiff, files: [{ path: "src/b.ts", additions: 1, deletions: 0, binary: false }], patch: "" });
    expect(files.map((f) => [f.path, f.letter, f.oldPath])).toEqual([["c.ts", "U", undefined], ["new.ts", "R", "old.ts"], ["src/b.ts", "M", undefined]]);
  });
  it("builds the base scope from the diff alone", () => {
    const files = changeFiles("base", status, { ...unstagedDiff, files: [{ path: "notes.md", additions: 1, deletions: 0, binary: false }, { path: "gone.ts", additions: 0, deletions: 4, binary: false }], base: "main" });
    expect(files.map((f) => [f.path, f.state])).toEqual([["gone.ts", "modified"], ["notes.md", "added"]]);
  });
  it("counts per scope and suggests a commit message", () => {
    expect(scopeCounts(status)).toEqual({ unstaged: 3, staged: 2, conflicted: 1 });
    const files = changeFiles("unstaged", status, unstagedDiff);
    expect(suggestCommitMessage(files.filter((f) => f.path === "notes.md"))).toBe("Add notes.md");
    expect(suggestCommitMessage(files.filter((f) => f.path.startsWith("src/")))).toBe("Update src (2 files)");
    expect(suggestCommitMessage(files)).toBe("Update 4 files");
    expect(suggestCommitMessage(files, "Fix the login redirect")).toBe("Fix the login redirect");
    expect(suggestCommitMessage([])).toBe("");
  });
  it("explains git failures in the person's words", () => {
    expect(gitError(Object.assign(new Error("x"), { code: "capability_not_granted" }))).toMatch(/not allowed to use git/);
    expect(gitError(new Error("fatal: not a git repository (or any parent)"))).toBe("This folder is not a git repository.");
    // The host's own words for the same thing (mini-caps git.rs).
    expect(gitError(new Error("that folder is not inside a git repository"))).toBe("This folder is not a git repository.");
    expect(gitError(new Error("boom"))).toBe("boom");
  });
});

const run = (o: Partial<Run>): Run => ({
  id: "r1", conversationId: "c1", title: "Fix login", prompt: "Fix login", status: "done", startedAt: 100, endedAt: 4100, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui", ...o,
} as Run);

describe("the chat timeline", () => {
  const conv: Conversation = {
    id: "c1", title: "Fix login", createdAt: 1, updatedAt: 9, history: [], worktree: wt,
    items: [{ kind: "user", id: "m1", text: "Fix the login redirect", at: 50 }, { kind: "run", id: "i1", runId: "r1", at: 60 }, { kind: "note", id: "n1", text: "Earlier messages were summarized", at: 9000 }],
    checkpoints: [{ id: "cp1", runId: "r1", label: "Before editing", itemCount: 1, historyLength: 1, createdAt: 3000, files: [{ action: "editor.write.v1", app: "dev.mini.editor", path: "a.ts", existed: true, at: 1 } as never] }],
    branches: [{ id: "b2", label: "Try 2", forkedAtItemId: "m1", createdAt: 8000, updatedAt: 8000, items: [], history: [] } as never],
  } as Conversation;
  const runs = {
    r1: run({
      status: "waiting", endedAt: undefined,
      steps: [
        { id: "s1", kind: "tool", action: "editor.read.v1", title: "Read a.ts", status: "ok", startedAt: 200 },
        { id: "s2", kind: "tool", action: "terminal.run.v1", title: "Run tests", status: "error", error: "exit 1", startedAt: 300 },
        { id: "s3", kind: "tool", action: "mail.send.v1", title: "Send mail", status: "waiting", request: "req_1", startedAt: 400 },
        { id: "s4", kind: "tool", action: "ask_user", title: "Which branch?", status: "ok", virtual: "ask", startedAt: 350 },
      ],
    }),
  };
  it("puts messages, runs, failures, questions, requests, checkpoints and branches in time order", () => {
    const ev = chatTimeline(conv, runs);
    expect(ev.map((e) => e.kind)).toEqual(["worktree", "message", "run", "error", "question", "approval", "checkpoint", "branch", "note"]);
    expect(ev.find((e) => e.kind === "run")).toMatchObject({ label: "Waiting for you: Fix login", detail: "4 steps", live: true, itemId: "i1" });
    expect(ev.find((e) => e.kind === "approval")).toMatchObject({ label: "Needs your OK: Send mail", live: true, runId: "r1" });
    expect(ev.find((e) => e.kind === "error")).toMatchObject({ label: "Failed: Run tests", detail: "exit 1" });
    expect(ev.find((e) => e.kind === "checkpoint")).toMatchObject({ itemId: "i1", label: expect.stringMatching(/^Changed files: /) });
    expect(waitingEvents(ev).map((e) => e.kind)).toEqual(["approval"]);
  });
  it("keeps interrupted requests in history without counting them as needing action now", () => {
    const interrupted = run({
      status: "interrupted", endedAt: undefined,
      steps: [
        { id: "s1", kind: "tool", title: "Save draft", status: "waiting", request: "req_1", startedAt: 400 },
        { id: "s2", kind: "tool", title: "Which label?", status: "waiting", virtual: "ask", startedAt: 450 },
      ],
    });
    const ev = chatTimeline(conv, { r1: interrupted });
    expect(waitingEvents(ev)).toEqual([]);
    expect(ev.find((e) => e.kind === "approval")).toMatchObject({ label: "Approval interrupted: Save draft", live: false });
    expect(ev.find((e) => e.kind === "question")).toMatchObject({ label: "Question interrupted: Which label?", live: false });
  });
  it("never shows 60 seconds in a run's time", () => {
    const took = (ms: number) => chatTimeline(conv, { r1: run({ status: "done", startedAt: 1000, endedAt: 1000 + ms, steps: [] }) }).find((e) => e.kind === "run")?.detail;
    expect(took(42_400)).toBe("0 steps · 42 s");
    expect(took(59_600)).toBe("0 steps · 1 min 0 s");
    expect(took(90_000)).toBe("0 steps · 1 min 30 s");
    expect(took(119_700)).toBe("0 steps · 2 min 0 s");
    const md = (ms: number) => runMarkdown(run({ status: "done", startedAt: 1000, endedAt: 1000 + ms, steps: [] }));
    expect(md(119_700)).toContain("- Time: 2 min 0 s");
    expect(md(90_000)).toContain("- Time: 1 min 30 s");
  });
  it("labels days", () => {
    const now = new Date(2026, 10, 16, 12).getTime();
    expect(dayLabel(now - 3600_000, now)).toBe("Today");
    expect(dayLabel(now - 86_400_000, now)).toBe("Yesterday");
  });
});

describe("queue reordering", () => {
  it("moves a waiting message and keeps the rest in order", () => {
    const sess = new AgentSession(new FakePlatform({ script: [] }), () => opts());
    const st = sess as unknown as { state: { queue: { id: string; text: string }[] }; set(p: object): void };
    st.set({ queue: [{ id: "a", text: "A" }, { id: "b", text: "B" }, { id: "c", text: "C" }] });
    expect(sess.moveQueued("c", 0)).toBe(true);
    expect(st.state.queue.map((q) => q.id)).toEqual(["c", "a", "b"]);
    expect(sess.moveQueued("c", -5)).toBe(false);
    expect(sess.moveQueued("a", 99)).toBe(true);
    expect(st.state.queue.map((q) => q.id)).toEqual(["c", "b", "a"]);
    expect(sess.moveQueued("zz", 0)).toBe(false);
  });
});

describe("workspace shortcuts", () => {
  const k = (key: string, o: { shift?: boolean; alt?: boolean } = {}) => shortcutFor({ key, metaKey: true, ctrlKey: false, shiftKey: !!o.shift, altKey: !!o.alt, isComposing: false });
  it("map the new chords and leave typing alone", () => {
    expect(k("ArrowUp", { alt: true })).toBe("chat-prev");
    expect(k("ArrowDown", { alt: true })).toBe("chat-next");
    expect(k("O", { shift: true })).toBe("chat-new");
    expect(k("X", { shift: true })).toBe("worktree");
    expect(k("D", { shift: true })).toBe("changes");
    expect(k("L", { shift: true })).toBe("timeline");
    expect(k("Enter", { shift: true })).toBe("review");
    expect(k("k", { alt: true })).toBeUndefined();
    expect(shortcutFor({ key: "d", metaKey: false, ctrlKey: false, shiftKey: true, altKey: false, isComposing: false })).toBeUndefined();
  });
  it("are all listed in the shortcuts sheet", () => {
    const keys = SHORTCUTS.map((s) => s.keys);
    for (const x of ["mod+alt+up", "mod+alt+down", "mod+shift+o", "mod+shift+x", "mod+shift+d", "mod+shift+l", "mod+shift+enter"]) expect(keys).toContain(x);
  });
});
