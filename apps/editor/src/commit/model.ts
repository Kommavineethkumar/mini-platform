// Review and commit (Labs, `labsCommit`): what git says about the folder, in the words and choices the Editor shows. Pure.
import { type GitDiffFile, type GitStatus, type GitStatusFile, parsePatch } from "@mini/types";
import type { DiffRow } from "../diff";
import type { ChangedFile } from "../gitchanges/model";
import { maySecret } from "../gitchanges/secrets";
import { type Part, partsOf, type Picks } from "./parts";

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
  /** Partly staged, and what is staged is made of whole parts: those, as the choice it starts with. */
  picked?: Picks;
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

/**
 * The changes with their line counts. `stat`: how the files on disk differ from the last commit. A file git knows that is not
 * in it reads on disk as it did at the last commit, and only a staged version differs: it has nothing to commit from here.
 */
export function withCounts(changes: readonly Change[], stat: readonly GitDiffFile[]): { changes: Change[]; stagedOnly: string[] } {
  const by = new Map(stat.map((f) => [f.path, f])), stagedOnly: string[] = [], out: Change[] = [];
  for (const c of changes) {
    const f = by.get(c.path);
    if (f) out.push({ ...c, added: f.additions, removed: f.deletions, ...(f.binary ? { binary: true } : {}) });
    else if (c.kind === "changed" && c.staged === "part" && !c.untracks) stagedOnly.push(c.path);
    else out.push(c);
  }
  return { changes: out, stagedOnly };
}

// ------------------------------------------------------------------ what goes into the commit

/** The person's own choices, kept by path so a refresh does not undo them. */
export interface Ticks { off: ReadonlySet<string>; on: ReadonlySet<string>; /** Files of which only parts go in. */ parts: ReadonlyMap<string, Picks> }
export const NO_TICKS: Ticks = { off: new Set(), on: new Set(), parts: new Map() };

/** Whether the choice is the person's: not for a conflict, and not for what a merge already brought in. */
export const tickable = (c: Change, doing: Doing): boolean => c.kind !== "conflict" && c.kind !== "repo" && !locked(c, doing);
/** Part of the merge (or the picked commit) being finished: git takes all of it or none. */
export const locked = (c: Change, doing: Doing): boolean => (doing === "merge" || doing === "cherry-pick" || doing === "revert") && c.staged !== "no" && c.kind !== "conflict";

/**
 * What of a file goes in. All of it unless the person said otherwise. A partly staged file starts with the parts that are staged,
 * or with nothing when those can't be told apart: ticking it would commit more than was staged.
 */
export function choiceOf(c: Change, t: Ticks, doing: Doing = null): "all" | "none" | Picks {
  if (locked(c, doing)) return "all";
  if (!tickable(c, doing) || t.off.has(c.path)) return "none";
  const own = doing ? undefined : t.parts.get(c.path);
  if (own) return own;
  if (t.on.has(c.path) || c.staged !== "part") return "all";
  return (!doing && c.picked) || "none";
}
/** Some of it goes in. */
export const ticked = (c: Change, t: Ticks, doing: Doing = null): boolean => choiceOf(c, t, doing) !== "none";
/** The parts of it that go in, when it is not all of them. */
export const halfOf = (c: Change, t: Ticks, doing: Doing = null): Picks | undefined => { const x = choiceOf(c, t, doing); return typeof x === "string" ? undefined : x; };

export function setTicks(t: Ticks, changes: readonly Change[], yes: boolean): Ticks {
  const off = new Set(t.off), on = new Set(t.on), parts = new Map(t.parts);
  for (const { path } of changes) { parts.delete(path); if (yes) { off.delete(path); on.add(path); } else { off.add(path); on.delete(path); } }
  return { off, on, parts };
}
/** The person's choice inside a file: with every part in or out it is the file's own tick again. */
export function setParts(t: Ticks, c: Change, picks: Picks): Ticks {
  if (!picks.off.length || picks.off.length >= picks.parts.length) return setTicks(t, [c], !picks.off.length);
  const next = setTicks(t, [c], true);
  return { ...next, parts: new Map(next.parts).set(c.path, picks) };
}

/** Committed: a later change of the same file is a new choice. */
export function forgetTicks(t: Ticks, changes: readonly Change[]): Ticks {
  const gone = new Set(changes.map((c) => c.path)), keep = (set: ReadonlySet<string>) => new Set([...set].filter((p) => !gone.has(p)));
  return { off: keep(t.off), on: keep(t.on), parts: new Map([...t.parts].filter(([p]) => !gone.has(p))) };
}

export interface Plan {
  /** Files git has to be told about first. They are taken out again if the commit does not happen. */
  add: string[];
  /** The files the commit takes as they are on disk; empty: everything that is staged. */
  paths: string[];
}
/**
 * How to commit exactly `chosen`. Naming the files makes git take each as it is on disk and leaves whatever else is staged
 * staged. While a merge is being finished git takes no names, so there the chosen files are staged and all of it goes in.
 */
export function planOf(chosen: readonly Change[], doing: Doing): Plan {
  // The last of its paths: a renamed file's old one is out of the index already, and git refuses to add what it can't find.
  if (doing) return { add: chosen.filter((c) => c.staged !== "all").flatMap((c) => c.paths.slice(-1)), paths: [] };
  return { add: chosen.filter((c) => c.untracked).flatMap((c) => c.paths), paths: chosen.flatMap((c) => c.paths) };
}

/** What git is in the middle of, from the names in its folder. */
export function doingOf(names: Iterable<string>): Doing {
  const has = new Set(names);
  if (has.has("rebase-merge") || has.has("rebase-apply")) return "rebase";
  return has.has("MERGE_HEAD") ? "merge" : has.has("CHERRY_PICK_HEAD") ? "cherry-pick" : has.has("REVERT_HEAD") ? "revert" : null;
}

/** git's own suggestion for the message of a merge, without its comment lines. */
export const suggested = (text: string): string => text.split(/\r\n?|\n/).filter((l) => !l.startsWith("#")).join("\n").trim();

export type Remote = "none" | "github" | "other";
/** Every place in the text of `.git/config` that commits can go to, with the address they are sent to. */
function remotesOf(config: string): Map<string, string> {
  let here: string | null = null;
  const to = new Map<string, { url?: string; pushurl?: string }>();
  for (const line of config.split(/\r\n?|\n/)) {
    const section = /^\s*\[(.*?)\]/.exec(line)?.[1];
    if (section !== undefined) { here = /^remote\s+"(.*)"$/.exec(section.trim())?.[1] ?? null; continue; }
    const m = here === null ? null : /^\s*(url|pushurl)\s*=\s*(.*?)\s*$/i.exec(line);
    if (here !== null && m?.[1] && m[2]) { const at = to.get(here) ?? {}, k = m[1].toLowerCase() === "url" ? "url" : "pushurl"; at[k] ??= m[2].replace(/^"|"$/g, ""); to.set(here, at); }
  }
  return new Map([...to].flatMap(([name, one]) => { const url = one.pushurl ?? one.url; return url ? [[name, url]] : []; }));
}
export const urlOf = (config: string, remote: string): string | undefined => remotesOf(config).get(remote);
/** Whether there is a place to send commits to, and whether it is GitHub. `origin` counts first, as for git. */
export function remoteOf(config: string): Remote {
  const to = remotesOf(config), url = to.get("origin") ?? [...to.values()][0];
  return !url ? "none" : /^(https:\/\/github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])[^/]+\/[^/]+$/.test(url) ? "github" : "other";
}

// ------------------------------------------------------------------ words

export const filesWord = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "file" : "files"}`;
export const commitsWord = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "commit" : "commits"}`;

export const KIND_WORD: Record<Kind, string> = { changed: "changed", new: "new", deleted: "deleted", renamed: "renamed", conflict: "conflict", repo: "own repository" };

/** Why a file cannot be ticked, or what its tick means when that is not plain; empty when there is nothing to say. */
export function noteOf(c: Change, doing: Doing, on: boolean): string {
  if (c.kind === "conflict") return "Two versions of the same lines. Choose what to keep in the file, then mark it as fixed.";
  if (c.kind === "repo") return "A repository of its own, so it stays out of this one.";
  if (locked(c, doing)) return doing === "merge" ? "Part of the merge, so it goes in." : "Part of the commit being applied, so it goes in.";
  if (c.untracks) return on ? "Staged as removed. Ticked, it stays, as it is on disk." : "Staged as removed, but still in the folder. Tick it to keep it.";
  if (c.staged === "part" && c.picked) return on ? "" : "Partly staged, and stays so.";
  if (c.staged === "part") return on ? "Partly staged. Ticked, the whole file goes in, as it is on disk." : "Partly staged, and stays so. Tick it to commit the whole file.";
  return c.staged === "all" && !on ? "Stays staged." : "";
}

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

/** "3 files", "3 files, 1 in part", "part of 1 file". */
export const goingWord = (n: number, half: number): string => (!half ? filesWord(n) : half === n ? `part of ${filesWord(n)}` : `${filesWord(n)}, ${half.toLocaleString("en-US")} in part`);
/** What the one button says: never less than what it does. `half`: files that go in in part. `fixing`: into the commit that is there already. */
export function buttonWord(n: number, unsaved: number, doing: Doing, half = 0, fixing = false): string {
  if (fixing && !n) return "Change its message";
  const end = doing === "merge" ? "finish the merge" : `${fixing ? "add" : "commit"} ${goingWord(n, half)}`;
  if (unsaved) return `Save and ${end}`;
  if (doing === "merge") return "Finish the merge";
  return n ? `${end.charAt(0).toUpperCase()}${end.slice(1)}` : "Commit";
}

/** Why there can be no commit now, or empty when there can. */
export function heldBy(changes: readonly Change[], n: number, doing: Doing): string {
  const clash = changes.filter((c) => c.kind === "conflict").length;
  if (clash) return `${clash === 1 ? "One file is" : `${clash} files are`} in conflict. git takes no commit until ${clash === 1 ? "it is" : "they are"} settled: open the file, choose what to keep at each conflict, save it, then mark it as fixed.`;
  if (doing === "rebase") return "A rebase is in progress. Finish it in Terminal with git rebase --continue.";
  if (!n && doing !== "merge") return changes.length ? "Tick the files that go into this commit." : "";
  return "";
}

/** Longer first lines are cut in most lists of commits. */
export const FIRST_LINE = 72;
/** How long the first line is, when that is longer than most lists show; 0 otherwise. */
export function longFirstLine(text: string): number { const n = Array.from(tidyMessage(text).split("\n", 1)[0] ?? "").length; return n > FIRST_LINE ? n : 0; }

/** What stands between this branch and the one it follows, or null when they are the same or it follows none. */
export type Apart = { kind: "send" | "get"; n: number } | { kind: "split"; ahead: number; behind: number };
export function apartOf(s: { upstream: string | null; ahead: number; behind: number }): Apart | null {
  if (!s.upstream || (!s.ahead && !s.behind)) return null;
  return s.ahead && s.behind ? { kind: "split", ahead: s.ahead, behind: s.behind } : s.ahead ? { kind: "send", n: s.ahead } : { kind: "get", n: s.behind };
}

/** The message as git keeps it: no empty lines around it, no spaces at line ends. */
export const tidyMessage = (text: string): string => text.split(/\r\n?|\n/).map((l) => l.trimEnd()).join("\n").trim();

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

// ------------------------------------------------------------------ one file's change, as the Editor's diff draws it

export interface FileDiff {
  rows: DiffRow[]; note?: string; /** Not text, so there are no lines to show. */ binary?: boolean;
  /** The parts of the change, when it has more than one and they can be taken one by one. Then a gap row, perhaps of 0 lines, stands before each. */
  parts?: Part[];
}

/** A patch of one file (as `host.git` answers it) as rows, with the unchanged lines between its parts folded. `path`: when its parts may be picked. */
export function rowsOf(patch: string, truncated = false, path?: string): FileDiff {
  const files = parsePatch(patch), f = files[0], found = path === undefined ? null : partsOf(patch, path, truncated), parts = found && found.length > 1 ? found : undefined;
  // A file replaced by one of another kind comes as two patches, a removal and an addition.
  const rows: DiffRow[] = [];
  let last = 0;
  for (const h of files.flatMap((x) => x.hunks)) {
    const skipped = h.oldStart - last - 1;
    if (last > 0 ? skipped > 0 : h.oldStart > 1) rows.push({ kind: "gap", count: last > 0 ? skipped : h.oldStart - 1 });
    else if (parts) rows.push({ kind: "gap", count: 0 });
    for (const l of h.lines) {
      if (l.kind === "add") rows.push({ kind: "add", b: l.new, text: l.text });
      else if (l.kind === "del") { rows.push({ kind: "del", a: l.old, text: l.text }); last = l.old ?? last; }
      else if (l.kind === "ctx") { rows.push({ kind: "ctx", a: l.old, b: l.new, text: l.text }); last = l.old ?? last; }
    }
  }
  if (!rows.length) {
    if (files.some((x) => x.binary)) return { rows, binary: true };
    return { rows, note: f?.oldPath && f.oldPath !== f.path ? "Only its name changed." : /^old mode /m.test(patch) ? "Only its permissions changed." : f ? "The file is empty." : "It reads as it did at the last commit." };
  }
  const side = (kind: "add" | "del") => rows.flatMap((r) => (r.kind === kind ? [r.text] : [])).join("\n");
  const note = truncated ? "Only the start of this change is shown: it is very long." : side("add") === side("del") ? "Only the line endings, or the end of the file, changed." : undefined;
  return { rows, ...(note ? { note } : {}), ...(parts ? { parts } : {}) };
}

/** A new file: every line added. */
export function newRows(text: string): FileDiff {
  if (!text) return { rows: [], note: "The file is empty." };
  const lines = text.split(/\r\n?|\n/);
  if (lines.at(-1) === "") lines.pop();
  return { rows: lines.map((line, i) => ({ kind: "add", b: i + 1, text: line })) };
}

/** The line of the file on disk to go to, for the row at `at`: its own, or the nearest after it, or before. */
export function lineAt(rows: readonly DiffRow[], at: number): number {
  const line = (r: DiffRow | undefined) => (r && r.kind !== "gap" ? r.b : undefined);
  for (let i = Math.max(0, at); i < rows.length; i++) { const n = line(rows[i]); if (n) return n; }
  for (let i = Math.min(at, rows.length - 1); i >= 0; i--) { const n = line(rows[i]); if (n) return n; }
  return 1;
}

/** The first row that differs. */
export const firstChange = (rows: readonly DiffRow[]): number => Math.max(0, rows.findIndex((r) => r.kind === "add" || r.kind === "del"));

/** The changes in the words of the list the Agent is handed files from (../gitchanges/model.ts), with which of them may hold secrets. */
export const asChanged = (changes: readonly Change[]): ChangedFile[] => changes.map((c) => ({
  path: c.path, kind: c.kind === "repo" ? "folder" : c.kind, ...(c.from ? { from: c.from } : {}), secret: maySecret(c.path) || (!!c.from && maySecret(c.from)),
}));
