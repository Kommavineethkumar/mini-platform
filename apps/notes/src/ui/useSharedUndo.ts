// Undo and redo in the text box of a shared note, once someone else's edit went into it (editLog.ts). Until then, and in
// the notes of this device, the box's own undo is left alone.
import { useEffect, useRef } from "preact/hooks";
import { EditLog, changedAt } from "../editLog";
import { keepInView } from "../placeView";
import type { Announce, NotesRefs, Ref, Sel } from "./types";

const noteKey = (sel: Sel): string => ("id" in sel ? `${sel.kind}:${sel.id}` : sel.kind);

export function useSharedUndo(
  { selRef, taRef, draftRef, readOnlyRef, conflictRef }: NotesRefs,
  { rootRef, composing, onInput, announce }: { rootRef: Ref<HTMLElement | null>; composing: () => boolean; onInput: (text: string) => void; announce: Announce },
) {
  const log = useRef<EditLog>();
  log.current ??= new EditLog();
  const l = log.current;
  const undoing = useRef(false);
  const run = useRef((_redo: boolean) => {});
  run.current = (redo) => {
    const now = draftRef.current, r = redo ? l.redo(now) : l.undo(now);
    if (!r.ok) { if (r.why === "changed") announce("That edit can't be taken back: someone changed the same words."); return; }
    undoing.current = true;
    const ta = taRef.current;
    if (ta) { const at = changedAt(now, r.text); ta.value = r.text; ta.setSelectionRange(at, at); keepInView(ta, at); }
    try { onInput(r.text); } finally { undoing.current = false; }
  };
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const ours = (e: Event) => {
      l.at(noteKey(selRef.current), draftRef.current);
      return l.on && e.target === taRef.current && !e.defaultPrevented && !readOnlyRef.current && !composing() && !conflictRef.current;
    };
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!(e.metaKey || e.ctrlKey) || e.altKey || (k !== "z" && !(k === "y" && e.ctrlKey && !e.metaKey)) || !ours(e)) return;
      e.preventDefault();
      run.current(k === "y" || e.shiftKey);
    };
    // The Edit menu's Undo and Redo arrive as an input about to happen.
    const onBefore = (e: InputEvent) => {
      if ((e.inputType !== "historyUndo" && e.inputType !== "historyRedo") || !ours(e)) return;
      e.preventDefault();
      run.current(e.inputType === "historyRedo");
    };
    root.addEventListener("keydown", onKey);
    root.addEventListener("beforeinput", onBefore);
    return () => { root.removeEventListener("keydown", onKey); root.removeEventListener("beforeinput", onBefore); };
  }, []);
  return {
    /** My edit of the open note, as it happens. */
    typed(before: string, after: string) { if (!undoing.current) { l.at(noteKey(selRef.current), before); l.typed(before, after, Date.now()); } },
    /** Someone else's edit goes into the text box now. */
    joined() { l.at(noteKey(selRef.current), draftRef.current); l.on = true; },
  };
}
