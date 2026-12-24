// Set changes aside (in the labs `labsCommit` and `labsBranchWork`): the words, and the one command that sets only some files aside,
// which is put at Terminal's prompt and never run. Pure; useSetAside.ts asks git, SetAsideList.tsx and SetAsideDialogs.tsx draw it.
import type { GitCommitFile, GitStash } from "@mini/types";
import { quoteWord } from "@mini/kit/src/projectScripts";
import type { Change } from "../commit/model";
import { whenWords } from "../leftoff/model";
import { basename } from "../paths";

/** What was set aside once. `files`: undefined until they are read, null when they could not be. */
export interface Aside extends Pick<GitStash, "sha" | "branch" | "message" | "at"> { files?: AsideFile[] | null }
export interface AsideFile {
  path: string; from?: string; kind: "changed" | "new" | "deleted" | "renamed"; added: number; removed: number; binary: boolean;
  /** The commit git keeps this file's change in: the new files are in one of their own. */
  rev: string;
}

export const filesWord = (n: number): string => (n === 1 ? "1 file" : `${n.toLocaleString("en-US")} files`);
const KIND: Record<GitCommitFile["status"], AsideFile["kind"]> = { added: "new", copied: "new", deleted: "deleted", renamed: "renamed", modified: "changed", type: "changed" };
export const asideFiles = (files: readonly GitCommitFile[], rev: string): AsideFile[] => files.map((f) => ({
  path: f.path, ...(f.status === "renamed" && f.oldPath ? { from: f.oldPath } : {}), kind: KIND[f.status] ?? "changed", added: f.additions, removed: f.deletions, binary: f.binary, rev,
}));

/** "fix rounding, 3 files, today 3:14 PM". The branch is said where it is another one than the person is on. */
export function asideWords(a: Aside, branch: string | null, now: number): string {
  return [a.message ?? "", a.files ? filesWord(a.files.length) : "", a.branch && a.branch !== branch ? `on ${a.branch}` : "", whenWords(a.at, now)].filter(Boolean).join(", ");
}
/** The question after coming back to a branch. */
export const hereWords = (a: Aside): string => `You set ${a.files ? `${filesWord(a.files.length)}` : "changes"} aside here. Bring ${a.files?.length === 1 ? "it" : "them"} back?`;

const named = (paths: readonly string[]): string => {
  const names = paths.slice(0, 2).map(basename);
  return paths.length > 2 ? `${names.join(", ")} and ${paths.length - 2} more` : names.join(" and ");
};
/** Edits that are only in the Editor: git can't see them, so they are saved first. */
export const saveFirst = (paths: readonly string[], then: string): string => `${named(paths)} ${paths.length === 1 ? "has" : "have"} edits that are not saved. Save ${paths.length === 1 ? "it" : "them"} first, ${then}`;
export const broughtBack = (n: number): string => `Brought ${filesWord(n)} back.`;
export const clashWords = (paths: readonly string[]): string => `Your changes are back, and ${named(paths)} changed here meanwhile too, so ${paths.length === 1 ? "it is" : "they are"} in conflict. Open ${paths.length === 1 ? "it" : "them"} to choose what stays. The set-aside copy is kept until you delete it.`;
export const inTheWay = (paths: readonly string[]): string => `Nothing was brought back: ${paths.length ? named(paths) : "a file"} here ${paths.length > 1 ? "have" : "has"} changes that are not committed, and they would be lost. Commit them or set them aside first. What you set aside is still kept.`;

// ------------------------------------------------------------------ only some of the files

/** git takes a few words of one line. */
export const MOST_WORDS = 200;
export const tidyWords = (text: string): string => text.replace(/[\p{C}\p{Z}]+/gu, " ").trim().slice(0, MOST_WORDS).trim();

/** What Terminal takes of a command (CONTRACT § 3.8). */
const LONGEST_COMMAND = 2000;
/** For cmd.exe and PowerShell alike: nothing in double quotes that either of them reads. */
const WINDOWS_SAFE = /^[\p{L}\p{N} _./@+=,()#~-]+$/u;
const quoted = (word: string, windows: boolean): string | null => {
  const q = windows ? null : quoteWord(word);
  if (!windows) return q;
  return /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(word) ? word : WINDOWS_SAFE.test(word) ? `"${word}"` : null;
};
/** git reads signs like * in a path as a pattern, and a colon in front as a word of its own. */
const pathWord = (path: string): string => (/^:|[*?[\\]/.test(path) ? `:(literal)${path}` : path);

/**
 * `git stash push` for these files alone. A string that says why not when there is no safe one: git leaves the job half done when
 * something is staged, and takes the staged parts of other files along.
 */
export function someCommand(chosen: readonly Change[], all: readonly Change[], words: string, windows: boolean): { command: string } | { why: string } {
  if (all.some((c) => c.staged !== "no")) return { why: "Some changes are staged, and then git can't set aside only a part. Set all of them aside instead." };
  const message = windows ? tidyWords(words.replace(/[^\p{L}\p{N} _./@+=,()#~-]/gu, " ")) : tidyWords(words);
  const parts = [...(message ? ["-m", quoted(message, windows)] : []), "--", ...chosen.flatMap((c) => c.paths).map((p) => quoted(pathWord(p), windows))];
  if (parts.includes(null)) return { why: "The name of a file has signs that are not safe to put at a prompt. Set all of them aside instead." };
  const command = `git stash push --include-untracked ${parts.join(" ")}`;
  return command.length > LONGEST_COMMAND ? { why: "These are too many files for one command. Tick fewer, or set all of them aside." } : { command };
}
