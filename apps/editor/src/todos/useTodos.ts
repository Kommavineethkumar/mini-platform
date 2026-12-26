// To-dos in your code (Labs, `labsCodeTodos`), the Editor's half: nothing but the switch and the key until it is on, then the desk
// (./desk.ts), told which file is in front, what was saved and what was renamed.
import type { RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorState, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { maySecret } from "../gitchanges/secrets";
import { useLabSwitch } from "../labSwitch";
import type { TaskDesk } from "../tasks/desk";
import type { TodoDesk } from "./desk";

export const TODOS_KEY = "Shift+Alt+D";

export interface TodosParts {
  view: RefObject<EditorView>;
  /** The file in front as of this instant, and as of this render. */
  active: RefObject<string | null>;
  path: string | null;
  /** The file in front, when it is one on disk with its text open. */
  front: string | null;
  /** The folder, or the Editor's own storage, is taken back. */
  taken: boolean;
  /** Another panel is open over the text. */
  other: boolean;
  tabs: RefObject<readonly { path: string; kind: string; dirty?: boolean; draft?: unknown }[]>;
  stateOf(path: string): EditorState | undefined;
  crlf(path: string): boolean;
  open(path: string, at?: { line: number }): Promise<unknown>;
  onShow(): void;
  tasks(): TaskDesk | null;
}
export interface CodeTodos {
  /** Set while the switch is on, once it has loaded. */
  desk: TodoDesk | null;
  saved(path: string, before: Text | null, after: Text): void;
  moved(from: string, to: string): void;
}

export function useTodos(parts: TodosParts): CodeTodos {
  const lab = useLabSwitch("labsCodeTodos"), on = lab && !parts.taken, front = parts.front && !maySecret(parts.front) ? parts.front : null;
  const desk = useRef<TodoDesk | null>(null), now = useRef({ ...parts, front }), [shown, setShown] = useState<TodoDesk | null>(null);
  now.current = { ...parts, front };
  useEffect(() => {
    if (!on) return;
    let live = true;
    void import("./desk").then(({ TodoDesk }) => {
      if (!live) return;
      const texts = () => (now.current.tabs.current ?? []).filter((t) => t.kind === "text" && !t.draft);
      desk.current = new TodoDesk({
        view: () => now.current.view.current, front: () => now.current.front, settled: () => now.current.active.current === now.current.path,
        docOf: (path) => (texts().some((t) => t.path === path) ? now.current.stateOf(path)?.doc : undefined), paths: () => texts().map((t) => t.path),
        unsaved: (path) => { const doc = texts().some((t) => t.path === path && t.dirty) ? now.current.stateOf(path)?.doc : undefined; return doc && (now.current.crlf(path) ? doc.toJSON().join("\r\n") : doc.toString()); },
        open: (path, line) => now.current.open(path, line ? { line } : undefined), makeRoom: () => now.current.onShow(), tasks: () => now.current.tasks(),
      });
      setShown(desk.current);
      desk.current.frontChanged();
    }, () => { /* the next flip of the switch tries again */ });
    return () => { live = false; desk.current?.stop(); desk.current = null; setShown(null); };
  }, [on]);

  // Before the paint, so a file comes to the front with its marks in place. A buffer put aside while the switch was on loses its marks as it comes back.
  useLayoutEffect(() => {
    if (desk.current) { desk.current.frontChanged(); return; }
    const v = parts.view.current;
    if (v?.dom.querySelector(".cm-todo")) void import("./todosField").then((f) => { if (!desk.current && parts.view.current === v) f.showTodos(v, null, null); });
  }, [front, parts.view]);
  useEffect(() => { if (parts.other) desk.current?.closeList(); }, [parts.other]);
  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => {
      if (e.code !== "KeyD" || !e.shiftKey || !e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.defaultPrevented || e.isComposing || document.querySelector(".mini-dialog")) return;
      e.preventDefault();
      e.stopPropagation();
      desk.current?.openList();
    };
    // Ahead of the code's own keys: on a Mac, Option and D would type a letter.
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [shown]);

  const saved = useCallback((path: string, before: Text | null, after: Text) => { desk.current?.saved(path, before, after); }, []), moved = useCallback((from: string, to: string) => { desk.current?.moved(from, to); }, []);
  return useMemo(() => ({ desk: shown, saved, moved }), [shown, saved, moved]);
}
