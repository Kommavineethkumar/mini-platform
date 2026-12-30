// Say what is wrong in this file (Labs, `labsProblems`), the Editor's half: the file in front is looked at when it opens and
// a moment after each edit, never more often than its own cost allows, and only when it is of a kind these rules are sure of.
// Code help (Labs, `labsCode`) shows what its language program found through the same list, count and keys.
// Nothing is stored, and no file is changed unless the person presses a repair.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { formatShortcut } from "@mini/kit";
import { loadedEditorCore } from "../editorCoreLazy";
import { useLabSwitch } from "../labSwitch";
import { counted, type Grade, LINE_QUIET_MS, type Note, type Offer, type Problem, settledOnly } from "./list";
import type { ProblemsCallbacks } from "./problemsField";

/** Quiet time after an edit: long enough that a word half written is not called wrong. */
const QUIET_MS = 650;
/** How long a word in the status bar stays. */
const NOTE_MS = 2500;

export interface Problems {
  on: boolean;
  /** The text in front was edited. */
  edited(): void;
  step(dir: 1 | -1): void;
  /** The repair's key where nothing is wrong: said in the status bar for a moment. */
  nothing(): void;
  /** How many there are and what is being said, for the status bar. */
  told: { now(): Told; subscribe(fn: (t: Told) => void): () => void };
}
export interface Told { count: number; words: string | null; /** The most serious of them. */ worst?: Grade; note?: string }

/** What Code help adds (code/useCodeHelp.ts). */
export interface ProgramProblems {
  /** A language program watches the file in front. */
  on: boolean;
  /** What it found in the file in front, in the text as it is now, in order. */
  list(view: EditorView): Problem[];
  subscribe(fn: () => void): () => void;
  offers(view: EditorView, p: Problem): Promise<Offer[]>;
  ask(view: EditorView, p: Problem, kind: "explain" | "fix"): void;
  go(note: Note): void;
}

/** `front`: the file in front; `name`: its name, which says what kind of file it is. */
export function useProblems(view: RefObject<EditorView>, active: RefObject<string | null>, front: string | null, name: string | undefined, program?: ProgramProblems): Problems {
  const lab = useLabSwitch("labsProblems"), watched = !!program?.on, on = lab || watched;
  const file = useRef({ lab, watched, on, front, name, program });
  file.current = { lab, watched, on, front, name, program };
  const timer = useRef<ReturnType<typeof setTimeout>>(), noted = useRef<ReturnType<typeof setTimeout>>(), cost = useRef(0), editedAt = useRef(0);

  const told = useMemo(() => {
    let t: Told = { count: 0, words: null };
    const fns = new Set<(t: Told) => void>();
    return {
      now: () => t,
      tell: (next: Partial<Told>) => { const n = { ...t, ...next }; if (n.count === t.count && n.words === t.words && n.worst === t.worst && n.note === t.note) return; t = n; for (const fn of fns) fn(t); },
      subscribe: (fn: (t: Told) => void) => { fns.add(fn); return () => { fns.delete(fn); }; },
    };
  }, []);

  const look = useRef<(again?: boolean) => void>(() => {});
  /** Look once things are quiet, and never sooner than `ms` from now. */
  const lookIn = useCallback((ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(() => look.current(), ms); }, []);
  const step = useCallback((dir: 1 | -1) => { const v = view.current, core = loadedEditorCore(); if (v && core && file.current.on) core.goToProblem(v, dir); }, [view]);
  const nothing = useCallback(() => { clearTimeout(noted.current); told.tell({ note: "Nothing to fix here" }); noted.current = setTimeout(() => told.tell({ note: undefined }), NOTE_MS); }, [told]);
  const calls = useMemo<ProblemsCallbacks>(() => ({
    onShow: (words) => told.tell({ words }), onFixed: () => { editedAt.current = 0; look.current(); }, onStep: step, onNothing: nothing, key: formatShortcut("Mod+."), buttonsKey: formatShortcut("Alt+Enter"),
    offers: (v, p) => file.current.program?.offers(v, p) ?? Promise.resolve([]),
    onAsk: (v, p, kind) => file.current.program?.ask(v, p, kind),
    onGo: (note) => file.current.program?.go(note),
  }), [told, step, nothing]);

  look.current = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const v = view.current, core = loadedEditorCore(), f = file.current;
    if (!v || !core || !f.front || active.current !== f.front) { told.tell({ count: 0, words: null }); return; }
    if (!f.on || !f.name) { core.showProblems(v, null, calls); told.tell({ count: 0, words: null }); return; }
    const { front: path, name: called } = f;
    const show = (own: Problem[] | null) => {
      const now = file.current;
      if (!now.on || now.front !== path || active.current !== path || view.current !== v) return;
      if (v.composing) { lookIn(QUIET_MS); return; } // half-composed text is left alone
      let list = own;
      if (now.watched && now.program) {
        const since = performance.now() - editedAt.current, line = v.state.doc.lineAt(v.state.selection.main.head);
        const settled = settledOnly(now.program.list(v), core.problemsShown(v), line, editedAt.current ? since : LINE_QUIET_MS);
        list = [...(own ?? []), ...settled.list];
        if (settled.held) lookIn(LINE_QUIET_MS - since + 20);
      }
      core.showProblems(v, list, calls);
      const some = counted(list ?? []);
      told.tell({ count: some.length, ...(some.length ? { worst: some.some((p) => (p.grade ?? "error") === "error") ? "error" : "warning" } : {}) });
    };
    if (!f.lab) { show(null); return; }
    // The rules load with the first file while the switch is on.
    void import("./look").then(({ lookAt }) => {
      const t = performance.now(), list = active.current === path && view.current === v ? lookAt(path?.startsWith("draft:") ? called : path ?? called, v.state.doc.toString()) : null;
      cost.current = performance.now() - t;
      show(list);
    }, () => { /* the next edit tries again */ });
  };
  useEffect(() => {
    editedAt.current = 0;
    told.tell({ note: undefined });
    look.current();
    return () => { clearTimeout(timer.current); clearTimeout(noted.current); };
  }, [lab, watched, front, name, told]);

  // The program has something new to say: said at once in a text that rests, else with the look that follows the edit.
  const subscribe = program?.subscribe;
  useEffect(() => (watched && subscribe ? subscribe(() => {
    if (timer.current !== undefined && performance.now() - editedAt.current < QUIET_MS) return;
    lookIn(60);
  }) : undefined), [watched, subscribe]);

  const edited = useCallback(() => {
    if (!file.current.on) return;
    editedAt.current = performance.now();
    lookIn(Math.max(QUIET_MS, cost.current * 8));
  }, []);
  return { on, edited, step, nothing, told };
}
