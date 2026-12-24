// What git says of the folder, for the branch menu and for settling conflicts (Labs, `labsBranches` and `labsConflicts`): the
// branch, what is to send and to get, how many files changed and which clash. While Review and commit is on it asks git the
// same question for itself, so its answer is taken and git is asked once.
import { mini } from "@mini/sdk";
import type { CommitHost, CommitState } from "../commit/job";
import { doingOf } from "../commit/model";
import { shutOut, type Trouble } from "../commit/trouble";
import { fsx } from "../files";
import { hasRemote } from "./model";

export interface RepoState {
  /** "unknown" until git has answered once. */
  seen: "unknown" | "repo" | "shut";
  shut: Trouble | null;
  repo: string;
  branch: string | null;
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** Changed files, new ones included. */
  changed: number;
  /** Files with a clash that is not settled. */
  conflicts: readonly string[];
  /** Something is under way (a merge, a rebase): `null` when it can't be told from the folder, as in a linked worktree. */
  busy: boolean | null;
  /** The repository names a server; `null` when that could not be read. */
  server: boolean | null;
  /** Counts the answers. */
  looks: number;
}
const START: RepoState = { seen: "unknown", shut: null, repo: "", branch: null, head: null, upstream: null, ahead: 0, behind: 0, changed: 0, conflicts: [], busy: false, server: null, looks: 0 };

export interface RepoLook {
  state(): RepoState;
  subscribe(fn: () => void): () => void;
  /** Ask again soon: something moved on disk. */
  look(): void;
  /** Ask now, and be done when an answer that began after this call is in. */
  now(): Promise<void>;
  /** Take the answers of Review and commit from here on, or none. */
  follow(from: CommitHost | null): () => void;
  /** Another workspace, or the switch went off. */
  reset(): void;
}

/** After a look, the next one that only a change on disk asks for waits this many times as long as it took. */
const REST = 2;
const MOST_REST_MS = 10_000;

const ofCommit = (s: CommitState): Omit<RepoState, "looks" | "server"> => ({
  seen: s.seen, shut: s.shut, repo: s.repo, branch: s.branch, head: s.head, upstream: s.upstream, ahead: s.ahead, behind: s.behind,
  changed: s.total, conflicts: s.all.filter((c) => c.kind === "conflict").map((c) => c.path), busy: s.doing !== null,
});

export function makeRepoLook(folderTaken: () => boolean): RepoLook {
  let state = START, turn = 0, other: CommitHost | null = null;
  let running: Promise<void> | null = null, again = false, waiting: ReturnType<typeof setTimeout> | undefined, restUntil = 0;
  let config: { mtime: number; server: boolean } | null = null;
  const fns = new Set<() => void>();
  const tell = (next: Partial<RepoState>) => { state = { ...state, ...next, looks: state.looks + 1 }; for (const fn of fns) fn(); };

  const once = async () => {
    const at = turn;
    if (folderTaken()) return;
    try {
      const st = await mini.git.status(), dot = await fsx.list(".git").catch(() => null);
      const file = dot?.find((e) => e.name === "config");
      if (file && config?.mtime !== file.mtime) { const text = await fsx.read(".git/config").catch(() => ""); config = { mtime: file.mtime, server: hasRemote(text) }; }
      if (at !== turn || folderTaken()) return;
      tell({
        seen: "repo", shut: null, repo: st.repo, branch: st.branch, head: st.head, upstream: st.upstream, ahead: st.ahead, behind: st.behind, changed: st.files.length,
        conflicts: st.files.filter((f) => f.conflicted).map((f) => f.path), busy: dot ? doingOf(dot.map((e) => e.name)) !== null : null, server: file ? config?.server ?? null : null,
      });
    } catch (e) {
      const shut = shutOut(e);
      if (at === turn && !folderTaken() && shut) tell({ ...START, seen: "shut", shut }); // one look that failed otherwise takes nothing away
    }
  };
  const run = (): Promise<void> => {
    if (running) { again = true; return running; }
    clearTimeout(waiting);
    const began = Date.now();
    running = (async () => { do { again = false; await once(); } while (again); })().finally(() => { running = null; restUntil = Date.now() + Math.min(MOST_REST_MS, (Date.now() - began) * REST); });
    return running;
  };

  return {
    state: () => state,
    subscribe: (fn) => { fns.add(fn); return () => { fns.delete(fn); }; },
    look() {
      if (other) return;
      const rest = restUntil - Date.now();
      clearTimeout(waiting);
      if (!running && rest > 0) waiting = setTimeout(() => void run(), rest); else void run();
    },
    now: () => (other ? other.look(true) : run()),
    follow(from) {
      other = from;
      if (!from) return () => {};
      let was: CommitState | null = null;
      const take = () => {
        const s = from.state();
        // Its state also moves with line counts and what it says; only an answer of git is one here.
        if (was && was.all === s.all && was.head === s.head && was.branch === s.branch && was.seen === s.seen && was.ahead === s.ahead && was.behind === s.behind && was.doing === s.doing && was.upstream === s.upstream) return;
        was = s;
        tell({ ...ofCommit(s), server: s.remote === "none" ? (s.upstream ? true : null) : true });
      };
      take();
      const off = from.subscribe(take);
      return () => { off(); other = null; };
    },
    reset() { turn++; clearTimeout(waiting); again = false; restUntil = 0; config = null; state = START; for (const fn of fns) fn(); },
  };
}
