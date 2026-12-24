// "Put in the note" from the Agent (answer.ts): once the note is up, the answer goes in where the person was last writing, else at the
// end, the same way typing does, and a toast takes it back. Each answer goes in once: its id is kept on this device, so a window that
// comes back with the same view params adds nothing.
import { useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { NOTE_FULL } from "../append";
import { showSpot } from "../placeView";
import { quoteAt, undoLanding } from "../seams";
import type { Announce, NotesRefs, Ref } from "../ui/types";
import { answerBlock, readAnswer, withAnswer, type Answer } from "./answer";

const SEEN_KEY = "askset.answers.v1", SEEN_MOST = 20;
/** How long the note has to be drawn before the answer is given up on. */
const TRIES = 40, STEP_MS = 25;

interface PutAnswerOptions {
  onInput: (text: string) => void; announce: Announce;
  quoteCaret: Ref<{ noteId: string; at: number; text: string } | null>;
  undoLabel: string;
  /** Other people can open the note. */
  shared: () => boolean;
  /** Any other change with an Undo in a toast is no longer the last one. */
  onAdd: () => void;
}
export interface PutAnswer { /** Puts the answer in these view params into the open note `noteId`, when they carry one. */ put: (noteId: string, params: unknown) => Promise<void>; undo: () => boolean; forget: () => void }

export function usePutAnswer({ selRef, shownSel, draftRef, taRef, previewRef, readOnlyRef, conflictRef, deletingRef }: NotesRefs, { onInput, announce, quoteCaret, undoLabel, shared, onAdd }: PutAnswerOptions): PutAnswer {
  const landed = useRef<{ noteId: string; at: number; inserted: string } | null>(null);
  const here = useRef(new Set<string>());
  const isOpen = (id: string) => selRef.current.kind === "note" && selRef.current.id === id;

  const add = (noteId: string, a: Answer) => {
    const draft = draftRef.current, open = shared();
    const no = readOnlyRef.current ? "This note is view only, so the answer was not added." : conflictRef.current ? "This note has two versions. Choose one, then add the answer."
      : deletingRef.current?.id === noteId ? "This note is being deleted, so the answer was not added." : null;
    if (no) { mini.ui.toastError(no); return; }
    if (draft.includes(a.text)) { mini.ui.toast("This answer is in the note already."); return; }
    const ta = taRef.current, caret = ta && ta.ownerDocument.activeElement === ta ? ta.selectionEnd : quoteAt(quoteCaret.current, noteId, draft);
    const put = withAnswer(draft, caret, answerBlock(a, open));
    if (!put) { mini.ui.toastError(NOTE_FULL); return; }
    landed.current = { noteId, at: put.at, inserted: put.inserted };
    onInput(put.draft);
    onAdd();
    mini.ui.toast(open ? "Answer added. Everyone who can open this note sees it." : "Answer added to the note with its sources", undoLabel);
    const from = put.at + (put.inserted.length - put.inserted.trimStart().length), to = put.at + put.inserted.trimEnd().length;
    setTimeout(() => { if (isOpen(noteId) && draftRef.current === put.draft) {
      showSpot(put.draft, from, from, taRef.current, previewRef.current);
      // The caret waits after it: selected, the next key would replace it.
      if (taRef.current?.value === put.draft) taRef.current.setSelectionRange(to, to);
    } }, 0);
  };
  const latest = useRef(add); latest.current = add;

  const put = async (noteId: string, params: unknown) => {
    const read = readAnswer(params, Date.now());
    if (!read) return;
    if (!read.ok) { mini.ui.toastError(read.reason); return; }
    const { answer } = read;
    if (here.current.has(answer.id)) return;
    here.current.add(answer.id);
    const seen = await Promise.resolve().then(() => mini.kv.get<unknown>(SEEN_KEY)).then((v) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []), () => [] as string[]);
    if (seen.includes(answer.id)) return;
    void Promise.resolve().then(() => mini.kv.set(SEEN_KEY, [...seen, answer.id].slice(-SEEN_MOST))).catch(() => { /* this view still remembers it */ });
    // The note just opened is drawn a moment later, with its own text.
    for (let i = 0; i < TRIES && isOpen(noteId) && !(shownSel.current.kind === "note" && shownSel.current.id === noteId); i++) await new Promise((ok) => setTimeout(ok, STEP_MS));
    if (isOpen(noteId)) latest.current(noteId, answer);
  };
  const undo = (): boolean => {
    const l = landed.current;
    landed.current = null;
    if (!l || !isOpen(l.noteId) || readOnlyRef.current || conflictRef.current) return false;
    const next = undoLanding(draftRef.current, { at: l.at, inserted: l.inserted, replaced: "" });
    if (next === null) { mini.ui.toast("The note changed since, so the answer was left in it."); return true; }
    onInput(next);
    announce("Took the answer back out of the note.");
    return true;
  };
  return { put, undo, forget: () => { landed.current = null; } };
}
