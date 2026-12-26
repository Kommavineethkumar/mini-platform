// Say what is wrong in this file (Labs, `labsProblems`) and Code help (Labs, `labsCode`): what a problem is, and the few things the
// Editor itself needs of a list of them. Small, so it can sit in the entry while the rules (model.ts) load with the first file
// they are for.

export interface Change { from: number; to: number; insert: string }
/** A place that belongs to a problem ("value moved here"). `from`: where it is in this text; `path`: the other file it is in, null for one outside the folder. */
export interface Note { words: string; line: number; col: number; from?: number; path?: string | null; /** That file's name. */ file?: string }
/** An error stops the file from working, a warning is worth a look, a hint is only shown at its place: not counted, not stepped to. */
export type Grade = "error" | "warning" | "hint";
export interface Problem {
  from: number; to: number; words: string; fix?: { label: string; changes: Change[] };
  /** Left out: an error. */
  grade?: Grade;
  /** Code nothing uses: faded. Only when the project makes it an error does it also get a line, and is it counted. */
  unused?: boolean;
  /** Found by a language program (Code help): `words` may hold names in backticks, and there may be fixes to ask for. */
  program?: true;
  /** The program's own message, when `words` is our sentence for it, and what the program calls it. */
  exact?: string; name?: string;
  /** What else the same program says about the same place. */
  also?: { words: string; exact?: string }[];
  notes?: Note[];
}
/** A repair the language program offers for a problem. */
export interface Offer { label: string; changes: Change[]; preferred: boolean; /** It repairs every place of its kind, not only this one. */ all?: boolean }
/** Which repairs are in sight on a card: `first` is the one its key makes, one more beside it, and the rest wait. */
export function arrange(offers: readonly Offer[]): { first: Offer | null; second: Offer | null; rest: Offer[] } {
  const same = (o: Offer) => JSON.stringify([...o.changes].sort((a, b) => a.from - b.from || a.to - b.to));
  const one = offers.filter((o) => !o.all), alone = new Set(one.map(same)), all = offers.filter((o) => o.all && !alone.has(same(o))); // "all" of one is that one
  const main = one.length ? one : all, first = main.find((o) => o.preferred) ?? (main.length === 1 ? main[0] : undefined) ?? null;
  const [second = null, ...others] = main.filter((o) => o !== first);
  return { first, second, rest: one.length ? [...others, ...all] : others };
}

/** No more than this many problems are looked for by the Editor's own rules, and the count says "100+" past it: that file is another kind of file or needs another tool. */
export const PROBLEMS_MAX = 100;
/** No more than this many of a language program's are marked in one file. */
export const MARKS_MAX = 2000;

export const problemsLabel = (n: number): string => (n === 1 ? "1 problem" : `${n >= PROBLEMS_MAX ? `${PROBLEMS_MAX}+` : n} problems`);
/** The ones that are counted and stepped through. */
export const counted = (list: readonly Problem[]): Problem[] => list.filter((p) => p.grade !== "hint" && !(p.unused && p.grade === "warning"));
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
