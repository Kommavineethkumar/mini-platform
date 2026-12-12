// Typed helpers over `host.git` (crates/mini-caps/src/git.rs). Reading ops work with `mode: "r"`; the rest need "rw".
import type {
  GitHunkOptions, GitBranch, GitCommit, GitDiff, GitDiffOptions, GitStatus, GitWorktree, GitWorktreeAddOptions, GitWorktreeAdded, GitWorktreeRemoveOptions, GitMergeOptions, GitMerged,
} from "@mini/types";
import type { CapCaller } from "./caps";

type Repo = { repo?: string };
type Paths = Repo & { paths?: string[]; all?: boolean };

export interface Git {
  stageHunk(opts: GitHunkOptions): Promise<GitStatus>;
  unstageHunk(opts: GitHunkOptions): Promise<GitStatus>;
  push(opts: Repo): Promise<{url: string; branch: string}>;
  status(opts?: Repo): Promise<GitStatus>;
  diff(opts?: GitDiffOptions): Promise<GitDiff>;
  branches(opts?: Repo & { remote?: boolean }): Promise<{ branches: GitBranch[]; current: string | null }>;
  worktrees(opts?: Repo): Promise<{ worktrees: GitWorktree[]; repo: string }>;
  log(opts?: Repo & { limit?: number; ref?: string; since?: string; paths?: string[] }): Promise<GitCommit[]>;
  stage(opts: Paths): Promise<GitStatus>;
  unstage(opts: Paths): Promise<GitStatus>;
  /** Throw away work-tree changes to `paths`; `untracked: true` also deletes new files there. */
  discard(opts: Repo & { paths: string[]; untracked?: boolean }): Promise<GitStatus & { discarded: { tracked: number; untracked: number } }>;
  commit(opts: Repo & { message: string; all?: boolean; paths?: string[]; allowEmpty?: boolean }): Promise<GitCommit>;
  worktreeAdd(opts: GitWorktreeAddOptions): Promise<GitWorktreeAdded>;
  worktreeRemove(opts: GitWorktreeRemoveOptions): Promise<{ removed: boolean; path: string; branch?: string; branchDeleted: boolean }>;
  /** Merge a local branch into the one checked out in `repo`. A merge that clashes is undone and throws a conflict naming the files. */
  merge(opts: GitMergeOptions): Promise<GitMerged>;
}

export const makeGit = (c: CapCaller): Git => ({
  stageHunk: (o) => c.cap("host.git", "stageHunk", o),
  unstageHunk: (o) => c.cap("host.git", "unstageHunk", o),
  push: (o) => c.cap("host.git", "push", o),
  status: (o = {}) => c.cap("host.git", "status", o),
  diff: (o = {}) => c.cap("host.git", "diff", o),
  branches: (o = {}) => c.cap("host.git", "branches", o),
  worktrees: (o = {}) => c.cap("host.git", "worktrees", o),
  async log(o = {}) { const r = await c.cap<{ commits?: GitCommit[] }>("host.git", "log", o); return r?.commits ?? []; },
  stage: (o) => c.cap("host.git", "stage", o),
  unstage: (o) => c.cap("host.git", "unstage", o),
  discard: (o) => c.cap("host.git", "discard", o),
  async commit(o) { const r = await c.cap<{ commit: GitCommit }>("host.git", "commit", o); return r.commit; },
  worktreeAdd: (o) => c.cap("host.git", "worktreeAdd", o),
  worktreeRemove: (o) => c.cap("host.git", "worktreeRemove", o),
  merge: (o) => c.cap("host.git", "merge", o),
});
