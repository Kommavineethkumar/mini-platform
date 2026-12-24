// Say what is wrong in this file (Labs, `labsProblems`), the Editor's half: the file in front is looked at when it opens and
// a moment after each edit, never more often than its own cost allows, and only when it is of a kind these rules are sure of.
// Nothing is stored, and no file is changed unless the person presses a repair.
import type { RefObject } from "preact";
import { useCallback, useEffect, useMemo, useRef } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { formatShortcut } from "@mini/kit";
import { loadedEditorCore } from "../editorCoreLazy";
import { useLabSwitch } from "../labSwitch";
import type { ProblemsCallbacks } from "./problemsField";

/** Quiet time after an edit: long enough that a word half written is not called wrong. */
const QUIET_MS = 650;

export interface Problems {
  on: boolean;
  /** The text in front was edited. */
  edited(): void;
  step(dir: 1 | -1): void;
  /** How many there are and what is being said, for the status bar. */
  told: { now(): Told; subscribe(fn: (t: Told) => void): () => void };
}
export interface Told { count: number; words: string | null }

/** `front`: the file in front; `name`: its name, which says what kind of file it is. */
export function useProblems(view: RefObject<EditorView>, active: RefObject<string | null>, front: string | null, name: string | undefined): Problems {
  const on = useLabSwitch("labsProblems");
  const file = useRef({ on, front, name });
  file.current = { on, front, name };
  const timer = useRef<ReturnType<typeof setTimeout>>(), cost = useRef(0);

  const told = useMemo(() => {
    let t: Told = { count: 0, words: null };
    const fns = new Set<(t: Told) => void>();
    return {
      now: () => t,
      tell: (next: Partial<Told>) => { const n = { ...t, ...next }; if (n.count === t.count && n.words === t.words) return; t = n; for (const fn of fns) fn(t); },
      subscribe: (fn: (t: Told) => void) => { fns.add(fn); return () => { fns.delete(fn); }; },
    };
  }, []);

  const look = useRef<(again?: boolean) => void>(() => {});
  const step = useCallback((dir: 1 | -1) => { const v = view.current, core = loadedEditorCore(); if (v && core && file.current.on) core.goToProblem(v, dir); }, [view]);
  const calls = useMemo<ProblemsCallbacks>(() => ({
    onShow: (words) => told.tell({ words }), onFixed: () => look.current(), onStep: step, key: formatShortcut("Mod+."),
  }), [told, step]);

  look.current = () => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const v = view.current, core = loadedEditorCore(), f = file.current;
    if (!v || !core || !f.front || active.current !== f.front) { told.tell({ count: 0, words: null }); return; }
    if (!f.on || !f.name) { core.showProblems(v, null, calls); told.tell({ count: 0, words: null }); return; }
    // The rules load with the first file while the switch is on.
    void import("./look").then(({ lookAt }) => {
      const { front: path, name: called } = f;
      if (!file.current.on || file.current.front !== path || active.current !== path || view.current !== v || !called) return;
      if (v.composing) { timer.current = setTimeout(() => look.current(), QUIET_MS); return; } // half-composed text is left alone
      const t = performance.now(), list = lookAt(path?.startsWith("draft:") ? called : path ?? called, v.state.doc.toString());
      cost.current = performance.now() - t;
      core.showProblems(v, list, calls);
      told.tell({ count: list?.length ?? 0 });
    }, () => { /* the next edit tries again */ });
  };
  useEffect(() => { look.current(); return () => clearTimeout(timer.current); }, [on, front, name]);

  const edited = useCallback(() => {
    if (!file.current.on) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => look.current(), Math.max(QUIET_MS, cost.current * 8));
  }, []);
  return { on, edited, step, told };
}
