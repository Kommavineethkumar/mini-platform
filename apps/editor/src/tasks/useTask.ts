// The code of a task (Labs, `labsTask`), the Editor's half: nothing but the switch and the key until it is on, then the desk
// (./desk.ts), told which file is in front, what was saved and what was renamed.
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { maySecret } from "../gitchanges/secrets";
import { useLabSwitch } from "../labSwitch";
import type { TaskDesk } from "./desk";

export const TASK_KEY = "Shift+Alt+J";

export interface TaskParts {
  view: RefObject<EditorView>;
  /** The file in front as of this instant, and as of this render. */
  active: RefObject<string | null>;
  path: string | null;
  /** The file in front, when it is one on disk with its text open. */
  front: string | null;
  /** The folder, or the Editor's own storage, is taken back (accessTaken.ts). */
  taken: boolean;
  /** Another panel is open over the text. */
  other: boolean;
  stateOf(path: string): EditorState | undefined;
  open(path: string, at?: { line: number }): Promise<unknown>;
  /** A panel of this one opens: the others go. */
  onShow(): void;
  /** Show what a commit was. */
  onCommit(sha: string): void;
}
export interface TaskCode {
  /** Set while the switch is on, once it has loaded. */
  desk: TaskDesk | null;
  /** A task is in hand. */
  busy: boolean;
  /** The file in front is one whose lines can be kept. */
  can: boolean;
  /** `before`: what was last known to be on disk; null for a file that was not there. */
  saved(path: string, before: Text | null, after: Text): void;
  moved(from: string, to: string): void;
  /** What the view was opened with, or told later: the Board asks for the code of a task. */
  asked(params: unknown): void;
}

export function useTask(parts: TaskParts): TaskCode {
  const lab = useLabSwitch("labsTask"), on = lab && !parts.taken, front = parts.front && !maySecret(parts.front) ? parts.front : null;
  const desk = useRef<TaskDesk | null>(null), now = useRef({ ...parts, front }), onRef = useRef(on);
  now.current = { ...parts, front };
  onRef.current = on;
  const [shown, setShown] = useState<{ up: boolean; busy: boolean }>({ up: false, busy: false });
  /** What happened while the desk was loading. */
  const early = useRef<((d: TaskDesk) => void)[]>([]);
  const tell = useCallback((what: (d: TaskDesk) => void) => { if (desk.current) what(desk.current); else if (onRef.current) early.current.push(what); }, []);

  useEffect(() => {
    if (!on) return;
    let live = true, off = () => {};
    void import("./desk").then(({ TaskDesk }) => {
      if (!live) return;
      const d = new TaskDesk({
        view: () => now.current.view.current, front: () => now.current.front, settled: () => now.current.active.current === now.current.path, stateOf: (path) => now.current.stateOf(path),
        open: (path, line) => now.current.open(path, line ? { line } : undefined), makeRoom: () => now.current.onShow(), commit: (sha) => now.current.onCommit(sha),
      });
      desk.current = d;
      const follow = () => setShown((s) => { const busy = d.snap.now !== null; return s.up && s.busy === busy ? s : { up: true, busy }; });
      off = d.subscribe(follow);
      follow();
      d.frontChanged();
      for (const what of early.current.splice(0)) what(d);
    }, () => { early.current = []; /* the next flip of the switch tries again */ });
    return () => { live = false; off(); early.current = []; desk.current?.stop(); desk.current = null; setShown({ up: false, busy: false }); };
  }, [on]);

  // Before the paint, so a file comes to the front with its marks in place. A buffer put aside while the switch was on loses its marks as it comes back.
  useLayoutEffect(() => {
    if (desk.current) { desk.current.frontChanged(); return; }
    const v = parts.view.current;
    if (v?.dom.querySelector(".cm-tasks")) void import("./tasksField").then((f) => { if (!desk.current && parts.view.current === v) f.showPlaces(v, null, null); });
  }, [front, parts.view]);
  useEffect(() => { if (parts.other) desk.current?.closePanel(); }, [parts.other]);

  useEffect(() => {
    if (!shown.up) return;
    const key = (e: KeyboardEvent) => {
      if (e.code !== "KeyJ" || !e.shiftKey || !e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.defaultPrevented || e.isComposing || document.querySelector(".mini-dialog")) return;
      e.preventDefault();
      e.stopPropagation();
      desk.current?.openPicker();
    };
    // Ahead of the code's own keys: on a Mac, Option and J would type a letter.
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [shown.up]);

  const calls = useMemo(() => ({
    saved: (path: string, before: Text | null, after: Text) => tell((d) => d.saved(path, before, after)),
    moved: (from: string, to: string) => tell((d) => d.moved(from, to)),
    asked: (params: unknown) => { if ((params as { taskCode?: unknown } | null | undefined)?.taskCode) tell((d) => d.show(params)); },
  }), [tell]);
  return { ...calls, desk: shown.up ? desk.current : null, busy: shown.busy, can: front !== null };
}
