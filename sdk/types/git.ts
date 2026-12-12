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
  base: string | null;
}

export interface GitDiffOptions {
  repo?: string;
  staged?: boolean;
  base?: string;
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
