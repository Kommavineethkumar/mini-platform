// Review one file after another (Labs, `labsGitChanges`): which changed files are looked at, which file the review view shows
// (ReviewPane.tsx), and the notes for the Agent. It reads git and writes nothing but the ticks (looked.ts).
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { ListStore, type Looked, LookedStore, lookedOf, type Tick, ticked } from "./looked";
import type { ChangedFile } from "./files";
import { MAX_NOTES, type Note, notesAsk, notesKey, readNotes } from "./notes";

/** The files a review goes through: a new folder has nothing to show, and `scope` narrows it to the ones asked for. */
export const toReview = (files: readonly ChangedFile[], scope?: ReadonlySet<string> | null): ChangedFile[] => files.filter((f) => f.kind !== "folder" && (!scope || scope.has(f.path)));

/** `path`: null is the end of the review, with the notes and what is left. */
interface At { path: string | null }

/**
 * `files`: what changed, read again whenever git was asked; `known`: it is of this workspace and complete. `watching`: the
 * list or the review is on screen, so the ticks are wanted. `scope`: the files another app asked for, reviewed first.
 */
export function useReview({ files, known, watching, scope }: { files: readonly ChangedFile[]; known: boolean; watching: boolean; scope: ReadonlySet<string> | null }) {
  const store = useMemo(() => new LookedStore(mini.kv), []), noteStore = useMemo(() => new ListStore(mini.kv, notesKey, readNotes, "the notes of a review"), []);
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
  // Notes written before and not sent yet: words of the person's own, so they outlast the Editor.
  const notesOf = useRef<string | null>(null);
  useEffect(() => {
    if (!on || notesOf.current === ws) return;
    notesOf.current = ws;
    void noteStore.load(ws).then((list) => { if (notesOf.current === ws) setNotes((now) => [...list.filter((n) => !now.some((m) => m.id === n.id)), ...now].slice(0, MAX_NOTES)); });
  }, [on, ws, noteStore]);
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
    import("./compare").then((c) => c.marksOf(files.filter((f) => names.has(f.path)))).then((m) => { if (mine === turn.current) setMarks(m); }, () => { /* the list itself says when git can't be read */ });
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
    forget: useCallback(() => { turn.current++; notesOf.current = null; setAt(null); setPaused(null); setNotes([]); setMarks(new Map()); setWide(false); }, []),
    notes,
    note: (n: Omit<Note, "id">) => {
      const at = Date.now(), add = (one: Note) => (list: Note[]) => [...list, one].slice(0, MAX_NOTES);
      const how = add({ ...n, at, id: at * 100 + (++noteId.current % 100) }); // another pane writes notes of its own
      setNotes(how); void noteStore.change(ws, how);
    },
    dropNote: (id: number) => { const how = (list: Note[]) => list.filter((n) => n.id !== id); setNotes(how); void noteStore.change(ws, how); },
    /** Every note goes to the Agent's box, for the person to read and send. They stay here until it took them. */
    sendNotes: async (): Promise<void> => {
      try { const r = await mini.intents.send(notesAsk(notes)); if (r?.ok) { const sent = new Set(notes.map((n) => n.id)), how = (list: Note[]) => list.filter((n) => !sent.has(n.id)); setNotes(how); void noteStore.change(ws, how); } }
      catch { mini.ui.toastError("Could not hand the notes to the Agent. Try again."); }
    },
  };
}
export type Review = ReturnType<typeof useReview>;
