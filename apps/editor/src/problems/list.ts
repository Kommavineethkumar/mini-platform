// Say what is wrong in this file (Labs, `labsProblems`): what a problem is, and the few things the Editor itself needs of a list
// of them. Small, so it can sit in the entry while the rules (model.ts) load with the first file they are for.

export interface Change { from: number; to: number; insert: string }
/**
 * `source`: who found it, when that was not this Editor ("ESLint: no-unused-vars"); `kind`: the same for problems that are of one
 * sort. `live`: its checker looks again as the person types, so it stays where it is meanwhile; the others go when their own line
 * is edited, because nobody looked at the new line yet. `syntax`: the text can't be read from there.
 */
export interface Problem { from: number; to: number; words: string; fix?: { label: string; changes: Change[]; says?: string }; source?: string; kind?: string; warning?: boolean; live?: boolean; syntax?: boolean }

/** No more than this many problems are listed: past it, the file is another kind of file or needs another tool. */
export const PROBLEMS_MAX = 100;

export const problemsLabel = (n: number): string => (n === 1 ? "1 problem" : `${n >= PROBLEMS_MAX ? `${PROBLEMS_MAX}+` : n} problems`);
/** Every sure repair at once; one that would touch what another already repairs is left for the next look. */
export function allFixes(list: readonly Problem[]): Change[] {
  const out: Change[] = [];
  for (const p of [...list].sort((a, b) => (a.fix?.changes[0]?.from ?? 0) - (b.fix?.changes[0]?.from ?? 0))) {
    const mine = p.fix?.changes ?? [], end = out.reduce((n, c) => Math.max(n, c.to), -1);
    if (out.length && mine.some((c) => c.from < end || (c.from === end && c.from === c.to && out.some((o) => o.from === c.from && o.to === c.to)))) continue;
    out.push(...mine);
  }
  return out.sort((a, b) => a.from - b.from || a.to - b.to);
}
