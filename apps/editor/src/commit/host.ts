// Review and commit (Labs, `labsCommit`): the job (./job.ts) for the Editor to hold from the start. What asks git and does the
// person's presses is a large part of the Editor's code that nobody needs before the switch is on, so it loads with the first
// question or press. Until then this answers what is known: nothing.
import type { CommitHost, CommitState, EditorSide } from "./job";

export const START: CommitState = { git: {}, seen: "unknown", shut: null, stale: null, repo: "", branch: null, head: null, upstream: null, ahead: 0, behind: 0, remote: "none", doing: null, total: 0, changes: [], all: [], stagedOnly: [], counted: false, busy: null, said: null, kept: [] };

type Job = typeof import("./job");
let job: Job | undefined;
const load = (): Promise<Job> => import("./job").then((m) => { job = m; return m; });
// The tests look right after a press, as with lazyModule (../lazy.tsx).
if ((import.meta as unknown as { env?: { MODE?: string } }).env?.MODE === "test") void load();

export function lateCommitHost(ed: () => EditorSide): CommitHost {
  let made: CommitHost | null = null, turn = 0, counting = false, wanted = false, early: string | null = null;
  const fns = new Set<() => void>();
  const make = (m: Job): CommitHost => {
    if (made) return made;
    const host = m.makeCommitHost(ed);
    made = host;
    host.subscribe(() => { for (const fn of fns) fn(); });
    if (counting) host.watchCounts(true);
    if (wanted) host.wantCounts(true);
    if (early !== null) host.setMessage(early);
    return host;
  };
  /** The job, at once when its code is here already. */
  const now = (): CommitHost | null => made ?? (job ? make(job) : null);
  const then = <T,>(run: (host: CommitHost) => T | Promise<T>): Promise<T> => { const host = now(); return host ? Promise.resolve(run(host)) : load().then((m) => run(make(m))); };
  return {
    state: () => made?.state() ?? START,
    subscribe: (fn) => { fns.add(fn); return () => { fns.delete(fn); }; },
    look(soon) {
      const at = turn;
      // Another workspace, or the switch off, before the code was here: whoever still wants to know asks again.
      return then((host) => (at === turn ? host.look(soon) : undefined)).catch((e) => console.warn("[editor] could not load what asks git", e));
    },
    watchCounts(on) { counting = on; if (on) { if (made) made.watchCounts(true); else void then(() => {}).catch(() => {}); } else made?.watchCounts(false); },
    wantCounts(on) { wanted = on; if (on) { if (made) made.wantCounts(true); else void then(() => {}).catch(() => {}); } else made?.wantCounts(false); },
    reset() { turn++; early = null; made?.reset(); },
    message: () => made?.message() ?? early ?? "",
    ready: () => then((host) => host.ready()),
    setMessage(text) { const host = now(); if (host) host.setMessage(text); else early = text; },
    diff: (c) => then((host) => host.diff(c)),
    commit: (paths, message, ask) => then((host) => host.commit(paths, message, ask)),
    send: () => then((host) => host.send()),
    markFixed: (c) => then((host) => host.markFixed(c)),
    canUndo: (c) => then((host) => host.canUndo(c)),
    putBack: (c, undoable) => then((host) => host.putBack(c, undoable)),
    undo: (id) => then((host) => host.undo(id)),
    hush: () => made?.hush(),
    during: (run) => then((host) => host.during(run)),
  };
}
