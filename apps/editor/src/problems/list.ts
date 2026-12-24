// Say what is wrong in this file (Labs, `labsProblems`): what a problem is, and the few things the Editor itself needs of a list
// of them. Small, so it can sit in the entry while the rules (model.ts) load with the first file they are for.

export interface Change { from: number; to: number; insert: string }
export interface Problem { from: number; to: number; words: string; fix?: { label: string; changes: Change[] } }

/** No more than this many problems are listed: past it, the file is another kind of file or needs another tool. */
export const PROBLEMS_MAX = 100;

export const problemsLabel = (n: number): string => (n === 1 ? "1 problem" : `${n >= PROBLEMS_MAX ? `${PROBLEMS_MAX}+` : n} problems`);
/** Every sure repair at once. */
export const allFixes = (list: readonly Problem[]): Change[] => list.flatMap((p) => p.fix?.changes ?? []).sort((a, b) => a.from - b.from || a.to - b.to);
