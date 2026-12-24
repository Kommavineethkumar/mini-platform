// The Undo of what was just done here (undoLast.ts), in two places: the button on the line that says it happened, and
// ⌘Z or Ctrl+Z while no text is being typed.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api, explain } from "./api";
import { afterUndo, holdChange, lastChange, takeBack, undoneWords, type Change, type HeldChange, type UndoSteps } from "./undoLast";

/** The button's label; the shell sends it back as `toast.action`. */
export const UNDO = "Undo";

const steps: UndoSteps = { restore: api.restoreTrash, move: api.move, rename: api.rename };

export interface UndoHost {
  workspace: string | undefined;
  available: () => boolean;
  /** One change at a time, with the current workspace held to; the same one every file action uses. */
  run: (work: (current: () => boolean) => Promise<void>) => Promise<void>;
  /** The item at `from` is at `to` now, even when only part of the way back worked: the view moves with it. */
  moved: (from: string, to: string) => void;
  /** All of it is back. */
  done: (change: Change, path: string) => void;
}

const typing = (target: EventTarget | null) => target instanceof Element && !!target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])");

export function useUndoLast(host: UndoHost): { did: (change: Change, words: string) => void; /** The button on that line was pressed (`command toast.action`). */ pressed: () => void } {
  const now = useRef(host);
  now.current = host;
  const held = useRef<HeldChange[]>([]);
  // What was done in the workspace being left is not undone from the next one.
  useEffect(() => { held.current = []; }, [host.workspace]);

  const undo = () => {
    const { workspace, available, run } = now.current;
    const last = lastChange(held.current, workspace, Date.now());
    if (!last) return false;
    if (!available()) { mini.ui.toast("Files is still busy with another change. Try Undo again in a moment."); return true; }
    void run(async (current) => {
      const { change } = last;
      let path: string, reached: string | undefined;
      try { path = await takeBack(change, steps, (at) => { reached = at; }); }
      catch (error) {
        held.current = held.current.filter((h) => h !== last);
        throw new Error(`Undo did not finish. ${explain(error)}`);
      } finally {
        if (change.kind !== "trash" && reached !== undefined && current()) now.current.moved(change.to, reached);
      }
      if (!current()) return;
      held.current = afterUndo(held.current, change.from, path);
      mini.ui.toast(undoneWords(change, path));
      now.current.done(change, path);
    });
    return true;
  };
  const latest = useRef(undo);
  latest.current = undo;
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z") return;
      if (typing(event.target) || document.querySelector('[aria-modal="true"]')) return;
      if (latest.current()) event.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  return {
    pressed: () => { if (!latest.current()) mini.ui.toast("There is nothing left to undo here."); },
    did: (change, words) => {
      held.current = holdChange(held.current, change, now.current.workspace, Date.now());
      mini.ui.toast(words, UNDO);
    },
  };
}
