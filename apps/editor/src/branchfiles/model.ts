// Files for each branch (Labs, `labsBranchWork`): the words, the order of the list of branches, and the one command it hands to
// Terminal. Pure; useBranchFiles.ts finds things out, BranchLine.tsx and BranchMenu.tsx draw them.
import type { GitBranch } from "@mini/types";
import { whenWords } from "../leftoff/model";
import type { BranchFile, BranchSet } from "./sets";

/** What is said after the branch changed. */
export interface Offer {
  /** The project it is about, where the folder holds several, and its folder. */
  project?: string;
  dir: string;
  branch: string;
  /** The branch it was before. */
  from: string;
  /** Files that were open on this branch, are there and are not open now. None: there is only something to say. */
  reopen: BranchFile[];
  /** All that were open and are there: what stays open after Reopen. */
  keep: string[];
  front?: string;
  /** Files that were open on this branch and are not there any more. */
  missing: number;
  /** Open files that this branch does not have; they were closed. */
  closed: number;
}
/** What is open as it is now, beside the offer. */
export interface OpenNow { unsaved: number; /** Files without unsaved changes that Reopen closes. */ others: number }

export const filesWord = (n: number): string => (n === 1 ? "1 file" : `${n.toLocaleString("en-US")} files`);

/** "You're on main now." In a folder with several projects it says whose branch that is. */
export const onWords = (branch: string, project?: string): string => (project ? `${project} is on ${branch} now.` : `You're on ${branch} now.`);

/** The question, and what else is true, each a sentence. */
export function offerWords(o: Offer, now: OpenNow): { ask: string; more: string[] } {
  const n = o.reopen.length, more: string[] = [];
  if (n && o.missing) more.push(o.missing === 1 ? "1 more is not on this branch now." : `${o.missing} more are not on this branch now.`);
  if (o.closed) more.push(`${o.closed === 1 ? "1 open file is" : `${o.closed} open files are`} not on this branch, so ${o.closed === 1 ? "it was" : "they were"} closed.`);
  if (n && now.others) more.push(`${now.others === 1 ? "The other open file" : `The ${now.others} other open files`}${o.project ? ` of ${o.project}` : ""} ${now.others === 1 ? "closes" : "close"} until ${o.project ? `it is` : "you are"} back on ${o.from}.`);
  if (now.unsaved) more.push(`${filesWord(now.unsaved)} with unsaved changes ${now.unsaved === 1 ? "stays" : "stay"} open.`);
  return { ask: `${onWords(o.branch, o.project)}${n ? ` Reopen the ${n === 1 ? "file" : filesWord(n)} you had here?` : ""}`, more };
}

// ------------------------------------------------------------------ the list of branches

export interface BranchRow { name: string; sub: string; /** Undefined: the name can't be put at a prompt. */ command?: string }

/** Letters, digits and signs that mean nothing to any shell. */
const PLAIN = /^[A-Za-z0-9_][A-Za-z0-9_./@+=-]*$/;

/** `git switch` for this branch, to be put at a prompt. Undefined when no quoting makes the name safe to put there. */
export function switchCommand(name: string, windows: boolean): string | undefined {
  if (PLAIN.test(name)) return `git switch ${name}`;
  // A leading dash reads as an option, a quote ends the quoting, and a sign that can't be seen hides what is run. cmd.exe has no single quotes.
  if (windows || !name || name.length > 255 || name.startsWith("-") || /['\p{C}\p{Z}]/u.test(name)) return undefined;
  return `git switch '${name}'`;
}

const NO_WAY = "Its name has signs that are not safe to put at a prompt. Switch to it yourself in Terminal.";

/** Every branch but the current one: first those worked on in the Editor, the last one first, then the rest by their last commit. */
export function branchRows(branches: readonly GitBranch[], current: string, sets: readonly BranchSet[], now: number, windows: boolean): BranchRow[] {
  const mine = new Map(sets.map((s) => [s.name, s]));
  return branches.filter((b) => !b.remote && b.name !== current)
    .sort((a, b) => (mine.get(b.name)?.at ?? 0) - (mine.get(a.name)?.at ?? 0) || b.at - a.at)
    .map((b) => {
      const command = switchCommand(b.name, windows), had = mine.get(b.name)?.files.length ?? 0;
      return { name: b.name, sub: command ? `${b.at > 0 ? `Last commit ${whenWords(b.at, now)}` : "No commits known"}${had ? `. You had ${filesWord(had)} open` : ""}` : NO_WAY, ...(command ? { command } : {}) };
    });
}
