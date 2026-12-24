// What changed since your last commit (Labs, `labsGitMarks`): what `host.git` says of the workspace folder, as the marks in the
// list and the rows of the Changed view, and why there are none. Plain data in and out.
import type { GitStatus } from "@mini/types";
import { TRASH_DIR, type FileEntry } from "../core";
import { isKeptDir } from "../keepfolder/keep";
import { parentPath, pathSafety } from "../policy";

const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export type Mark = "new" | "changed" | "renamed" | "deleted" | "conflict";
export interface Change {
  path: string;
  /** Its name in the last commit, when git sees that it was renamed or moved. */
  from?: string;
  mark: Mark;
  /** Another git repository inside this one: git names the folder, and nothing in it. */
  folder?: true;
}

/** Everything that differs from the last commit, by path. */
export function changesOf(status: Pick<GitStatus, "files">): Map<string, Change> {
  const out = new Map<string, Change>();
  const add = (name: string, mark: Mark, from?: string | null) => {
    const path = name.replace(/\/$/, "");
    // Files' own Trash is not the person's work.
    if (!path || path === TRASH_DIR || path.startsWith(`${TRASH_DIR}/`) || isKeptDir(path)) return;
    const had = out.get(path)?.mark;
    // Taken out of git but still on disk: there before and there now.
    const both = (had === "deleted" && mark === "new") || (had === "new" && mark === "deleted");
    out.set(path, { path, mark: both ? "changed" : mark, ...(from ? { from } : {}), ...(path === name ? {} : { folder: true as const }) });
  };
  for (const f of status.files) {
    const x = f.index, y = f.worktree;
    if (f.conflicted) add(f.path, "conflict");
    else if (f.untracked) add(f.path, "new");
    else if (y === "D") { if (x === "R" && f.origPath) add(f.origPath, "deleted"); else if (x !== "A" && x !== "C") add(f.path, "deleted"); }
    else if (x === "D") add(f.path, "deleted");
    else if (x === "R" || y === "R") add(f.path, "renamed", f.origPath);
    else if (x === "A" || x === "C" || y === "A" || y === "C") add(f.path, "new");
    else add(f.path, "changed");
  }
  return out;
}

/** How many changed files are in each folder, however deep. "" is the workspace folder. */
export function countsOf(changes: ReadonlyMap<string, Change>): Map<string, number> {
  const out = new Map<string, number>([["", changes.size]]);
  for (const { path } of changes.values()) for (let up = parentPath(path); up; up = parentPath(up)) out.set(up, (out.get(up) ?? 0) + 1);
  return out;
}

export const WORDS: Record<Mark, string> = { new: "New", changed: "Changed", renamed: "Renamed", deleted: "Deleted", conflict: "Two versions" };
const count = (n: number) => n.toLocaleString("en-US");
export const filesWord = (n: number): string => `${count(n)} ${n === 1 ? "file" : "files"}`;

/** What stands at the end of a row, or nothing: a file's own word, or how many changed files a folder holds. */
export function markOf(changes: ReadonlyMap<string, Change>, counts: ReadonlyMap<string, number>, path: string, kind: string): { mark: Mark | "inside"; words: string } | undefined {
  const own = changes.get(path);
  if (own) return { mark: own.mark, words: WORDS[own.mark] };
  const n = kind === "dir" ? counts.get(path) : undefined;
  return n ? { mark: "inside", words: `${count(n)} changed` } : undefined;
}

/** The changes in `folder` and the folders in it. */
export const changesIn = (changes: ReadonlyMap<string, Change>, folder: string): Change[] => [...changes.values()].filter((c) => !folder || c.path.startsWith(`${folder}/`));

const byPath = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
/** The last to change first. Without a time (deleted, or not asked) a file stands after the others, by path. */
export function newestFirst(changes: readonly Change[], times: ReadonlyMap<string, number>): Change[] {
  return [...changes].sort((a, b) => (times.get(b.path) ?? 0) - (times.get(a.path) ?? 0) || byPath.compare(a.path, b.path) || (a.path < b.path ? -1 : 1));
}

/** A row of the Changed view. `gone`: it is not on disk any more. */
export type ChangedRow = FileEntry & { gone?: true; from?: string };
export const rowOf = (c: Change, times: ReadonlyMap<string, number>): ChangedRow => {
  const { blocked, reason } = pathSafety(c.path);
  return {
    path: c.path, name: basename(c.path), kind: c.folder ? "dir" : "file", size: 0, mtime: times.get(c.path) ?? null, hidden: false, blocked,
    ...(reason ? { blockReason: reason } : {}), ...(c.mark === "deleted" ? { gone: true as const } : {}), ...(c.from ? { from: c.from } : {}),
  };
};
/** The row as picking several files (Labs) sees it: a deleted file can be read, not picked. */
export const asPick = <T extends { path: string; kind: string; size: number }>(row: T): T & { blocked?: boolean; blockReason?: string } => ("gone" in row ? { ...row, blocked: true, blockReason: "It was deleted." } : row);
/** The quiet second line of a row: where the file is, and what it was called. */
export function whereWords(row: Pick<ChangedRow, "path" | "from">): string {
  const here = parentPath(row.path);
  const was = !row.from ? "" : parentPath(row.from) === here ? `was ${basename(row.from)}` : `was ${row.from}`;
  return [here || "Workspace", was].filter(Boolean).join(" · ");
}

/** The list as text, one file to a line. */
export const listText = (changes: readonly Change[]): string => changes.map((c) => `${c.path} (${c.from ? `renamed from ${c.from}` : WORDS[c.mark].toLowerCase()})`).join("\n");

/** `path` as host.git takes it: a name that begins like an option or a pattern gets its folder in front. */
export const specOf = (path: string): string => (/^[-:]/.test(path) ? `./${path}` : path);

/** `access`: the person decides; `never`: this folder or computer has none; `failed`: worth another try. */
export interface Why { kind: "access" | "never" | "failed"; words: string }
export const NO_COMMIT: Why = { kind: "never", words: "Nothing has been committed in this folder yet, so there is no last commit to compare with." };
type Refusal = { code?: string; message?: string; detail?: { reason?: string } } | null;
export const noRepository = (e: unknown): boolean => { const x = e as Refusal; return x?.detail?.reason === "not_a_repository" || /not (?:inside )?a git repository/i.test(x?.message ?? String(e)); };
export const NOT_IN_GIT: Why = { kind: "never", words: "This folder is not kept in git, so there is no last commit to compare with." };
export function whyNot(e: unknown): Why {
  const x = e as Refusal, said = x?.message ?? String(e);
  if (x?.code === "capability_not_granted" || x?.code === "capability_not_declared") return { kind: "access", words: "Files is not allowed to see what changed since your last commit. You can allow it on the Files page in the Library." };
  if (x?.code === "unsupported_role") return { kind: "never", words: "This works only where Mini runs on a computer with your files." };
  if (noRepository(e)) return NOT_IN_GIT;
  if (/reaches outside/i.test(said)) return { kind: "never", words: "This folder is part of a larger git repository that begins above it, so Files can't read its last commit." };
  if (/git is not installed/i.test(said)) return { kind: "never", words: "Git is not installed on this computer, so there is no last commit to compare with." };
  return { kind: "failed", words: "What changed since your last commit could not be read just now." };
}
