// Switch branches from the Editor (Labs, `labsBranches`), the Editor's half: the menu behind the branch in the status bar, and
// what follows a switch, whoever made it: open files that are not on the branch say so, and changes put aside here are offered.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import type { GitStash } from "@mini/types";
import type { CommitView } from "../commit/useCommit";
import { fsx } from "../files";
import { useLabSwitch } from "../labSwitch";
import { type BranchHost, type BranchState, type EditorSide, makeBranchHost } from "./job";
import { waitingFor } from "./model";
import type { Looking } from "./useRepoLook";

/** An open file that is not on the branch that is open now. */
export interface GoneFile { /** Where it was last. */ from: string | null; on: string }
export interface Branches {
  on: boolean;
  host: BranchHost;
  commits: CommitView;
  look: Looking["look"];
  open: boolean;
  /** A page of the menu to begin with. */
  page: "list" | "new";
  show(page?: "list" | "new"): void;
  close(): void;
  gone: ReadonlyMap<string, GoneFile>;
  /** Changes put aside on this branch on the way to somewhere else. */
  waiting: GitStash | undefined;
  /** Leave them aside, for now. */
  later(s: GitStash): void;
}

export const BRANCH_KEY = "Shift+Alt+B";
export const isBranchKey = (e: KeyboardEvent): boolean => e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyB" || (!e.code && e.key.toLowerCase() === "b"));

export function useBranchState(host: BranchHost): BranchState {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { again(undefined); return host.subscribe(() => again(undefined)); }, [host]);
  return host.state();
}

/** `files`: the open files of the folder. */
export function useBranches(side: EditorSide & { looking: Looking; commits: CommitView; taken: boolean; files: () => string[]; back: RefObject<() => void> }): Branches {
  const on = useLabSwitch("labsBranches"), { looking: { look }, commits, taken } = side;
  const now = useRef(side); now.current = side;
  const host = useMemo(() => makeBranchHost(() => now.current, look), [look]);
  const [open, setOpen] = useState<"list" | "new" | null>(null);
  const [gone, setGone] = useState<ReadonlyMap<string, GoneFile>>(new Map());
  const [waiting, setWaiting] = useState<GitStash | undefined>(undefined);
  const put = useRef(new Set<string>());
  const running = on && !taken;

  useEffect(() => {
    if (!running) return;
    let ended = false, last: { branch: string | null; repo: string } | null = null, busy: boolean | null = null, asked = 0;
    const goneNow = async (paths: readonly string[], keep: (path: string) => GoneFile) => {
      const mine = ++asked, found = await Promise.all(paths.map(async (path) => ({ path, gone: (await fsx.stat(path).catch((e) => ({ exists: (e as { code?: unknown } | null)?.code !== "not_found" }))).exists === false })));
      if (!ended && mine === asked) setGone((old) => { const next = new Map(found.filter((f) => f.gone).map((f) => [f.path, old.get(f.path) ?? keep(f.path)])); return !next.size && !old.size ? old : next; });
    };
    const offer = () => { const s = look.state(); setWaiting(s.busy ? undefined : waitingFor(host.state().aside ?? [], s.branch, put.current)); };
    const follow = () => {
      const s = look.state();
      if (s.seen !== "repo") { if (s.seen === "unknown") last = null; return; }
      const from = last, moved = !from || from.branch !== s.branch || from.repo !== s.repo;
      last = { branch: s.branch, repo: s.repo };
      if (moved) {
        host.opened(s.branch);
        void host.readAside();
        // On another branch than a moment ago: files that differ are read again, and the ones that are not here are told apart.
        if (from && from.repo === s.repo) { void now.current.after(); void goneNow(now.current.files(), () => ({ from: from.branch, on: s.branch ?? "this commit" })); }
      } else {
        if (busy && !s.busy) void host.readAside();
        setGone((old) => { if (old.size) void goneNow([...old.keys()].filter((p) => now.current.files().includes(p)), (p) => old.get(p) as GoneFile); return old; });
      }
      busy = s.busy;
      offer();
    };
    follow();
    const offs = [look.subscribe(follow), host.subscribe(offer)];
    return () => { ended = true; for (const off of offs) off(); host.reset(); setOpen(null); setGone((old) => (old.size ? new Map() : old)); setWaiting(undefined); };
  }, [running, host, look]);
  // Another workspace: nothing of the last one holds.
  const ws = side.workspace(), was = useRef(ws);
  if (was.current !== ws) { was.current = ws; host.reset(); put.current.clear(); }
  useEffect(() => { setOpen(null); setGone((old) => (old.size ? new Map() : old)); setWaiting(undefined); }, [ws]);

  const show = useCallback((page: "list" | "new" = "list") => { if (now.current.folderTaken()) return; setOpen(page); }, []);
  const close = useCallback(() => setOpen(null), []);
  useEffect(() => {
    if (!running) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isBranchKey(e) || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      if (!e.repeat && look.state().seen !== "unknown") show();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [running, show, look]);
  const later = useCallback((s: GitStash) => { put.current.add(s.sha); setWaiting(undefined); }, []);
  return { on: running, host, commits, look, open: running && open !== null, page: open ?? "list", show, close, gone, waiting, later };
}
