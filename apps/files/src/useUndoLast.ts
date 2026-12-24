// The Undo of what was just done here (undoLast.ts), in two places: the button on the line that says it happened, and
// ⌘Z or Ctrl+Z while no text is being typed.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api, explain } from "./api";
import { inOneLine } from "./keepfolder/keep";
import { sayWith } from "./usedin/host";
import { afterUndo, holdChange, lastChange, takeAway, takeBack, undoneWords, type Change, type HeldChange, type UndoSteps } from "./undoLast";

/** The button's label; the shell sends it back as `toast.action`. */
export const UNDO = "Undo";

const steps: UndoSteps = { restore: api.restoreTrash, move: api.move, rename: api.rename, trash: api.trashItem };

export interface UndoHost {
  workspace: string | undefined;
  available: () => boolean;
  /** One change at a time, with the current workspace held to; the same one every file action uses. */
  run: (work: (current: () => boolean) => Promise<void>) => Promise<void>;
  /** The item at `from` is at `to` now, even when only part of the way back worked: the view moves with it. */
  moved: (from: string, to: string) => void;
  /** All of a move is taken back: the sentence about what points at it in other apps, when there may be one (usedin/). */
  links?: (from: string, to: string) => Promise<string> | undefined;
  /** A file that was added is in Trash again. */
  gone: (path: string) => void;
  /** The open file has edits that are not saved, so it is not taken away. */
  holdsDraft: (path: string) => boolean;
  /** Files put back from a kept folder are as they were before: these changed on disk, and these are gone again. */
  changed: (back: readonly string[], gone: readonly string[]) => void;
  /** All of it is back. */
  done: (change: Change, path: string) => void;
}

const typing = (target: EventTarget | null) => target instanceof Element && !!target.closest("input, textarea, select, [contenteditable]:not([contenteditable=false])");

export function useUndoLast(host: UndoHost): { /** `words` with an Undo beside them; left out where the view has its own line and Undo. */ did: (change: Change, words?: string, /** One more sentence for that line, when it comes soon. */ more?: Promise<string>) => void; /** The button on that line was pressed (`command toast.action`). */ pressed: () => void } {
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
      if (change.kind === "add") {
        const edited = change.paths.find(now.current.holdsDraft);
        if (edited) throw new Error(`Save or discard your edits to ${edited} first, then undo.`);
        const left = new Set(change.paths);
        try { await takeAway(change.paths, steps, (path) => { left.delete(path); if (current()) now.current.gone(path); }); }
        catch (error) { throw new Error(`Undo did not finish. ${explain(error)}`); }
        // What is still there can be undone once more; what is in Trash is not looked for again.
        finally { held.current = held.current.flatMap((h) => h !== last ? [h] : left.size ? [{ ...h, change: { ...change, paths: [...left] } }] : []); }
        if (!current()) return;
        mini.ui.toast(undoneWords(change, ""));
        now.current.done(change, "");
        return;
      }
      if (change.kind === "putBack") {
        const edited = change.paths.find(now.current.holdsDraft);
        if (edited) throw new Error(`Save or discard your edits to ${edited} first, then undo.`);
        let out: Awaited<ReturnType<typeof api.undoPutBack>>;
        try { out = await api.undoPutBack(change.id); }
        catch (error) { throw new Error(`Undo did not finish. ${explain(error)}`); }
        finally { held.current = held.current.filter((h) => h !== last); }
        if (!current()) return;
        if (typeof out?.text !== "string") throw new Error("Files could not confirm the undo. Check the folder before trying again.");
        mini.ui.toast(inOneLine(out));
        now.current.changed(out.back, out.gone);
        return;
      }
      let path: string, reached: string | undefined, links: Promise<string> | undefined;
      try { path = await takeBack(change, steps, (at) => { reached = at; }); }
      catch (error) {
        held.current = held.current.filter((h) => h !== last);
        throw new Error(`Undo did not finish. ${explain(error)}`);
      } finally {
        if (change.kind !== "trash" && reached !== undefined && current()) { now.current.moved(change.to, reached); links = now.current.links?.(change.to, reached); }
      }
      if (!current()) return;
      held.current = afterUndo(held.current, change.from, path);
      sayWith(undoneWords(change, path), links, (words) => mini.ui.toast(words));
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
    did: (change, words, more) => {
      held.current = holdChange(held.current, change, now.current.workspace, Date.now());
      // Undone by the keyboard before the line was said: then that is the news, and this Undo would take back something else.
      if (words) sayWith(words, more, (all) => { if (!more || held.current.at(-1)?.change === change) mini.ui.toast(all, UNDO); });
    },
  };
}
