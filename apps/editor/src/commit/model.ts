// Review and commit (Labs, `labsCommit`): what git says about the folder, in the words and choices the Editor shows. Pure.
import { type GitDiffFile, parsePatch } from "@mini/types";
import type { DiffRow } from "../diff";
import { type Change, type Doing, type FileDiff, filesWord, type Kind, type Ticks } from "./changes";

export * from "./changes";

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

/** Whether the choice is the person's: not for a conflict, and not for what a merge already brought in. */
export const tickable = (c: Change, doing: Doing): boolean => c.kind !== "conflict" && c.kind !== "repo" && !locked(c, doing);
/** Part of the merge (or the picked commit) being finished: git takes all of it or none. */
export const locked = (c: Change, doing: Doing): boolean => (doing === "merge" || doing === "cherry-pick" || doing === "revert") && c.staged !== "no" && c.kind !== "conflict";

/** Ticked unless the person said no. A partly staged file starts unticked: ticking it would commit more than was staged. */
export function ticked(c: Change, t: Ticks, doing: Doing = null): boolean {
  if (locked(c, doing)) return true;
  if (!tickable(c, doing) || t.off.has(c.path)) return false;
  return c.staged !== "part" || t.on.has(c.path);
}

export function setTicks(t: Ticks, changes: readonly Change[], yes: boolean): Ticks {
  const off = new Set(t.off), on = new Set(t.on);
  for (const { path } of changes) { if (yes) { off.delete(path); on.add(path); } else { off.add(path); on.delete(path); } }
  return { off, on };
}

/** Committed: a later change of the same file is a new choice. */
export function forgetTicks(t: Ticks, changes: readonly Change[]): Ticks {
  const gone = new Set(changes.map((c) => c.path)), keep = (set: ReadonlySet<string>) => new Set([...set].filter((p) => !gone.has(p)));
  return { off: keep(t.off), on: keep(t.on) };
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
/** Where the branch would be sent, from the text of `.git/config`: Mini's host sends only to a GitHub `origin`. */
export function remoteOf(config: string): Remote {
  let here = false, url = "", push = "";
  for (const line of config.split(/\r\n?|\n/)) {
    const section = /^\s*\[(.*?)\]/.exec(line)?.[1];
    if (section !== undefined) { here = /^remote\s+"origin"$/.test(section.trim()); continue; }
    const m = here ? /^\s*(url|pushurl)\s*=\s*(.*?)\s*$/i.exec(line) : null;
    if (m?.[1] && m[2]) { if (m[1].toLowerCase() === "url") url ||= m[2]; else push ||= m[2]; }
  }
  const to = (push || url).replace(/^"|"$/g, "");
  return !to ? "none" : /^(https:\/\/github\.com\/|git@github\.com:)[^/]+\/[^/]+$/.test(to) ? "github" : "other";
}

// ------------------------------------------------------------------ words

export const commitsWord = (n: number): string => `${n.toLocaleString("en-US")} ${n === 1 ? "commit" : "commits"}`;

export const KIND_WORD: Record<Kind, string> = { changed: "changed", new: "new", deleted: "deleted", renamed: "renamed", conflict: "conflict", repo: "own repository" };

/** Why a file cannot be ticked, or what its tick means when that is not plain; empty when there is nothing to say. */
export function noteOf(c: Change, doing: Doing, on: boolean): string {
  if (c.kind === "conflict") return "Two versions of the same lines. Choose what to keep in the file, then mark it as fixed.";
  if (c.kind === "repo") return "A repository of its own, so it stays out of this one.";
  if (locked(c, doing)) return doing === "merge" ? "Part of the merge, so it goes in." : "Part of the commit being applied, so it goes in.";
  if (c.untracks) return on ? "Staged as removed. Ticked, it stays, as it is on disk." : "Staged as removed, but still in the folder. Tick it to keep it.";
  if (c.staged === "part") return on ? "Partly staged. Ticked, the whole file goes in, as it is on disk." : "Partly staged, and stays so. Tick it to commit the whole file.";
  return c.staged === "all" && !on ? "Stays staged." : "";
}

/** What the one button says: never less than what it does. */
export function buttonWord(n: number, unsaved: number, doing: Doing): string {
  const end = doing === "merge" ? "finish the merge" : `commit ${filesWord(n)}`;
  if (unsaved) return `Save and ${end}`;
  if (doing === "merge") return "Finish the merge";
  return n ? `Commit ${filesWord(n)}` : "Commit";
}

/** Why there can be no commit now, or empty when there can. */
export function heldBy(changes: readonly Change[], n: number, doing: Doing): string {
  const clash = changes.filter((c) => c.kind === "conflict").length;
  if (clash) return `${clash === 1 ? "One file is" : `${clash} files are`} in conflict. git takes no commit until ${clash === 1 ? "it is" : "they are"} settled: open the file, choose what to keep at each conflict, save it, then mark it as fixed.`;
  if (doing === "rebase") return "A rebase is in progress. Finish it in Terminal with git rebase --continue.";
  if (!n && doing !== "merge") return changes.length ? "Tick the files that go into this commit." : "";
  return "";
}

/** The message as git keeps it: no empty lines around it, no spaces at line ends. */
export const tidyMessage = (text: string): string => text.split(/\r\n?|\n/).map((l) => l.trimEnd()).join("\n").trim();

// ------------------------------------------------------------------ one file's change, as the Editor's diff draws it

/** A patch of one file (as `host.git` answers it) as rows, with the unchanged lines between its parts folded. */
export function rowsOf(patch: string, truncated = false): FileDiff {
  const files = parsePatch(patch), f = files[0];
  // A file replaced by one of another kind comes as two patches, a removal and an addition.
  const rows: DiffRow[] = [];
  let last = 0;
  for (const h of files.flatMap((x) => x.hunks)) {
    const skipped = h.oldStart - last - 1;
    if (last > 0 ? skipped > 0 : h.oldStart > 1) rows.push({ kind: "gap", count: last > 0 ? skipped : h.oldStart - 1 });
    for (const l of h.lines) {
      if (l.kind === "add") rows.push({ kind: "add", b: l.new, text: l.text });
      else if (l.kind === "del") { rows.push({ kind: "del", a: l.old, text: l.text }); last = l.old ?? last; }
      else if (l.kind === "ctx") { rows.push({ kind: "ctx", a: l.old, b: l.new, text: l.text }); last = l.old ?? last; }
    }
  }
  if (!rows.length) {
    if (files.some((x) => x.binary)) return { rows, binary: true };
    return { rows, note: f?.oldPath && f.oldPath !== f.path ? "Only its name changed." : /^old mode /m.test(patch) ? "Only its permissions changed." : f ? "The file is empty." : "It reads as it did at your last commit." };
  }
  const note = truncated ? "Only the start of this change is shown: it is very long." : onlyEnds(rows) ? "Only the line endings, or the end of the file, changed." : undefined;
  return note ? { rows, note } : { rows };
}

/** The same lines went and came in every place that changed. All of them together would not do: a line that moved goes in one place and comes in another. */
function onlyEnds(rows: readonly DiffRow[]): boolean {
  let gone: string[] = [], come: string[] = [];
  const same = () => { const is = gone.length === come.length && gone.every((t, i) => t === come[i]); gone = []; come = []; return is; };
  for (const r of rows) { if (r.kind === "del") gone.push(r.text); else if (r.kind === "add") come.push(r.text); else if (!same()) return false; }
  return same();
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
