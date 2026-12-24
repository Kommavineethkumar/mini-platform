// Settle merge conflicts, the Editor's half: the text in front is looked through for git's markers when it opens and a moment
// after an edit, and only a text that holds a conflict gets the marks (conflictField.ts is loaded then). Once the last one of a
// file is gone it finds the next file that git says is in conflict and that still has markers. It only reads.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { loadedEditorCore } from "../editorCoreLazy";
import { fsx } from "../files";
import type { CommitView } from "../commit/useCommit";
import { marksOf, type TreeMarks } from "../commit/changes";
import type { GitChanges } from "../gitchanges/useGitChanges";
import { findConflicts } from "./find";

const QUIET_MS = 400;
/** Files looked through for the next one with conflicts. */
const MOST_FILES = 30;
/** How long "No conflicts left" stays where nothing follows it. */
export const SAID_MS = 8000;

/** `left`: conflicts in the file in front. `done`: its last one was just settled; `next`: the file to go on with, undefined until it is known. */
export interface Told { left: number; done: boolean; next?: { path: string; more: number } | null }
export interface Conflicts {
  told: Told;
  /** The text in front was edited. */
  edited(): void;
  step(dir: 1 | -1): void;
  /** `path` was opened to go on with: to its first conflict, once its marks are there. */
  arrive(path: string): void;
}

/** The files git says are in conflict, from whichever part of the Editor reads git. `marks`: for the file list, where Review and commit has none to give. */
export function useClash(git: Pick<GitChanges, "files" | "branch">, commits: Pick<CommitView, "on" | "host" | "marks">): { files: readonly string[]; branch: string | null; marks: TreeMarks | undefined } {
  const { on, host, marks } = commits, [branch, setBranch] = useState<string | null>(null);
  useEffect(() => {
    if (!on) { setBranch(null); return; }
    const look = () => setBranch(host.state().branch);
    look();
    return host.subscribe(look);
  }, [on, host]);
  const seen = useMemo(() => [...new Set([...(marks ? [...marks.files].flatMap(([path, word]) => (word === "conflict" ? [path] : [])) : []), ...git.files.flatMap((f) => (f.kind === "conflict" ? [f.path] : []))])].sort(), [marks, git.files]);
  const key = seen.join("\n");
  // The file list is drawn again only when these moved.
  return useMemo(() => ({ files: seen, branch: git.branch ?? branch, marks: seen.length ? marksOf(seen.map((path) => ({ path, paths: [path], kind: "conflict", untracked: false, staged: "no" }))) : undefined }), [key, git.branch, branch]);
}
const NONE: Told = { left: 0, done: false };

export function useConflicts({ view, active, front, inGit, branch, docOf }: {
  view: RefObject<EditorView>; active: RefObject<string | null>;
  /** The text file in front. */
  front: string | null;
  /** Files git says are in conflict, as far as the Editor reads git. */
  inGit: readonly string[];
  branch: string | null;
  docOf(path: string): Text | undefined;
}): Conflicts {
  const [told, setTold] = useState<Told>(NONE);
  const now = useRef({ front, inGit, branch, docOf });
  now.current = { front, inGit, branch, docOf };
  const field = useRef<typeof import("./conflictField")>(), timer = useRef<ReturnType<typeof setTimeout>>(), cost = useRef(0), turn = useRef(0);
  /** The file just opened to go on with. */
  const going = useRef<string | null>(null);

  /** The next file with markers in it after this one, round to the first. git goes on listing a file until it is marked as fixed. */
  const findNext = useCallback(async (from: string, mine: number) => {
    const { inGit, docOf } = now.current, i = inGit.indexOf(from), left: string[] = [];
    for (const path of [...inGit.slice(i + 1), ...inGit.slice(0, Math.max(0, i))].slice(0, MOST_FILES)) {
      const doc = docOf(path);
      let has = false;
      if (doc) has = findConflicts(doc).length > 0;
      else { const text = await fsx.read(path).catch(() => ""); has = findConflicts({ iterLines: () => text.split(/\r\n?|\n/) }).length > 0; }
      if (mine !== turn.current) return;
      if (has) left.push(path);
    }
    setTold((t) => (t.done ? { ...t, next: left[0] === undefined ? null : { path: left[0], more: left.length - 1 } } : t));
  }, []);

  const calls = useMemo(() => ({ onCount: (v: EditorView, left: number, byHand: boolean) => {
    const path = now.current.front;
    if (v !== view.current || active.current !== path || path === null) return;
    const mine = ++turn.current, done = !left && byHand;
    setTold(left ? { left, done: false } : done ? { left: 0, done: true } : NONE);
    if (done) void findNext(path, mine);
  } }), [findNext]);

  const look = useRef<() => void>(() => {});
  look.current = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const v = view.current, core = loadedEditorCore(), path = now.current.front;
    if (!v || !core || path === null || active.current !== path) return;
    const here = field.current?.conflictsIn(v.state);
    const there = () => { if (going.current === path) { going.current = null; field.current?.goToConflict(v, 1, -1); } };
    if (here) { field.current?.nameBranch(v, now.current.branch); setTold((t) => (t.left === here.length ? t : { left: here.length, done: false })); there(); return; }
    const t = performance.now(), any = findConflicts(v.state.doc).length > 0;
    cost.current = performance.now() - t;
    if (!any) return;
    void import("./conflictField").then((m) => {
      field.current = m;
      if (view.current !== v || active.current !== path || m.conflictsIn(v.state)) return;
      v.dispatch({ effects: core.conflictsSlot.reconfigure(m.conflicts(calls)) });
      m.nameBranch(v, now.current.branch);
      setTold({ left: m.conflictsIn(v.state)?.length ?? 0, done: false });
      there();
    }, () => { /* the next edit or file tries again */ });
  };
  useEffect(() => { turn.current++; setTold(NONE); look.current(); return () => clearTimeout(timer.current); }, [front]);
  useEffect(() => { const v = view.current; if (v) field.current?.nameBranch(v, branch); }, [branch]);
  useEffect(() => {
    if (!told.done || told.next !== null) return;
    const t = setTimeout(() => setTold((x) => (x.done ? NONE : x)), SAID_MS);
    return () => clearTimeout(t);
  }, [told]);

  const edited = useCallback(() => {
    const v = view.current;
    if (v && field.current?.conflictsIn(v.state)) return; // it follows its own text
    clearTimeout(timer.current);
    timer.current = setTimeout(() => look.current(), Math.max(QUIET_MS, cost.current * 20));
  }, []);
  const step = useCallback((dir: 1 | -1) => { const v = view.current; if (v) field.current?.goToConflict(v, dir); }, []);
  const arrive = useCallback((path: string) => { going.current = path; look.current(); }, []);
  return { told, edited, step, arrive };
}
