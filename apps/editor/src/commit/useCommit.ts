// Review and commit (Labs, `labsCommit`): when git is asked, and whether the Changes view shows. With the switch off nothing is
// asked, listened to or shown.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useLabSwitch } from "../labSwitch";
import { toHostPath } from "../paths";
import { repoHere } from "../repos/here";
import { useRepoDir } from "../repos/useRepoHere";
import { lateCommitHost } from "./host";
import type { CommitHost, CommitState, EditorSide } from "./job";
import { foldersOf, marksOf, MOST_FOLDERS, NO_TICKS, type Ticks, type TreeMarks } from "./changes";

const GIT_CAP = "host.git";
/** git writes several files for one command: look once they have settled. */
const SETTLE_MS = 300;

/** The person's ticks and the file they were on, kept while the view is closed, for the workspace they are in. */
export interface ViewMemory { ticks: Ticks; at: string | null; /** Opens with the keyboard in the message. */ write?: boolean; /** Opens on that file's change where the list and the change take turns. */ read?: boolean; /** What was waved off for this commit (leftovers.ts). */ fine?: ReadonlySet<string>; /** The task in hand the person left out of the next commit, by its id. */ without?: string }

export interface CommitView {
  on: boolean;
  open: boolean;
  host: CommitHost;
  memory: ViewMemory;
  /** For the file list; undefined while there is nothing to mark. */
  marks: TreeMarks | undefined;
  /** Folders with changed files, to follow with the open files' own. */
  folders: string[];
  show(): void;
  /** The view with the keyboard in the message: what was looked at goes on to the commit. */
  write(): void;
  /** Put the view away, for something else that was asked for. */
  leave(): void;
  /** Something changed on disk. */
  look(): void;
}

/** The job's state, followed. */
export function useCommitState(host: CommitHost): CommitState {
  const [, again] = useReducer((n: number) => n + 1, 0);
  useEffect(() => { again(undefined); return host.subscribe(() => again(undefined)); }, [host]);
  return host.state();
}

export const isCommitKey = (e: KeyboardEvent): boolean => e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && (e.code === "KeyC" || (!e.code && e.key.toLowerCase() === "c"));

/** `covered`: something else took the Editor's place (Quick open, Find in files), so the view goes. `rev`: counts the saves. */
export function useCommit(side: EditorSide & { taken: boolean; covered: boolean; rev: number; back: RefObject<() => void> }): CommitView {
  const on = useLabSwitch("labsCommit"), { taken, covered, rev } = side;
  const now = useRef(side);
  now.current = side;
  const host = useMemo(() => lateCommitHost(() => now.current), []);
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(false);
  const [marked, setMarked] = useState<{ key: string; marks: TreeMarks | undefined; folders: string[] }>({ key: "", marks: undefined, folders: [] });
  const shown = open && on;
  const openRef = useRef(shown);
  openRef.current = shown;
  const memory = useRef<ViewMemory>({ ticks: NO_TICKS, at: null });
  const running = on && !taken, dir = useRepoDir();
  const hidden = useRef(false);
  /** Hidden, nothing is asked: coming back looks once. */
  const look = useCallback(() => { if (!hidden.current) void host.look(); }, [host]);

  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !isCommitKey(e)) return;
      e.preventDefault();
      if (openRef.current) { setOpen(false); now.current.back.current?.(); } else setOpen(true);
    };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); host.reset(); setOpen(false); setSeen(false); setMarked({ key: "", marks: undefined, folders: [] }); };
  }, [on, host]);

  useEffect(() => {
    if (!running) return;
    const soon = () => queueMicrotask(() => { void host.look(true); });
    void host.look(true);
    const offs = [
      host.subscribe(() => {
        const s = host.state();
        setSeen(s.seen === "repo");
        // The file list is drawn again only when its marks moved, not with every look.
        setMarked((old) => {
          const key = s.all.map((c) => `${c.kind}:${c.path}`).join("\n");
          if (key === old.key) return old;
          // A folder where something changed stays followed once that is committed: it is the likeliest place for the next change.
          const folders = [...new Set([...foldersOf(s.all), ...old.folders])].slice(0, MOST_FOLDERS);
          return { key, marks: s.all.length ? marksOf(s.all) : undefined, folders: folders.join("\n") === old.folders.join("\n") ? old.folders : folders };
        });
      }),
      mini.on("visibility", (v) => { hidden.current = !v; if (v) void host.look(true); }),
      // Another workspace: what was known, typed or pressed here is not of it. The Editor's own part follows in the same turn.
      mini.on("context", () => { host.reset(); memory.current = { ticks: NO_TICKS, at: null }; setOpen(false); setMarked({ key: "", marks: undefined, folders: NONE }); soon(); }),
      // Another project of this folder came to the front: the view stays, and shows that one.
      repoHere.subscribe(() => { host.reset(); memory.current.at = null; soon(); }),
      mini.on("access", (c: { lost: readonly string[]; back: readonly string[] }) => { if ([...c.lost, ...c.back].includes(GIT_CAP)) soon(); }),
    ];
    const focus = () => { if (!hidden.current) void host.look(); };
    window.addEventListener("focus", focus);
    return () => { for (const off of offs) off(); window.removeEventListener("focus", focus); };
  }, [running, host]);

  // git's own folder moves with every commit, add, checkout and merge, whoever runs it. A linked worktree has only a file there.
  useEffect(() => {
    if (!running || !seen) return;
    let ended = false, off: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
    void (async () => mini.fs.watch(toHostPath(repoHere.git()), () => { clearTimeout(timer); timer = setTimeout(look, SETTLE_MS); }))().then((stop) => { if (ended) stop(); else off = stop; }, () => { /* coming back to the Editor looks again */ });
    return () => { ended = true; clearTimeout(timer); off?.(); };
  }, [running, seen, look, dir]);

  useEffect(() => { if (rev && running) look(); }, [rev]);
  useEffect(() => { if (covered) setOpen(false); }, [covered]);

  const onRef = useRef(on);
  onRef.current = on;
  const show = useCallback(() => { if (onRef.current) setOpen(true); }, []), leave = useCallback(() => setOpen(false), []);
  const write = useCallback(() => { memory.current.write = true; show(); }, [show]);
  return { on, open: shown, host, memory: memory.current, marks: running ? marked.marks : undefined, folders: running ? marked.folders : NONE, show, write, leave, look: running ? look : nothing };
}
const NONE: string[] = [];
const nothing = () => {};
