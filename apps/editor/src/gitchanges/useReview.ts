// Review one file after another (Labs, `labsGitChanges`): which changed files are looked at, which file the review view shows
// (ReviewPane.tsx), and the notes for the Agent. It reads git and writes nothing but the ticks (looked.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { GitDiff } from "@mini/types";
import { fsx } from "../files";
import { gitHere } from "../repos/here";
import { patchFor } from "./gitRead";
import { type Looked, LookedStore, lookedOf, markOf, needsStamp, type Tick, ticked } from "./looked";
import { type ChangedFile, specOf } from "./model";
import { MAX_NOTES, type Note, notesAsk } from "./notes";
import { patchOf, type PathPatch, readPatch } from "./patch";

const stampOf = async (path: string): Promise<string> => { try { const s = await fsx.stat(path); return s.exists === false ? "gone" : `${s.size}:${s.mtime}`; } catch { return "gone"; } };
/** The mark of a change: what a tick on it is about. */
export const readMark = async (path: string, p: PathPatch): Promise<string> => markOf(p, needsStamp(p) ? await stampOf(path) : "");

/** The marks of these files as they are now, asked of git at once; one by one when all of it is too long. */
async function marksOf(files: readonly ChangedFile[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!files.length) return out;
  const d: GitDiff = await gitHere.diff({ base: "HEAD", includeUntracked: true, paths: files.flatMap((f) => (f.from ? [f.path, f.from] : [f.path])).map(specOf) });
  const parts = readPatch(d.patch ?? "", d.truncated);
  for (const f of files) out.set(f.path, await readMark(f.path, d.truncated ? await patchFor(f.path, f.from) : patchOf(parts, f.path)));
  return out;
}

/** The files a review goes through: a new folder has nothing to show, and `scope` narrows it to the ones asked for. */
export const toReview = (files: readonly ChangedFile[], scope?: ReadonlySet<string> | null): ChangedFile[] => files.filter((f) => f.kind !== "folder" && (!scope || scope.has(f.path)));

/** `path`: null is the end of the review, with the notes and what is left. */
interface At { path: string | null }

/**
 * `files`: what changed, read again whenever git was asked; `known`: it is of this workspace and complete. `watching`: the
 * list or the review is on screen, so the ticks are wanted. `scope`: the files another app asked for, reviewed first.
 */
export function useReview({ files, known, watching, scope }: { files: readonly ChangedFile[]; known: boolean; watching: boolean; scope: ReadonlySet<string> | null }) {
  const store = useMemo(() => new LookedStore(mini.kv), []);
  const [kept, setKept] = useState<{ ws: string; ticks: Tick[] } | null>(null);
  const [marks, setMarks] = useState<ReadonlyMap<string, string>>(new Map());
  const [at, setAt] = useState<At | null>(null);
  /** Files outside `scope` too, once the person went on to them. */
  const [wide, setWide] = useState(false);
  const [paused, setPaused] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const turn = useRef(0), noteId = useRef(0);
  const ws = mini.context?.workspace ?? "", ticks = kept?.ws === ws ? kept.ticks : null;
  const on = watching || !!at;

  useEffect(() => {
    if (!on || ticks) return;
    let here = true;
    void store.load(ws).then((list) => { if (here) setKept({ ws, ticks: list }); });
    return () => { here = false; };
  }, [on, ticks, ws, store]);
  const change = useCallback((how: (list: Tick[]) => Tick[]) => {
    setKept((k) => (k?.ws === ws ? { ws, ticks: how(k.ticks) } : k));
    void store.change(ws, how);
  }, [store, ws]);

  // A file that is as in the last commit again (committed, or put back) needs no tick any more.
  useEffect(() => {
    if (!known || !ticks) return;
    const there = new Set(files.map((f) => f.path));
    if (ticks.some((t) => !there.has(t.path))) change((list) => list.filter((t) => there.has(t.path)));
  }, [known, files, ticks, change]);
  // The ticked ones are compared with what they were ticked for. What is shown stays until the answer is there.
  const wanted = ticks?.map((t) => t.path).join("\n") ?? "";
  useEffect(() => {
    if (!on || !known || !wanted) return;
    const mine = ++turn.current, names = new Set(wanted.split("\n"));
    marksOf(files.filter((f) => names.has(f.path))).then((m) => { if (mine === turn.current) setMarks(m); }, () => { /* the list itself says when git can't be read */ });
    return () => { turn.current++; };
  }, [on, known, files, wanted]);

  const looked = useMemo((): ReadonlyMap<string, Looked> => lookedOf(ticks ?? [], marks), [ticks, marks]);
  const queue = useMemo(() => toReview(files, wide ? null : scope), [files, scope, wide]);
  const left = queue.filter((f) => looked.get(f.path) !== "looked").length;
  const others = !wide && scope ? toReview(files).filter((f) => !scope.has(f.path)).length : 0;
  const file = at?.path == null ? undefined : queue.find((f) => f.path === at.path);

  // The file on screen is no longer among the changes: on to the one that took its place in the list, else the end.
  const spot = useRef(0);
  useEffect(() => {
    if (!at || at.path === null || !known) return;
    const i = queue.findIndex((f) => f.path === at.path);
    if (i >= 0) spot.current = i; else setAt({ path: queue[spot.current]?.path ?? null });
  }, [at, queue, known]);

  /** The first file not looked at after place `from`, round to the start again. */
  const nextLeft = (from: number, but?: string): string | null => [...queue.slice(from), ...queue.slice(0, from)].find((f) => f.path !== but && looked.get(f.path) !== "looked")?.path ?? null;
  const here = file ? queue.indexOf(file) : -1;

  return {
    looked, queue, left, others,
    /** Whether the ticks are known, so that a count can be said. */
    counted: !!ticks,
    /** The review is on screen; at its end `file` is undefined. */
    on: !!at, file, place: here + 1, ended: !!at && at.path === null,
    start: (path?: string) => { setPaused(null); setAt({ path: path !== undefined && queue.some((f) => f.path === path) ? path : nextLeft(0) ?? queue[0]?.path ?? null }); },
    /** All the changes, not only the ones asked for. */
    widen: () => { setWide(true); setAt({ path: toReview(files).find((f) => looked.get(f.path) !== "looked")?.path ?? null }); },
    narrow: useCallback(() => setWide(false), []),
    step: (dir: 1 | -1) => { const to = queue[here + dir]; if (to) setAt({ path: to.path }); },
    end: () => setAt({ path: null }),
    /** Looks fine, for the change as it was shown, and on to the next one that is not ticked. */
    fine: (mark: string) => {
      if (!file) return;
      const { path } = file, now = Date.now();
      setMarks((m) => new Map(m).set(path, mark));
      change((list) => ticked(list, path, mark, now));
      setAt({ path: nextLeft(here + 1, path) });
    },
    undo: (path: string) => change((list) => list.filter((t) => t.path !== path)),
    leave: useCallback(() => setAt(null), []),
    /** Edit here: the way back stays in the status bar. */
    pause: () => { setPaused(file?.path ?? null); setAt(null); },
    paused: paused !== null && queue.length > 0 ? paused : null,
    resume: () => { const path = paused; setPaused(null); if (path !== null) setAt({ path }); },
    forget: useCallback(() => { turn.current++; setAt(null); setPaused(null); setNotes([]); setMarks(new Map()); setWide(false); }, []),
    notes,
    note: (n: Omit<Note, "id">) => setNotes((list) => [...list, { ...n, id: ++noteId.current }].slice(0, MAX_NOTES)),
    dropNote: (id: number) => setNotes((list) => list.filter((n) => n.id !== id)),
    /** Every note goes to the Agent's box, for the person to read and send. They stay here until it took them. */
    sendNotes: async (): Promise<void> => {
      try { const r = await mini.intents.send(notesAsk(notes)); if (r?.ok) setNotes([]); }
      catch { mini.ui.toastError("Could not hand the notes to the Agent. Try again."); }
    },
  };
}
export type Review = ReturnType<typeof useReview>;
