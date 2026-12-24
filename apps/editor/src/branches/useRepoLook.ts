// When git is asked for the branch menu and for conflicts (./repo.ts): when the Editor opens or comes back, when git's own
// folder or a file moved, after a save, and after a press. Never on a clock, and not at all while both switches are off.
import { useCallback, useEffect, useMemo, useReducer, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { CommitView } from "../commit/useCommit";
import { toHostPath } from "../paths";
import { makeRepoLook, type RepoLook, type RepoState } from "./repo";

const GIT_CAP = "host.git", SETTLE_MS = 300;

/** The state, followed. */
export function useRepoState(look: RepoLook): RepoState {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { again(undefined); return look.subscribe(() => again(undefined)); }, [look]);
  return look.state();
}

export interface Looking { look: RepoLook; /** Something changed on disk. */ moved(): void }

export function useRepoLook({ on, commits, taken, folderTaken, rev }: { on: boolean; commits: CommitView; taken: boolean; folderTaken: () => boolean; rev: number }): Looking {
  const now = useRef(folderTaken); now.current = folderTaken;
  const look = useMemo(() => makeRepoLook(() => now.current()), []);
  const running = on && !taken, shared = commits.on, hidden = useRef(false);

  useEffect(() => { if (running && shared) return look.follow(commits.host); }, [running, shared, commits.host, look]);
  useEffect(() => {
    if (!running) return;
    // Another workspace: the Editor's own part follows in the same turn, so the first look waits for it.
    const offCtx = mini.on("context", () => { look.reset(); if (!shared) queueMicrotask(() => { void look.now(); }); });
    return () => { offCtx(); look.reset(); };
  }, [running, shared, look]);
  useEffect(() => {
    if (!running || shared) return;
    void look.now();
    let ended = false, unwatch: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => { if (!hidden.current) look.look(); }, SETTLE_MS); };
    // Every commit, switch and merge moves git's own folder, whoever runs it.
    const watch = () => { unwatch?.(); unwatch = undefined; void (async () => mini.fs.watch(toHostPath(".git"), soon))().then((stop) => { if (ended) stop(); else unwatch = stop; }, () => { /* coming back looks again */ }); };
    watch();
    const back = () => { if (!hidden.current) look.look(); };
    const offs = [
      mini.on("visibility", (v) => { hidden.current = !v; if (v) void look.now(); }),
      mini.on("context", watch),
      mini.on("access", (c: { lost: readonly string[]; back: readonly string[] }) => { if ([...c.lost, ...c.back].includes(GIT_CAP)) queueMicrotask(() => { void look.now(); }); }),
    ];
    window.addEventListener("focus", back);
    return () => { ended = true; clearTimeout(timer); unwatch?.(); for (const off of offs) off(); window.removeEventListener("focus", back); };
  }, [running, shared, look]);

  const own = running && !shared, ownRef = useRef(own); ownRef.current = own;
  const moved = useCallback(() => { if (ownRef.current && !hidden.current) look.look(); }, [look]);
  useEffect(() => { if (rev) moved(); }, [rev, moved]);
  return { look, moved };
}
