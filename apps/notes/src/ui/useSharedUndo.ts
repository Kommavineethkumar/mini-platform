// Undo and redo in the text box of a note once a text went into the box that was not typed there (editLog.ts): someone else's
// edit, a change made beside the box, another note. Until then the box's own undo is left alone.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { EditLog, changedAt } from "../editLog";
import { boxText } from "../find/matches";
import { stepsKept } from "../insert/textEdit";
import { keepInView } from "../placeView";
import type { Announce, NotesRefs, Ref, Sel } from "./types";

const noteKey = (sel: Sel): string => ("id" in sel ? `${sel.kind}:${sel.id}` : sel.kind);

export function useSharedUndo(
  { selRef, taRef, draftRef, readOnlyRef, conflictRef }: NotesRefs,
  { draft, rootRef, composing, onInput, announce }: { /** The text the box shows. */ draft: string; rootRef: Ref<HTMLElement | null>; composing: () => boolean; onInput: (text: string) => void; announce: Announce },
) {
  const log = useRef<EditLog>();
  log.current ??= new EditLog();
  const l = log.current;
  const undoing = useRef(false);
  /** The text box, what its own history has it hold, and whether that history is no longer of the note in it: it stays so until the box is made anew. */
  const box = useRef<{ ta: HTMLTextAreaElement | null; note: string; text: string; lost: boolean }>({ ta: null, note: "", text: "", lost: false });
  /** The box is taking its own history a step back or forward. */
  const own = useRef<"undo" | "redo" | null>(null);
  /** A word was begun with an input method, and nothing of it is in the log yet. */
  const begun = useRef(false);
  useLayoutEffect(() => {
    const ta = taRef.current, note = noteKey(selRef.current), text = boxText(draft), b = box.current;
    // A box made anew (back from the preview, say) has no history, and mine may have some.
    if (ta !== b.ta) { l.at(note, draftRef.current); box.current = { ta, note, text, lost: l.any }; if (ta) stepsKept(ta, () => { box.current.lost = true; }); return; }
    if (draft !== draftRef.current) return;
    // A new note gets its id with the box and its history as they are.
    if (text !== b.text || (note !== b.note && b.note !== "new")) b.lost = true;
    b.text = text; b.note = note;
  });
  const run = useRef((_redo: boolean) => {});
  run.current = (redo) => {
    const now = draftRef.current, r = redo ? l.redo(now) : l.undo(now);
    if (!r.ok) { if (r.why === "changed") announce("That edit can't be taken back: someone changed the same words."); return; }
    undoing.current = true;
    const ta = taRef.current;
    if (ta) { const at = changedAt(boxText(now), boxText(r.text)); ta.value = r.text; ta.setSelectionRange(at, at); keepInView(ta, at); }
    try { onInput(r.text); } finally { undoing.current = false; }
  };
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const ours = (e: Event) => {
      l.at(noteKey(selRef.current), draftRef.current);
      return box.current.lost && e.target === taRef.current && !e.defaultPrevented && !readOnlyRef.current && !composing() && !conflictRef.current;
    };
    const onKey = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (!(e.metaKey || e.ctrlKey) || e.altKey || (k !== "z" && !(k === "y" && e.ctrlKey && !e.metaKey)) || !ours(e)) return;
      e.preventDefault();
      run.current(k === "y" || e.shiftKey);
    };
    // The Edit menu's Undo and Redo arrive as an input about to happen.
    const onBefore = (e: InputEvent) => {
      own.current = null;
      if (e.inputType !== "historyUndo" && e.inputType !== "historyRedo") return;
      if (!ours(e)) { if (e.target === taRef.current && !e.defaultPrevented) own.current = e.inputType === "historyRedo" ? "redo" : "undo"; return; }
      e.preventDefault();
      run.current(e.inputType === "historyRedo");
    };
    const onWord = () => { begun.current = true; };
    root.addEventListener("keydown", onKey);
    root.addEventListener("compositionstart", onWord);
    root.addEventListener("beforeinput", onBefore);
    return () => { root.removeEventListener("keydown", onKey); root.removeEventListener("beforeinput", onBefore); root.removeEventListener("compositionstart", onWord); };
  }, []);
  return {
    /** My edit of the open note, as it happens. */
    typed(before: string, after: string) {
      const ta = taRef.current, b = box.current, by = own.current;
      own.current = null;
      // One made beside the box is not in it yet.
      if (ta && ta === b.ta) { b.text = boxText(after); if (ta.value !== b.text) b.lost = true; }
      if (undoing.current) return;
      l.at(noteKey(selRef.current), before);
      if (by) l.stepped(before, after, by === "redo", Date.now()); else l.typed(before, after, Date.now(), composing() ? (begun.current ? "begins" : "goes on") : undefined);
      begun.current = false;
    },
    /** Someone else's edit goes into the text box now. */
    joined() { box.current.lost = true; },
    /** The notes of another place are shown from now on. */
    forget() { l.forget(); },
  };
}
