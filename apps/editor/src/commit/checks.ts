// Review and commit (Labs, `labsCommit`) with "Run and fix" (`labsRun`): the one command a project is checked with before a commit.
// Which one to propose, and the choice kept for this workspace. Pure.
import type { Runnable } from "../run/model";
import { readRemembered, remember } from "../run/model";

/** What says whether the work still holds, the likeliest first. */
const NAMES = ["test", "tests", "check", "verify", "ci", "typecheck", "lint"];
/** What `npm init` writes when a project has no tests: it only ever fails. */
const PLACEHOLDER = /no test specified/;

/** The command to propose: one of the project's own by its name, from its top folder first. */
export function guessCheck(offered: readonly Runnable[]): Runnable | null {
  const fit = offered.filter((r) => r.kind !== "file" && !PLACEHOLDER.test(r.does ?? ""));
  for (const top of [true, false]) for (const name of NAMES) { const r = fit.find((x) => !x.folder === top && x.name.toLowerCase() === name); if (r) return r; }
  return null;
}

export const checkKey = (workspace: string): string => `editor.check.v1:${encodeURIComponent(workspace)}`;
export const readCheck = (raw: unknown): Runnable | null => readRemembered([raw])[0] ?? null;
/** What is kept of a choice; undefined for a typed line that looks like it holds a password or a key. */
export const keptCheck = (what: Runnable, now: number) => remember([], what, now)[0];

/** A name in a sentence, not a whole line of shell. */
export const checkName = (what: Runnable): string => `“${what.name.length > 32 ? `${what.name.slice(0, 31)}…` : what.name}”`;
/** Files looked at to tell whether a result is still about what is there. */
export const MOST_LOOKED = 80;
