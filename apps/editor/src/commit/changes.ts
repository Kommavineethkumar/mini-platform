// Review and commit (Labs, `labsCommit`): the part of ./model.ts that the status bar, the file list and the other features that read
// git need at once. The rest loads with the job (./host.ts) and the views. Pure.
import type { GitStatus, GitStatusFile } from "@mini/types";
import type { DiffRow } from "../diff";

export type Kind = "changed" | "new" | "deleted" | "renamed" | "conflict" | "repo";

/** One file that differs from the last commit. */
export interface Change {
  path: string;
  /** The name it had, for a renamed file. */
  from?: string;
  kind: Kind;
  /** What git is given for it: its path, and its old one when it had one. */
  paths: string[];
  /** git does not know the file yet, so it is added before the commit. */
  untracked: boolean;
  /** Somebody staged it (`git add`), all of it as it is on disk or only a part. */
  staged: "no" | "all" | "part";
  /** Staged as removed while a file is still there (`git rm --cached`). */
  untracks?: true;
  /** Lines added and removed since the last commit; absent until they are counted. */
  added?: number;
  removed?: number;
  binary?: boolean;
}

/** What git is in the middle of, read from the names in the `.git` folder. */
export type Doing = "merge" | "cherry-pick" | "revert" | "rebase" | null;

/** Files shown and committed at once. The host takes 1,000 paths a call, and a renamed file is two. */
export const MOST_FILES = 500;

const orderOf = (c: Change): number => (c.kind === "conflict" ? 0 : c.kind === "repo" ? 3 : c.untracked ? 2 : 1);
const byPath = (a: Change, b: Change): number => orderOf(a) - orderOf(b) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

function changeOf(f: GitStatusFile): Change | null {
  const { path, index: x, worktree: y } = f, one = { path, paths: [path], untracked: false };
  if (f.conflicted) return { ...one, kind: "conflict", staged: "no" };
  if (f.untracked) return path.endsWith("/") ? { ...one, kind: "repo", untracked: true, staged: "no" } : { ...one, kind: "new", untracked: true, staged: "no" };
  const staged = x === "." ? "no" : y === "." ? "all" : "part";
  if (x === "A") return y === "D" ? null : { ...one, kind: "new", staged }; // added and gone again: nothing since the last commit
  if ((x === "R" || y === "R") && f.origPath) {
    const from = f.origPath;
    return y === "D" ? { path: from, paths: [from, path], untracked: false, kind: "deleted", staged } : { path, from, paths: [from, path], untracked: false, kind: "renamed", staged };
  }
  if (x === "D" || y === "D") return { ...one, kind: "deleted", staged };
  if (y === "A" || x === "C") return { ...one, kind: "new", staged };
  return { ...one, kind: "changed", staged };
}

/** Every changed file, once each: the ones in conflict first, then the files git knows, then the new ones. */
export function changesOf(status: Pick<GitStatus, "files">): Change[] {
  const all = new Map<string, Change>();
  for (const f of status.files) {
    const c = changeOf(f);
    if (!c) continue;
    const was = all.get(c.path);
    // Staged as removed, and there all the same: git lists it twice. To the person it is one file, with a choice to make.
    all.set(c.path, was ? { ...c, kind: "changed", untracked: false, staged: "part", untracks: true } : c);
  }
  return [...all.values()].sort(byPath);
}

/** The person's own choices, kept by path so a refresh does not undo them. */
export interface Ticks { off: ReadonlySet<string>; on: ReadonlySet<string> }
export const NO_TICKS: Ticks = { off: new Set(), on: new Set() };

export const filesWord = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "file" : "files"}`;

/** The branch, or what stands in for it. */
export const branchWord = (s: { branch: string | null }): string => s.branch ?? "No branch";

/** The status bar's words after the branch: "3 changed", "2 files in conflict". Empty when the folder reads as it was committed. */
export function countWord(changes: readonly Change[], doing: Doing, total = changes.length): string {
  const clash = changes.filter((c) => c.kind === "conflict").length;
  if (clash) return `${filesWord(clash)} in conflict`;
  const n = total.toLocaleString("en-US");
  if (doing === "merge") return total ? `merging, ${n} changed` : "merging";
  return total ? `${n} changed` : "";
}

/** Marks for the file list: the file's word by path, and for each folder how many changed files are inside. */
export interface TreeMarks { files: ReadonlyMap<string, "new" | "changed" | "conflict">; folders: ReadonlyMap<string, number> }
export function marksOf(changes: readonly Change[]): TreeMarks {
  const files = new Map<string, "new" | "changed" | "conflict">(), folders = new Map<string, number>();
  for (const c of changes) {
    if (c.kind === "repo") continue;
    if (c.kind !== "deleted") files.set(c.path, c.kind === "conflict" ? "conflict" : c.kind === "new" ? "new" : "changed");
    for (let at = c.path.lastIndexOf("/"); at > 0; at = c.path.lastIndexOf("/", at - 1)) {
      const dir = c.path.slice(0, at);
      folders.set(dir, (folders.get(dir) ?? 0) + 1);
    }
  }
  return { files, folders };
}

/** The folders the changed files are in, the ones with most of them first: worth following, so an edit made elsewhere shows. */
export const MOST_FOLDERS = 6;
export function foldersOf(changes: readonly Change[], most = MOST_FOLDERS): string[] {
  const n = new Map<string, number>();
  for (const c of changes) { const at = c.path.lastIndexOf("/"), dir = at < 0 ? "" : c.path.slice(0, at); if (dir) n.set(dir, (n.get(dir) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, most).map(([dir]) => dir);
}

export interface FileDiff { rows: DiffRow[]; note?: string; /** Not text, so there are no lines to show. */ binary?: boolean }
