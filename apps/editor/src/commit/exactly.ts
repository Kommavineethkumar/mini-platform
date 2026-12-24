// Review and commit (Labs, `labsCommit`): the commit as one step of the host's (`host.git` `commitExactly`). Nothing is staged on the
// way, so if Mini stops half way the repository is as it was or has the whole commit. A Mini that does not have the step yet is
// told apart once, and the longer way (stageParts.ts, or naming the files) is taken from then on.
import type { Git } from "@mini/sdk";
import type { GitExactFile } from "@mini/types";
import type { Change } from "./model";
import { picked, type Picks, sameParts } from "./parts";
import { moved, outside, read } from "./stageParts";
import { reasonOf } from "./trouble";

export interface Exactly {
  repo: string;
  head: string | null;
  message: string;
  /** Into the last commit instead of a new one. */
  amend: boolean;
  chosen: readonly Change[];
  /** The files of which only parts go in. */
  picks: ReadonlyMap<string, Picks>;
  /** Files that git stops following, and that stay on disk. */
  untrack: ReadonlySet<string>;
}

const lacks = (e: unknown): boolean => { const x = e as { code?: unknown; message?: unknown } | null; return x?.code === "invalid_input" && /has no operation/i.test(String(x.message ?? "")); };

/** The step, or null where this Mini has none. */
export function makeExactly(git: () => Pick<Git, "diff" | "unstage"> & Partial<Pick<Git, "commitExactly">>) {
  let none = false;
  return async (w: Exactly): Promise<{ short: string } | null> => {
    const g = git();
    if (none || !g.commitExactly) return null;
    const files: GitExactFile[] = [];
    for (const c of w.chosen) {
      const picks = w.picks.get(c.path);
      if (!picks) { files.push(...c.paths.map((path) => (w.untrack.has(c.path) ? { path, untrack: true } : { path }))); continue; }
      const { parts, hash } = await read(g, w.repo, c.path, { base: "HEAD" }), ids = new Set(picked(picks));
      if (!parts || !sameParts(picks.parts, parts)) throw moved(c.path);
      files.push({ path: c.path, patchHash: hash, hunks: parts.filter((p) => ids.has(p.id)).map((p) => p.head) });
    }
    try {
      const made = await g.commitExactly({ repo: w.repo, message: w.message, ...(w.head ? { head: w.head } : {}), files, ...(w.amend ? { amend: true } : {}) });
      // Another git command kept the index: there these files are still as they were, which reads as if they were staged back.
      if (!made.settled) await g.unstage({ repo: w.repo, paths: files.map((f) => f.path) }).catch(() => {});
      return { short: made.commit.short };
    } catch (e) {
      if (lacks(e)) { none = true; return null; }
      const path = String((e as { detail?: { path?: unknown } } | null)?.detail?.path ?? "");
      if (path && reasonOf(e) === "patch_stale") throw moved(path);
      if (path && reasonOf(e) === "staged_apart") throw outside(path);
      throw e;
    }
  };
}
