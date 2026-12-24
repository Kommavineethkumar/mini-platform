// Files for each branch (Labs, `labsBranchWork`): what was open on a branch, as it is kept with the place of the last work
// (../lastWork.ts), one set for each branch of the workspace's repository. Paths, lines and times, never a file's text. Pure.
import { MAX_SESSION_TABS } from "../session";

// In a folder with several projects each has branches of its own, and two of them may well have the same name: there a set is kept
// under the project's folder and the branch, with a colon between, which no branch name can hold.

/** `line`, `column`, `hash`: where the cursor was (../sameLine.ts), for a file whose text was there. */
export interface BranchFile { path: string; line?: number; column?: number; hash?: string }
export interface BranchSet { /** Of a project further down: `keyOf`. */ name: string; /** When it was last worked on in the Editor. */ at: number; front?: string; files: BranchFile[] }

/** `dir`: the project's folder in the workspace folder, "" when that folder is the repository. */
export const keyOf = (dir: string, name: string): string => (dir ? `${dir}:${name}` : name);
/** The sets of one project, by their branch alone. */
export const setsOf = (sets: readonly BranchSet[], dir: string): BranchSet[] =>
  sets.flatMap((s) => { const i = s.name.lastIndexOf(":"); return (i < 0 ? "" : s.name.slice(0, i)) === dir ? [i < 0 ? s : { ...s, name: s.name.slice(i + 1) }] : []; });

const MOST_NAME = 1024;
/** Branches remembered; the one not worked on for longest goes first. */
export const MAX_BRANCHES = 20;

const isPath = (p: unknown): p is string => typeof p === "string" && p.length > 0 && p.length <= 4096 && !p.startsWith("draft:");
const whole = (n: unknown): number | undefined => (typeof n === "number" && Number.isInteger(n) && n >= 1 ? n : undefined);
const newest = (sets: readonly BranchSet[]): BranchSet[] => [...sets].sort((a, b) => b.at - a.at).slice(0, MAX_BRANCHES);

/** What was kept, read back defensively: what is not sound is left out. Newest first. */
export function readSets(raw: unknown): BranchSet[] {
  if (!Array.isArray(raw)) return [];
  const sets = new Map<string, BranchSet>();
  for (const x of raw) {
    const v = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
    if (typeof v.name !== "string" || !v.name || v.name.length > MOST_NAME || typeof v.at !== "number" || !Number.isFinite(v.at) || !Array.isArray(v.files) || sets.has(v.name)) continue;
    const files = v.files.flatMap((y): BranchFile[] => {
      const f = (y && typeof y === "object" ? y : {}) as Record<string, unknown>, line = whole(f.line);
      return isPath(f.path) ? [{ path: f.path, ...(line ? { line, column: whole(f.column) ?? 1, ...(typeof f.hash === "string" && f.hash.length <= 8 ? { hash: f.hash } : {}) } : {}) }] : [];
    }).slice(-MAX_SESSION_TABS);
    sets.set(v.name, { name: v.name, at: v.at, ...(files.some((f) => f.path === v.front) ? { front: v.front as string } : {}), files });
  }
  return newest([...sets.values()]);
}

/** Both together: of each branch the set that is newer. */
export function setsTogether(a: readonly BranchSet[], b: readonly BranchSet[]): BranchSet[] {
  const all = new Map(a.map((s) => [s.name, s]));
  for (const s of b) { const old = all.get(s.name); if (!old || s.at >= old.at) all.set(s.name, s); }
  return newest([...all.values()]);
}
