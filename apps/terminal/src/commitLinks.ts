// Open a commit git printed (Labs, `labsCommitLinks`): which words of a line may be a commit's id, whether one really is a commit of
// the repository the session is in, and handing it to the Editor (`show.changes {commit, folder}`). Git is asked only about the line
// under the pointer, and only read. No imports but types: live.ts hooks it into xterm's link provider.
import type { GitFileCommit, GitLogOptions } from "@mini/types";

export interface CommitLink { start: number; end: number; id: string }

/** Ids git was asked about on one line at most: a line of a log has one, a merge's two or three. */
export const MOST_ON_A_LINE = 4;
// Not part of a path, an address, a longer name or a UUID; the two ends of "1a2b3c4..5d6e7f8" are each one.
const ID = /(?<![\w/@:#~+=-])(?<!(?:^|[^.])\.)([0-9a-f]{7,40})(?![\w@/-]|\.\w|:\d)/g;
/** Where git begins a line with an id: a log's graph, "commit", a blame's "^", a commit's "[main 1a2b3c4]". */
const GITS_PLACE = /^[\s*|\\/_^]*(?:commit |Merge: |\[[^\]]* )?$/;

/** The words of a line of output that may be commits. Which of them are is git's to say. */
export function maybeCommits(text: string): CommitLink[] {
  const out: CommitLink[] = [];
  for (const m of text.matchAll(ID)) {
    const id = m[1] ?? "", start = m.index;
    // Seven digits, or seven letters, are most often a number or a word: only where git puts an id.
    if (!(/\d/.test(id) && /[a-f]/.test(id)) && id.length < 40 && !GITS_PLACE.test(text.slice(0, start))) continue;
    out.push({ start, end: start + id.length, id });
    if (out.length === MOST_ON_A_LINE) break;
  }
  return out;
}

const KEEP = 300, AGAIN_MS = 30_000;
export interface CommitLinks {
  /** The whole id of the commit of the repository `cwd` is in that `id` begins, or null when there is none, or git can't be asked there. */
  whole(id: string, cwd: string): Promise<string | null>;
}

/** Answers are kept: a commit stays one, and what was none is asked about again after a while. */
export function commitLinks(log: (o: GitLogOptions) => Promise<GitFileCommit[]>, now: () => number = Date.now): CommitLinks {
  const known = new Map<string, { at: number; sha: Promise<string | null> }>();
  /** Folders git was refused in, or that are in no repository here. */
  const shut = new Map<string, number>();
  return {
    whole(id, cwd) {
      if (!cwd || now() - (shut.get(cwd) ?? -Infinity) < AGAIN_MS) return Promise.resolve(null);
      const key = `${cwd}\0${id}`, had = known.get(key);
      if (had) return had.sha.then((sha) => (sha === null && now() - had.at >= AGAIN_MS ? (known.delete(key), this.whole(id, cwd)) : sha));
      const sha = log({ repo: cwd, ref: id, limit: 1 }).then(
        // A branch can be called like an id: what it is at does not begin with that.
        (list) => (list[0]?.sha.startsWith(id) ? list[0].sha : null),
        (e: unknown) => {
          const x = e as { code?: string; detail?: { reason?: string } } | null;
          if (x?.detail?.reason === "not_a_repository" || (x?.code !== "conflict" && x?.detail?.reason !== "no_such_revision")) shut.set(cwd, now());
          return null;
        });
      known.set(key, { at: now(), sha });
      while (known.size > KEEP) known.delete(known.keys().next().value ?? "");
      return sha;
    },
  };
}
