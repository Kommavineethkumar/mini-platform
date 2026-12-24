// The Changes pane as data: git status and diff (host.git) merged into one list of changed files, each with its state,
// line counts and its own part of the patch. Pure, so it is tested without a host.
import { parsePatch, type GitDiff, type GitStatus } from "@mini/types";
import type { Run } from "../core/types";

/** What the pane compares: the work tree with the index, the index with HEAD, or the branch with where it started. */
export type ChangeScope = "unstaged" | "staged" | "base";

export type ChangeState = "modified" | "added" | "deleted" | "renamed" | "copied" | "typechange" | "untracked" | "conflicted";

export interface ChangeFile {
  path: string;
  oldPath?: string;
  state: ChangeState;
  /** The one-letter mark shown beside the name (M, A, D, R, C, T, U, ?). */
  letter: string;
  /** Has staged / unstaged changes (from status; both can be true). */
  staged: boolean;
  unstaged: boolean;
  additions: number;
  deletions: number;
  binary: boolean;
  /** The file's part of the patch (header included), when the diff has it. */
  patch?: string;
}

const LETTER_STATE: Record<string, ChangeState> = { M: "modified", A: "added", D: "deleted", R: "renamed", C: "copied", T: "typechange", U: "conflicted", "?": "untracked" };
const STATE_LETTER: Record<ChangeState, string> = { modified: "M", added: "A", deleted: "D", renamed: "R", copied: "C", typechange: "T", untracked: "?", conflicted: "U" };

/** Merge `status` and a `diff` for one scope into the pane's file list, sorted by path. */
export function changeFiles(scope: ChangeScope, status: GitStatus | undefined, diff: GitDiff | undefined): ChangeFile[] {
  const patches = new Map(parsePatch(diff?.patch ?? "").map((p) => [p.path, p]));
  const stats = new Map((diff?.files ?? []).map((f) => [f.path, f]));
  const byPath = new Map<string, ChangeFile>();
  if (scope !== "base") {
    for (const f of status?.files ?? []) {
      const inScope = f.conflicted || (scope === "staged" ? f.staged : f.unstaged || f.untracked);
      if (!inScope) continue;
      const letter = f.conflicted ? "U" : f.untracked ? "?" : (scope === "staged" ? f.index : f.worktree);
      const st = stats.get(f.path);
      byPath.set(f.path, {
        path: f.path,
        ...(f.origPath ? { oldPath: f.origPath } : {}),
        state: LETTER_STATE[letter] ?? "modified",
        letter: letter === "." ? "M" : letter,
        staged: f.staged, unstaged: f.unstaged || f.untracked,
        additions: st?.additions ?? 0, deletions: st?.deletions ?? 0, binary: !!st?.binary,
        ...(patches.get(f.path) ? { patch: patches.get(f.path)!.text } : {}),
      });
    }
  }
  // Files the diff knows that status did not list (a base diff, or a race between the two calls).
  for (const f of diff?.files ?? []) {
    if (byPath.has(f.path)) continue;
    const p = patches.get(f.path);
    const state: ChangeState = f.untracked ? "untracked" : p?.added ? "added" : p?.deleted ? "deleted" : f.oldPath || p?.oldPath ? "renamed" : "modified";
    byPath.set(f.path, {
      path: f.path,
      ...(f.oldPath || p?.oldPath ? { oldPath: (f.oldPath ?? p?.oldPath)! } : {}),
      state, letter: STATE_LETTER[state],
      staged: scope === "staged", unstaged: scope === "unstaged",
      additions: f.additions, deletions: f.deletions, binary: f.binary,
      ...(p ? { patch: p.text } : {}),
    });
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path));
}

export function changeTotals(files: readonly ChangeFile[]) {
  return { files: files.length, additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0) };
}

/** Counts per scope for the scope switcher ("Unstaged 3 · Staged 1"). */
export function scopeCounts(status: GitStatus | undefined): { unstaged: number; staged: number; conflicted: number } {
  const files = status?.files ?? [];
  return { unstaged: files.filter((f) => f.unstaged || f.untracked).length, staged: files.filter((f) => f.staged).length, conflicted: files.filter((f) => f.conflicted).length };
}

/** A first line for a commit of these files, offered in the commit box (the person edits it). */
export function suggestCommitMessage(files: readonly ChangeFile[], title?: string): string {
  if (title?.trim()) return title.trim().replace(/\s+/g, " ").slice(0, 72);
  if (!files.length) return "";
  if (files.length === 1) {
    const f = files[0]!;
    const verb = f.state === "added" || f.state === "untracked" ? "Add" : f.state === "deleted" ? "Remove" : f.state === "renamed" ? "Rename" : "Update";
    return `${verb} ${f.path}`.slice(0, 72);
  }
  const dirs = [...new Set(files.map((f) => (f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ".")))];
  return (dirs.length === 1 && dirs[0] !== "." ? `Update ${dirs[0]} (${files.length} files)` : `Update ${files.length} files`).slice(0, 72);
}

/** Why a git call failed, in the person's words. */
/** The folder has no repository: the host's own words and git's. There is then nothing to stage or compare. */
export function isNotRepo(e: unknown): boolean {
  return /not (?:inside )?a git repository/i.test(e instanceof Error ? e.message : String((e as { message?: string } | null)?.message ?? e));
}

export function gitError(e: unknown): string {
  const code = (e as { code?: string })?.code;
  const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
  if (code === "capability_not_granted" || code === "capability_not_declared") return "The Agent is not allowed to use git here. Allow “git repositories” for Agent in Library › Installed.";
  if (code === "unsupported_role") return "Git is only available where Mini runs on a computer.";
  if (isNotRepo(e)) return "This folder is not a git repository.";
  if (code === "not_found" && /git is not installed/i.test(msg)) return "Git is not installed on this computer.";
  return msg;
}

export interface LineComment {
  repo: string; path: string; side: "old" | "new"; line: number;
  excerpt: string; patchHash: string; text: string; stale?: boolean;
}

const COMMENTS_GUIDE = 'Each note quotes the line it was left on in "excerpt". Line numbers may have moved since; find the line by its excerpt. "stale": true means the file changed after the note was written.';

/** Line notes as one pinned text: only what the model can use, fenced as JSON so a quoted line cannot break out. */
export function commentsContext(comments: readonly LineComment[]): string {
  const notes = comments.map(({ path, side, line, excerpt, text, stale }) => ({ path, side, line, excerpt, text, ...(stale ? { stale: true } : {}) }));
  return "Diff review comments\n" + COMMENTS_GUIDE + "\n```json\n" + JSON.stringify(notes, null, 2).replace(/`/g, "\\u0060") + "\n```";
}

export function prPrefill(title: string, summary: string, evidence: readonly string[] = []) {
  return { title: (summary.trim().split("\n")[0] || title).slice(0, 120), body: [summary, ...evidence].filter(Boolean).join("\n\n") };
}

/** How long after a tool result the open Changes pane waits before it reads git again: one burst of edits is one read. */
export const LIVE_RELOAD_MS = 300;

/**
 * How many tool calls (and local-agent reports of its own tool calls) of the run going have finished. A finished call
 * is the moment its files are on disk, so a change of this number is when the pane is stale. Zero when no run is going.
 */
export function settledToolCalls(running: boolean, run: Run | undefined): number {
  if (!running || !run) return 0;
  return run.steps.filter((s) => (s.kind === "tool" || s.kind === "agent") && s.status !== "running" && s.status !== "waiting").length;
}
