// Say what is wrong in this file (Labs, `labsProblems`) and Code help (Labs, `labsCode`): what a problem is, and the few things the
// Editor itself needs of a list of them. Small, so it can sit in the entry while the rules (model.ts) load with the first file
// they are for.

export interface Change { from: number; to: number; insert: string }
/** An error stops the file from working, a warning is worth a look, a hint is only shown at its place: not counted, not stepped to. */
export type Grade = "error" | "warning" | "hint";
export interface Problem {
  from: number; to: number; words: string; fix?: { label: string; changes: Change[] };
  /** Left out: an error. */
  grade?: Grade;
  /** Code nothing uses: faded, with no line under it. */
  unused?: boolean;
  /** Found by a language program (Code help): `words` may hold names in backticks, and there may be fixes to ask for. */
  program?: true;
  /** The program's own message, when `words` is our sentence for it, and what the program calls it. */
  exact?: string; name?: string;
}
/** A repair the language program offers for a problem. */
export interface Offer { label: string; changes: Change[]; preferred: boolean }

/** No more than this many problems are looked for by the Editor's own rules, and the count says "100+" past it: that file is another kind of file or needs another tool. */
export const PROBLEMS_MAX = 100;
/** No more than this many of a language program's are marked in one file. */
export const MARKS_MAX = 2000;

export const problemsLabel = (n: number): string => (n === 1 ? "1 problem" : `${n >= PROBLEMS_MAX ? `${PROBLEMS_MAX}+` : n} problems`);
/** The ones that are counted and stepped through. */
export const counted = (list: readonly Problem[]): Problem[] => list.filter((p) => p.grade !== "hint");
/** Every sure repair at once. */
export const allFixes = (list: readonly Problem[]): Change[] => list.flatMap((p) => p.fix?.changes ?? []).sort((a, b) => a.from - b.from || a.to - b.to);

/** After this long without a key, a new error on the line being written is shown too. */
export const LINE_QUIET_MS = 1800;
/** The same problem before and after an edit: its words, not its place. */
const keyOf = (p: Problem): string => `${p.grade ?? "error"} ${p.exact ?? p.words}`;
/**
 * What to show now: a problem of a language program that was not there before and is on the caret's line waits until the line has
 * been left alone a while, because half a line is always wrong. `held` says that something is waiting.
 */
export function settledOnly(list: readonly Problem[], before: readonly Problem[], line: { from: number; to: number }, sinceEdit: number): { list: Problem[]; held: boolean } {
  if (sinceEdit >= LINE_QUIET_MS) return { list: [...list], held: false };
  const known = new Set(before.map(keyOf));
  const shown = list.filter((p) => !p.program || p.to < line.from || p.from > line.to || known.has(keyOf(p)));
  return { list: shown, held: shown.length < list.length };
}
