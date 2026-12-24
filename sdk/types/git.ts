// Shapes of the `host.git` capability (crates/mini-caps/src/git.rs). Every op takes `repo` (a folder in the
// repository, default: the first granted root); paths are repository-relative.

/** One changed file from `status`. `index`/`worktree` are the porcelain v2 XY letters ("." = unchanged, "?" = untracked). */
export interface GitStatusFile {
  path: string;
  origPath?: string | null;
  index: string;
  worktree: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  conflicted: boolean;
}

export interface GitStatus {
  repo: string;
  branch: string | null;
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitStatusFile[];
  clean: boolean;
}

export interface GitDiffFile {
  path: string;
  oldPath?: string | null;
  additions: number;
  deletions: number;
  binary: boolean;
  untracked?: boolean;
}

export interface GitHunkOptions { repo?: string; path: string; hunkHeader: string; patchHash: string }

export interface GitDiff {
  patchHash?: string | null;
  files: GitDiffFile[];
  /** The unified patch; `null` when asked for `stat` only. */
  patch: string | null;
  truncated: boolean;
  additions: number;
  deletions: number;
  staged: boolean;
  /** What it is compared with. For a `commit`, its first parent's id, or `null` for a first commit. */
  base: string | null;
  /** The newer side, when `to` was asked for. */
  to?: string;
  /** The commit, when `commit` was asked for. */
  commit?: string;
}

export interface GitDiffOptions {
  repo?: string;
  staged?: boolean;
  base?: string;
  /** Compare `base` with this revision instead of with the work tree. */
  to?: string;
  /** What one commit changed, against its first parent. Use it alone, without `base` or `to`. */
  commit?: string;
  paths?: string[];
  context?: number;
  includeUntracked?: boolean;
  stat?: boolean;
}

export interface GitBranch {
  name: string;
  head: string;
  upstream: string | null;
  current: boolean;
  remote: boolean;
  /** Committer time of the tip, in ms. */
  at: number;
  subject: string;
}

export interface GitWorktree {
  path: string;
  head?: string;
  branch?: string;
  detached?: boolean;
  bare?: boolean;
  locked?: boolean;
  prunable?: boolean;
  /** The main checkout (listed first by git). */
  main: boolean;
}

export interface GitCommit {
  sha: string;
  short: string;
  author: string;
  email: string;
  /** Author time in ms. */
  at: number;
  parents: string[];
  subject: string;
}

/** A commit in a log that follows one file: what the file was called in it. */
export interface GitFileCommit extends GitCommit {
  /** The file's name in this commit; the one to pass to `show` with this `sha`. */
  path?: string;
  /** Its name before, when this commit renamed it. */
  oldPath?: string;
}

export interface GitLogOptions {
  repo?: string;
  /** At most 500 (default 50). */
  limit?: number;
  /** Leave out this many of the newest first, for the next page. */
  skip?: number;
  ref?: string;
  since?: string;
  paths?: string[];
  /** Keep following the file through renames; needs exactly one path. */
  follow?: boolean;
  /** Only commits whose message holds this text, in any case. Text, not a pattern. */
  search?: string;
  /** Only commits whose author's name or address holds this text, in any case. */
  author?: string;
}

/**
 * What a file is at some place in the past. Only `text` has a text. `binary` also stands for text that is not UTF-8;
 * `too_large` is over 2 MiB; `missing` means no such file there; `conflicted` that the staged version is three versions.
 */
export type GitFileKind = "text" | "binary" | "too_large" | "missing" | "folder" | "submodule" | "conflicted";

export interface GitFileVersion {
  kind: GitFileKind;
  text: string | null;
  /** In bytes; `null` where there is no file. */
  size: number | null;
}

/** Give `rev` for a commit, or `index: true` for what is staged. */
export type GitShowOptions = { repo?: string; path: string } & ({ rev: string; index?: false } | { index: true; rev?: undefined });
export interface GitShown extends GitFileVersion {
  path: string;
  rev: string | null;
  /** The commit `rev` stands for; `null` for the index and before the first commit. */
  sha: string | null;
  index: boolean;
}

export interface GitRef { name: string; kind: "branch" | "remote" | "tag"; current: boolean }

export interface GitCommitFile extends GitDiffFile {
  status: "added" | "modified" | "deleted" | "renamed" | "copied" | "type";
}

/** One commit in full. Its files are what it changed against its first parent. */
export interface GitCommitInfo extends GitCommit {
  /** The message after the subject; may be empty. */
  body: string;
  committer: string;
  committerEmail: string;
  /** Committer time in ms. */
  committedAt: number;
  /** Branches and tags that are exactly at this commit. */
  refs: GitRef[];
  /** At most 2000; `fileCount` has the number of all of them. */
  files: GitCommitFile[];
  fileCount: number;
  additions: number;
  deletions: number;
  truncated: boolean;
}

export interface GitBlameOptions {
  repo?: string;
  path: string;
  /** Blame the file as it was at this revision (default: as it is on disk). */
  rev?: string;
  /** From 1. A range past the end of the file is cut to it. */
  startLine?: number;
  endLine?: number;
  /** Blame this text, not saved yet, in place of the file on disk, so lines match what the editor shows. */
  text?: string;
  /** Look past commits that only changed white space. */
  ignoreWhitespace?: boolean;
}

/** `count` lines from `start` (from 1) that one commit last changed. */
export interface GitBlameRange {
  start: number;
  count: number;
  /** `null`: not committed yet. */
  sha: string | null;
  /** Where these lines were in that commit. Absent when not committed. */
  origStart?: number;
  /** What the file was called in that commit, only where it differs from the path asked about. */
  path?: string;
}

export interface GitBlameCommit {
  sha: string;
  author: string;
  /** Author time in ms. */
  at: number;
  subject: string;
  /** The file just before this commit, for "blame before this change". Absent when the commit added it. */
  previous?: { sha: string; path: string };
}

export interface GitBlame {
  path: string;
  rev: string | null;
  sha: string | null;
  /** Anything but `ok` has no ranges. `untracked`: git does not know the file yet, so every line is new. */
  state: "ok" | "untracked" | "missing" | "binary" | "too_large";
  /** In line order. */
  ranges: GitBlameRange[];
  /** The commits the ranges name, each once. */
  commits: GitBlameCommit[];
  truncated: boolean;
}

export interface GitSwitchOptions {
  repo?: string;
  branch: string;
  /** Start `branch` here instead of opening an existing one. */
  create?: boolean;
  /** With `create`: where it starts (default: here). A remote's branch such as `origin/fix` is also followed. */
  from?: string;
}
export interface GitSwitched extends GitStatus {
  switched: { from: string | null; to: string; created: boolean; upstream: string | null };
}

export interface GitFetchOptions { repo?: string; remote?: string; /** Also forget branches that are gone from the remote. */ prune?: boolean }
/** One remote branch or tag that moved: `from` is `null` when it is new, `to` when it is gone. */
export interface GitUpdatedRef { name: string; from: string | null; to: string | null }
export interface GitFetched extends GitStatus { fetched: { remote: string; updated: GitUpdatedRef[]; count: number } }
export interface GitPulled extends GitStatus { pulled: { upstream: string; from: string | null; to: string | null; commits: number } }

export interface GitPushOptions {
  repo?: string;
  /** Default: the branch checked out. */
  branch?: string;
  /** Default: where git is told to push, else the remote the branch follows, else `origin`, else the only one. */
  remote?: string;
  /** Follow the pushed branch from now on. Default: yes, unless the branch follows one on another remote. */
  setUpstream?: boolean;
}
export interface GitPushed { branch: string; remote: string; upstream: string | null; created: boolean; upToDate: boolean }

/** Changes put aside. Name one by its `sha`: `ref` is only its place in the list, which moves. */
export interface GitStash {
  ref: string;
  sha: string;
  /** The branch they were made on. */
  branch: string | null;
  /** The words given when saving, if any. */
  message: string | null;
  /** In ms. */
  at: number;
}
/** `stash` is `null` when there was nothing to put aside. */
export interface GitStashSaved extends GitStatus { stash: GitStash | null }
/** With `conflicts` the changes came back with clashes to settle, and the entry was kept. */
export interface GitStashRestored extends GitStatus { restored: { sha: string; conflicts: string[]; kept: boolean } }

export type GitMergeKind = "merge" | "rebase" | "cherryPick" | "revert" | "am";
export interface GitMergeCommit { sha: string; short: string; /** A branch or tag exactly there. */ name: string | null; subject: string }

/** A merge, rebase, cherry-pick or revert that is not finished. `state` is `null` when there is none. */
export interface GitMergeState {
  state: GitMergeKind | null;
  /** The branch it happens to (of a rebase: the one being moved). */
  branch: string | null;
  /** The commit coming in: the other branch's newest, or the one being replayed, picked or reverted. */
  incoming: GitMergeCommit | null;
  /** What a rebase puts the branch on. */
  onto: GitMergeCommit | null;
  step: number | null;
  steps: number | null;
  /** Names for the two sides of a conflict. In a rebase git's "ours" is the branch below, "theirs" your own commits. */
  ours: string | null;
  theirs: string | null;
  /** Files still to settle. Can be filled while `state` is `null`: changes brought back from aside may clash too. */
  conflicts: string[];
  canContinue: boolean;
}
/** `done: false`: it went on and stopped at the next conflict, described by `state`. */
export interface GitMergeContinued { done: boolean; sha: string | null; state: GitMergeState }

export interface GitAmendOptions {
  repo?: string;
  /** The full id of the last commit as it was seen. Another one by now is left alone. */
  head: string;
  /** Default: the message it has. */
  message?: string;
  /** Files to add to it, as they are on disk. */
  paths?: string[];
  /** Add everything that is staged instead of `paths`. With neither, only the message changes. */
  staged?: boolean;
  /** Check whether it could be done, and change nothing. */
  dryRun?: boolean;
}
/** The commit with its whole message, and the id it had before (git keeps that one for a while). */
export interface GitAmended { commit: GitCommit & { message: string }; was: string }
export interface GitUncommitOptions { repo?: string; head: string; dryRun?: boolean }
/** The commit that was taken back, or with `dryRun` would be, with its whole message. */
export interface GitUncommitted extends GitStatus { uncommitted: GitCommit & { message: string } }

/** One file of `commitExactly`: whole as it is on disk (or gone, when it is gone there), or only some of its hunks. A renamed file is two, its old path and its new one. */
export interface GitExactFile {
  path: string;
  /** The heads of the hunks that go in, as `diff({ base: "HEAD", paths: [path] })` has them, with that answer's `patchHash`. */
  hunks?: string[];
  patchHash?: string;
  /** Out of git, while the file stays on disk. */
  untrack?: boolean;
}
export interface GitExactOptions {
  repo?: string;
  message: string;
  /** The full id of the last commit as it was seen; left out only before the first one. */
  head?: string | null;
  files: GitExactFile[];
  /** Add them to the last commit instead, under the same conditions as `amend`. */
  amend?: boolean;
}
/** `settled: false`: the commit is made, but another git command kept the index, so its files still have their old versions there. `unstage` them. */
export interface GitExactCommit { commit: GitCommit & { message: string }; was: string | null; settled: boolean }

/** The versions of a conflicted file. A side of kind `missing` deleted it or never had it. */
export interface GitConflict {
  path: string;
  conflicted: boolean;
  base: GitFileVersion;
  ours: GitFileVersion;
  theirs: GitFileVersion;
  oursName: string | null;
  theirsName: string | null;
  /** Lines of the file on disk (from 1, the first 50) that are conflict markers. */
  markers: number[];
}

/** `error.detail.reason` of a `host.git` refusal, for programs. The message is for people. */
export type GitErrorReason =
  // not_found
  | "not_a_repository" | "no_such_revision" | "no_such_branch" | "no_such_remote" | "no_such_stash"
  // conflict
  | "would_overwrite" | "in_progress" | "unresolved" | "branch_exists" | "in_other_worktree" | "commits_not_on_branch" | "no_commits"
  | "detached" | "no_upstream" | "upstream_gone" | "diverged" | "no_remote" | "which_remote" | "behind" | "refused_by_remote"
  | "not_conflicted" | "markers_left" | "nothing_in_progress" | "nothing_to_commit" | "unsupported"
  | "already_sent" | "head_moved" | "merge_commit" | "patch_stale" | "staged_apart"
  // upstream_error
  | "sign_in_needed" | "unknown_host_key" | "offline" | "repository_not_found" | "remote_failed"
  // forbidden
  | "remote_outside" | "remote_address";

/** Who last changed `line` (from 1): its range and commit. `null` outside what was blamed; `commit` is `null` when the line is not committed. */
export function blameAt(blame: Pick<GitBlame, "ranges" | "commits">, line: number): { range: GitBlameRange; commit: GitBlameCommit | null } | null {
  let lo = 0;
  let hi = blame.ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const range = blame.ranges[mid]!;
    if (line < range.start) hi = mid - 1;
    else if (line >= range.start + range.count) lo = mid + 1;
    else return { range, commit: range.sha === null ? null : blame.commits.find((c) => c.sha === range.sha) ?? null };
  }
  return null;
}

export interface GitWorktreeAddOptions {
  repo?: string;
  branch: string;
  /** Start point of the new branch (default: HEAD). */
  base?: string;
  /** Create `branch` (default true); false checks out an existing branch. */
  newBranch?: boolean;
  /** Where to put it (default `<repo>/.mini/worktrees/<branch>`). */
  path?: string;
  /** Git-ignored folders of the main checkout to link into the new worktree (at most 32 plain relative paths). */
  share?: string[];
  /** Git-ignored files of the main checkout to copy into the new worktree (at most 64 plain relative paths, 1 MiB each). */
  copy?: string[];
}

/** What became of one `share` or `copy` path. An entry that was not applied never fails `worktreeAdd`. */
export interface GitWorktreeSeeded {
  path: string;
  kind: "share" | "copy";
  done: boolean;
  /** Why it was left alone; absent when `done`. */
  reason?: "missing" | "symlink" | "not_directory" | "not_file" | "too_large" | "not_ignored" | "exists" | "failed";
}

export interface GitWorktreeAdded {
  path: string; branch: string; head: string | null; base: string | null; repo: string;
  /** Canonical host workspace folder; absent on older hosts or null without a local folder. */
  workspaceFolder?: string | null;
  /** One entry per `share` and `copy` path, in that order; absent when neither list was given. */
  seeded?: GitWorktreeSeeded[];
}

export interface GitMergeOptions { repo?: string; branch: string; message?: string }
/** The branch merged, the branch it went into (the one checked out in `repo`) and the commit that branch is now at. */
export interface GitMerged { merged: string; into: string; sha: string }

export interface GitWorktreeRemoveOptions { repo?: string; path: string; force?: boolean; deleteBranch?: boolean }

/** The folder `worktreeAdd` uses by default, relative to the repository's top level. */
export const GIT_WORKTREE_DIR = ".mini/worktrees";

/** One file of a unified patch, split out of a multi-file `patch`. */
export interface PatchFile {
  path: string;
  oldPath: string | null;
  /** The file's own section of the patch, header included. */
  text: string;
  hunks: PatchHunk[];
  binary: boolean;
  added: boolean;
  deleted: boolean;
}

export interface PatchHunk {
  header: string;
  oldStart: number;
  newStart: number;
  lines: PatchLine[];
}

export interface PatchLine {
  kind: "add" | "del" | "ctx" | "meta";
  text: string;
  /** Line number in the old file (`del`, `ctx`). */
  old?: number;
  /** Line number in the new file (`add`, `ctx`). */
  new?: number;
}

const unquote = (p: string): string => {
  const t = p.trim();
  if (t.startsWith('"') && t.endsWith('"')) {
    try { return JSON.parse(t) as string; } catch { return t.slice(1, -1); }
  }
  return t;
};
const stripAB = (p: string): string => unquote(p).replace(/^[ab]\//, "");

/** Split a unified multi-file patch (as `host.git diff` returns it) into files and hunks with line numbers. */
export function parsePatch(patch: string): PatchFile[] {
  const out: PatchFile[] = [];
  if (!patch) return out;
  const lines = patch.replace(/\r\n/g, "\n").split("\n");
  let cur: PatchFile | null = null;
  let hunk: PatchHunk | null = null;
  let start = 0;
  let oldN = 0;
  let newN = 0;
  const close = (end: number) => {
    if (cur) { cur.text = lines.slice(start, end).join("\n"); out.push(cur); }
    cur = null;
    hunk = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (l.startsWith("diff --git ")) {
      close(i);
      start = i;
      const m = /^diff --git (\S+|"[^"]*") (\S+|"[^"]*")$/.exec(l);
      const a = m ? stripAB(m[1]!) : "";
      const b = m ? stripAB(m[2]!) : "";
      cur = { path: b || a, oldPath: null, text: "", hunks: [], binary: false, added: false, deleted: false };
      if (a && b && a !== b) cur.oldPath = a;
      continue;
    }
    if (!cur) continue;
    const c: PatchFile = cur;
    if (!hunk) {
      if (l.startsWith("new file mode")) c.added = true;
      else if (l.startsWith("deleted file mode")) c.deleted = true;
      else if (l.startsWith("rename from ")) c.oldPath = l.slice(12);
      else if (l.startsWith("rename to ")) c.path = l.slice(10);
      else if (l.startsWith("Binary files ") || l === "GIT binary patch") c.binary = true;
      else if (l.startsWith("+++ ") && l !== "+++ /dev/null") c.path = stripAB(l.slice(4));
    }
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) {
      oldN = Number(h[1]);
      newN = Number(h[2]);
      hunk = { header: l, oldStart: oldN, newStart: newN, lines: [] };
      c.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    const hk: PatchHunk = hunk;
    if (l.startsWith("+")) hk.lines.push({ kind: "add", text: l.slice(1), new: newN++ });
    else if (l.startsWith("-")) hk.lines.push({ kind: "del", text: l.slice(1), old: oldN++ });
    else if (l.startsWith(" ")) hk.lines.push({ kind: "ctx", text: l.slice(1), old: oldN++, new: newN++ });
    else if (l.startsWith("\\")) hk.lines.push({ kind: "meta", text: l });
    else if (l === "" && i === lines.length - 1) { /* trailing newline */ }
    else if (l === "") hk.lines.push({ kind: "ctx", text: "", old: oldN++, new: newN++ });
  }
  close(lines.length);
  return out;
}
