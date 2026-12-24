// Typed helpers over `host.git` (crates/mini-caps/src/git.rs). Reading ops work with `mode: "r"`; the rest need "rw".
import type {
  GitHunkOptions, GitBranch, GitCommit, GitDiff, GitDiffOptions, GitStatus, GitWorktree, GitWorktreeAddOptions, GitWorktreeAdded, GitWorktreeRemoveOptions, GitMergeOptions, GitMerged,
  GitBlame, GitBlameOptions, GitCommitInfo, GitConflict, GitFetched, GitFetchOptions, GitFileCommit, GitLogOptions, GitMergeContinued, GitMergeState, GitPulled, GitPushed,
  GitAmended, GitAmendOptions, GitExactCommit, GitExactOptions, GitUncommitted, GitUncommitOptions, GitPushOptions, GitShown, GitShowOptions, GitStash, GitStashRestored, GitStashSaved, GitSwitched, GitSwitchOptions,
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
  /** Commits, newest first. With `follow` each also says what the file was called in it. */
  log(opts?: GitLogOptions): Promise<GitFileCommit[]>;
  stage(opts: Paths): Promise<GitStatus>;
  unstage(opts: Paths): Promise<GitStatus>;
  /** Throw away work-tree changes to `paths`; `untracked: true` also deletes new files there. */
  discard(opts: Repo & { paths: string[]; untracked?: boolean }): Promise<GitStatus & { discarded: { tracked: number; untracked: number } }>;
  commit(opts: Repo & { message: string; all?: boolean; paths?: string[]; allowEmpty?: boolean }): Promise<GitCommit>;
  worktreeAdd(opts: GitWorktreeAddOptions): Promise<GitWorktreeAdded>;
  worktreeRemove(opts: GitWorktreeRemoveOptions): Promise<{ removed: boolean; path: string; branch?: string; branchDeleted: boolean }>;
  /** Merge a local branch into the one checked out in `repo`. A merge that clashes is undone and throws a conflict naming the files. */
  merge(opts: GitMergeOptions): Promise<GitMerged>;
  /** A file as it was at a revision, or as it is staged. No such file, a binary one or one too large is an answer (`kind`), not an error. */
  show(opts: GitShowOptions): Promise<GitShown>;
  /** One commit in full: message, people, refs and the files it changed. `diff({ commit })` has the patch. */
  commitInfo(opts: Repo & { rev: string }): Promise<GitCommitInfo>;
  /** Who last changed each line, as ranges. `text` blames what is typed but not saved. `blameAt` finds a line's commit. */
  blame(opts: GitBlameOptions): Promise<GitBlame>;
  /** Open another branch, or start one with `create`. Changes that do not clash come along; ones that would be overwritten stop it (`would_overwrite`, with `files`). */
  switchBranch(opts: GitSwitchOptions): Promise<GitSwitched>;
  /** Learn what is new on a remote. No file changes. */
  fetch(opts?: GitFetchOptions): Promise<GitFetched>;
  /** Fetch, then move the branch forward to what it follows. Never merges: `diverged` (with `ahead` and `behind`) when both sides have commits. */
  pull(opts?: Repo): Promise<GitPulled>;
  /** Push a branch to its own name on any remote, never forced. `behind` when the remote has commits that are not here. */
  pushBranch(opts?: GitPushOptions): Promise<GitPushed>;
  /** Put all changes aside, new files included, leaving the last commit. */
  stashSave(opts?: Repo & { message?: string }): Promise<GitStashSaved>;
  /** What was put aside, newest first. */
  stashList(opts?: Repo): Promise<GitStash[]>;
  /** Bring changes back (the newest, unless `ref` names one) and take the entry off the list, unless `keep` or a conflict. A dropped entry's `sha` also works while git still has it. */
  stashRestore(opts?: Repo & { ref?: string; keep?: boolean }): Promise<GitStashRestored>;
  /** Throw changes away that were put aside. */
  stashDrop(opts: Repo & { ref: string }): Promise<{ dropped: GitStash; stashes: GitStash[] }>;
  /** The versions of a conflicted file. */
  conflicts(opts: Repo & { path: string }): Promise<GitConflict>;
  /** Mark a conflicted file as settled, as it is on disk. Refused while conflict markers are left (`markers_left`, with `lines`), unless `force`. */
  resolve(opts: Repo & { path: string; force?: boolean }): Promise<GitStatus>;
  /** Whether a merge, rebase, cherry-pick or revert is in progress, and what is left to settle. */
  mergeState(opts?: Repo): Promise<GitMergeState>;
  /** Cancel what is in progress and go back to before it. Conflicts settled so far are lost. */
  mergeAbort(opts?: Repo): Promise<GitStatus & { aborted: string }>;
  /** Finish the merge, or go on to the next conflict of a rebase. `message` is only for a merge. */
  mergeContinue(opts?: Repo & { message?: string }): Promise<GitMergeContinued>;
  /** Add files to the last commit, or give it another message. Only while no remote has it (`already_sent`), and only the commit named in `head` (`head_moved`). */
  amend(opts: GitAmendOptions): Promise<GitAmended>;
  /** Take the last commit back and keep what it changed, staged. Under the same conditions as `amend`; a merge is refused (`merge_commit`). */
  uncommit(opts: GitUncommitOptions): Promise<GitUncommitted>;
  /**
   * Commit exactly these files and hunks in one step, and leave everything else as it is, staged or not. Refused, with nothing changed,
   * when a file moved since (`patch_stale`) or its staged version can't be told apart from what goes in (`staged_apart`), both with `path`.
   */
  commitExactly(opts: GitExactOptions): Promise<GitExactCommit>;
}

export const makeGit = (c: CapCaller): Git => ({
  stageHunk: (o) => c.cap("host.git", "stageHunk", o),
  unstageHunk: (o) => c.cap("host.git", "unstageHunk", o),
  push: (o) => c.cap("host.git", "push", o),
  status: (o = {}) => c.cap("host.git", "status", o),
  diff: (o = {}) => c.cap("host.git", "diff", o),
  branches: (o = {}) => c.cap("host.git", "branches", o),
  worktrees: (o = {}) => c.cap("host.git", "worktrees", o),
  async log(o = {}) { const r = await c.cap<{ commits?: GitFileCommit[] }>("host.git", "log", o); return r?.commits ?? []; },
  stage: (o) => c.cap("host.git", "stage", o),
  unstage: (o) => c.cap("host.git", "unstage", o),
  discard: (o) => c.cap("host.git", "discard", o),
  async commit(o) { const r = await c.cap<{ commit: GitCommit }>("host.git", "commit", o); return r.commit; },
  worktreeAdd: (o) => c.cap("host.git", "worktreeAdd", o),
  worktreeRemove: (o) => c.cap("host.git", "worktreeRemove", o),
  merge: (o) => c.cap("host.git", "merge", o),
  show: (o) => c.cap("host.git", "show", o),
  commitInfo: (o) => c.cap("host.git", "commitInfo", o),
  blame: (o) => c.cap("host.git", "blame", o),
  switchBranch: (o) => c.cap("host.git", "switchBranch", o),
  fetch: (o = {}) => c.cap("host.git", "fetch", o),
  pull: (o = {}) => c.cap("host.git", "pull", o),
  pushBranch: (o = {}) => c.cap("host.git", "pushBranch", o),
  stashSave: (o = {}) => c.cap("host.git", "stash", { ...o, action: "save" }),
  async stashList(o = {}) { const r = await c.cap<{ stashes?: GitStash[] }>("host.git", "stash", { ...o, action: "list" }); return r?.stashes ?? []; },
  stashRestore: (o = {}) => c.cap("host.git", "stash", { ...o, action: "restore" }),
  stashDrop: (o) => c.cap("host.git", "stash", { ...o, action: "drop" }),
  conflicts: (o) => c.cap("host.git", "conflicts", o),
  resolve: (o) => c.cap("host.git", "resolve", o),
  mergeState: (o = {}) => c.cap("host.git", "mergeState", o),
  mergeAbort: (o = {}) => c.cap("host.git", "mergeAbort", o),
  mergeContinue: (o = {}) => c.cap("host.git", "mergeContinue", o),
  amend: (o) => c.cap("host.git", "amend", o),
  uncommit: (o) => c.cap("host.git", "uncommit", o),
  commitExactly: (o) => c.cap("host.git", "commitExactly", o),
});
