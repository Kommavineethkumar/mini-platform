// Changes since your last commit (Labs, `labsGitChanges`): what git says of the folder (host.git `status` and `diff`) as the
// list the panel shows, why there is none, which file comes next, and the hand-off to the Agent. Plain data in and out.
import type { GitDiff, GitStatus } from "@mini/types";
import { fenced, MAX_ASK_CHARS } from "../ask";
import { diffLines } from "../diff";
import { basename, dirname } from "../paths";
import { readPatch } from "./patch";
import { maySecret } from "./secrets";

export type ChangeWord = "changed" | "new" | "deleted" | "renamed" | "conflict" | "folder";
export interface ChangedFile {
  path: string;
  /** Its name in the last commit, when git sees that it was renamed. */
  from?: string;
  kind: ChangeWord;
  /** Lines added and removed; undefined until they are counted, and for a file whose lines can't be. */
  added?: number;
  removed?: number;
  /** Its lines can't be shown: a picture, or a new file too long for the host to read. */
  noLines?: boolean;
  /** It may hold passwords or keys, or did under its old name. */
  secret: boolean;
}

const byPath = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
/** The order of the list: by path, as a folder would show them. */
export const inOrder = (a: string, b: string): number => byPath.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

/** The files that differ from the last commit. Without `diff` there are no counts yet, and a change that was undone again may still be named. */
export function changedFiles(status: GitStatus, diff?: GitDiff): ChangedFile[] {
  const out = new Map<string, ChangedFile>(), counts = new Map((diff?.files ?? []).map((f) => [`${f.path}\0${f.untracked ? 1 : 0}`, f]));
  const add = (path: string, kind: ChangeWord, from?: string | null) => {
    const had = out.get(path);
    // Taken out of git but still on disk: there before and there now.
    const both = had && [had.kind, kind].sort().join() === "deleted,new";
    out.set(path, { path, kind: both ? "changed" : kind, ...(from ? { from } : {}), secret: maySecret(path) || (!!from && maySecret(from)) });
  };
  for (const f of status.files) {
    const x = f.index, y = f.worktree;
    if (f.conflicted) add(f.path, "conflict");
    else if (f.untracked) add(f.path, f.path.endsWith("/") ? "folder" : "new");
    else if (y === "D") { if (x === "R" && f.origPath) add(f.origPath, "deleted"); else if (x !== "A" && x !== "C") add(f.path, "deleted"); }
    else if (x === "D") add(f.path, "deleted");
    else if (x === "R" || y === "R") add(f.path, "renamed", f.origPath);
    else if (x === "A" || x === "C" || y === "A" || y === "C") add(f.path, "new");
    else add(f.path, "changed");
  }
  const files = [...out.values()].sort((a, b) => inOrder(a.path, b.path));
  if (!diff) return files;
  return files.flatMap((f) => {
    if (f.kind === "folder") return [f];
    const own = counts.get(`${f.path}\0${0}`), fresh = counts.get(`${f.path}\0${1}`);
    if (!own && !fresh) return f.kind === "changed" ? [] : [f]; // staged, then put back: the same as in the last commit
    if (own?.binary || fresh?.binary) return [{ ...f, noLines: true }];
    return [{ ...f, added: (own?.additions ?? 0) + (fresh?.additions ?? 0), removed: own?.deletions ?? 0 }];
  });
}

export const kindWords = (f: ChangedFile): string => {
  if (f.kind === "renamed") return f.from && dirname(f.from) === dirname(f.path) ? `Renamed from ${basename(f.from)}` : f.from ? `Moved from ${f.from}` : "Renamed";
  return { changed: "Changed", new: "New", deleted: "Deleted", conflict: "Two versions to settle", folder: "New folder" }[f.kind];
};
/** Whether the Editor can open it as a file. */
export const opens = (f: ChangedFile): boolean => f.kind !== "deleted" && f.kind !== "folder";
/** "3 files", and what they add up to once they are counted. */
export const filesLabel = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "file" : "files"}`;
export function totals(files: readonly ChangedFile[]): { added: number; removed: number } | null {
  let added = 0, removed = 0, any = false;
  for (const f of files) if (f.added !== undefined) { any = true; added += f.added; removed += f.removed ?? 0; }
  return any ? { added, removed } : null;
}

/** The next file to look at after `path` (which need not be in the list itself): none after the last one. */
export const nextFile = (files: readonly ChangedFile[], path: string): ChangedFile | undefined => files.find((f) => opens(f) && !f.noLines && inOrder(f.path, path) > 0);

/** Where line `line` of `before` is in `after`, for a file with edits that are not saved. */
export function lineNow(before: string, after: string, line: number): number {
  let last = 1;
  for (const r of diffLines(before, after)) {
    if (r.kind === "ctx" && r.b) last = r.b;
    if (r.kind !== "add" && r.a === line) return r.kind === "ctx" && r.b ? r.b : last;
  }
  return line;
}

/** `path` as host.git takes it: a name that begins like an option or a pattern gets its folder in front. */
export const specOf = (path: string): string => (/^[-:]/.test(path) ? `./${path}` : path);

// ------------------------------------------------------------------ why there is nothing to compare with

/** `access`: the person decides; `never`: this folder or computer has none, so nothing is offered; `failed`: worth another try. */
export interface Why { kind: "access" | "never" | "failed"; words: string }
export const NO_COMMIT: Why = { kind: "never", words: "Nothing has been committed in this folder yet, so there is no last commit to compare with." };
export function whyNot(e: unknown): Why {
  const x = e as { code?: string; message?: string; detail?: { reason?: string } } | null, said = x?.message ?? String(e);
  if (x?.code === "capability_not_granted" || x?.code === "capability_not_declared") return { kind: "access", words: "The Editor is not allowed to see what changed since your last commit. You can allow it on the Editor's page in the Library." };
  if (x?.code === "unsupported_role") return { kind: "never", words: "This works only where Mini runs on a computer with your files." };
  if (x?.detail?.reason === "not_a_repository" || /not (?:inside )?a git repository/i.test(said)) return { kind: "never", words: "This folder is not kept in git, so there is no last commit to compare with." };
  if (/reaches outside/i.test(said)) return { kind: "never", words: "This folder is part of a larger git repository that begins above it, so the Editor can't read its last commit." };
  if (/git is not installed/i.test(said)) return { kind: "never", words: "Git is not installed on this computer, so there is no last commit to compare with." };
  return { kind: "failed", words: "The changes since your last commit could not be read just now." };
}

// ------------------------------------------------------------------ Review with the Agent

/** The most of the patch handed over: what the Agent takes of one attachment, less the fence around it. */
export const MAX_REVIEW_CHARS = MAX_ASK_CHARS - 200;
/** Paths asked for at once; the host takes 1,000, and a renamed file is two. */
export const MAX_REVIEW_FILES = 400;

/** The files whose changes may be handed over, and what to ask git for. */
export function reviewable(files: readonly ChangedFile[]): ChangedFile[] { return files.filter((f) => !f.secret && f.kind !== "folder"); }
export const reviewPaths = (files: readonly ChangedFile[]): string[] => [...new Set(reviewable(files).slice(0, MAX_REVIEW_FILES).flatMap((f) => (f.from ? [f.path, f.from] : [f.path])))].map(specOf);

const bare = (name: string): string[] => (name[1] === "/" ? [name, name.slice(2)] : [name]);
/**
 * The `ask.agent` hand-off: the question filled in, not sent, and the patch attached as far as it fits. A part about a file
 * that may hold secrets is left out here too, whatever the host answered. Null when nothing is left to look at.
 */
export function reviewAsk(patch: string, files: readonly ChangedFile[], question = "Review these changes before I commit.") {
  const parts = readPatch(patch).filter((p) => ![p.old, p.now].some((n) => n !== undefined && bare(n).some(maySecret)));
  const taken: string[] = [], named = new Set<string>();
  let room = MAX_REVIEW_CHARS, clipped = "";
  for (const p of parts) {
    const names = () => { for (const n of [p.now, p.old]) if (n !== undefined) for (const b of bare(n)) named.add(b); };
    if (p.text.length + 1 <= room) { taken.push(p.text); room -= p.text.length + 1; names(); }
    else if (!taken.length && !clipped) {
      const cut = p.text.slice(0, room), end = cut.lastIndexOf("\n");
      clipped = (p.now ?? p.old ?? "").replace(/^[a-z]\//, "");
      taken.push(end > 0 ? cut.slice(0, end) : cut);
      room = 0;
      names();
    }
  }
  if (!taken.length) return null;
  const secret = files.filter((f) => f.secret).length, left = reviewable(files).filter((f) => !named.has(f.path)).length;
  const notes = [
    clipped && `Only the first part of ${clipped} is attached.`,
    left > 0 && `${left === 1 ? "1 more changed file is" : `${left} more changed files are`} not attached: too long, or not text.`,
    secret > 0 && `${secret === 1 ? "1 changed file is" : `${secret} changed files are`} not attached, because ${secret === 1 ? "it" : "they"} may hold passwords or keys.`,
  ].filter(Boolean);
  return {
    intent: "ask.agent" as const,
    data: {
      prompt: [question, ...notes].join(" "),
      attachments: [{ kind: "file", title: "Changes since the last commit", text: fenced(taken.join("\n"), "diff") }],
    },
  };
}
