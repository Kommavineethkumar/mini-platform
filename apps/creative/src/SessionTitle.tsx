// The session's title at the top of the screen: renamed in place by people who can write, with a quiet word beside it
// while a change is being saved or could not be saved. Nothing shows beside the title when all is saved.
import type { ComponentChildren } from "preact";
import { cut } from "./cut";
import type { MutableRef } from "preact/hooks";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { LIMITS } from "./model";

/** What the word beside the title says, or null for nothing at all. */
export type SaveState = "saving" | "saved" | "failed" | "offline" | null;
export const SAVE_WORDS: Record<Exclude<SaveState, null>, string> = { saving: "Saving…", saved: "Saved", failed: "Not saved", offline: "Not saved" };
const SAVE_HINTS: Record<Exclude<SaveState, null>, string> = {
  saving: "Your change is on its way",
  saved: "Your change is saved",
  failed: "A change could not be saved. The message below the title says more.",
  offline: "You are offline. Changes are kept on this device and sent when you are back online.",
};
/** A write that settles sooner than this never shows "Saving…", so votes and quick edits stay quiet. */
export const SAVING_AFTER_MS = 400;
/** How long "Saved" stays after a "Saving…" that was shown. */
export const SAVED_FOR_MS = 1500;

/** The word to show: a failure first, then offline with something waiting, then a slow save, then a just-finished one. */
export function saveStateOf(s: { busy: boolean; slow: boolean; failed: boolean; offline: boolean; waiting: boolean; justSaved: boolean }): SaveState {
  if (s.failed) return "failed";
  if (s.offline && (s.busy || s.waiting)) return "offline";
  if (s.busy && s.slow) return "saving";
  if (s.justSaved && !s.busy) return "saved";
  return null;
}

/**
 * Follows the session's own writes: `track` wraps each one. `offline` is the room's status and `waiting` whether the
 * room still shows a write of this person's as pending.
 */
export function useSaveState(offline: boolean, waiting: boolean): { state: SaveState; track: <T>(p: Promise<T>) => Promise<T> } {
  const [busy, setBusy] = useState(0);
  const [slow, setSlow] = useState(false);
  const [failed, setFailed] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const count = useRef(0);
  const track = useCallback(<T,>(p: Promise<T>): Promise<T> => {
    count.current++;
    setBusy(count.current);
    p.then(() => setFailed(false), () => setFailed(true)).finally(() => { count.current--; setBusy(count.current); });
    return p;
  }, []);
  const active = busy > 0;
  const shown = useRef(false);
  shown.current = slow;
  useEffect(() => {
    if (active) {
      setJustSaved(false);
      const t = setTimeout(() => setSlow(true), SAVING_AFTER_MS);
      return () => clearTimeout(t);
    }
    // "Saved" follows only a "Saving…" that was on screen.
    if (shown.current) { setSlow(false); setJustSaved(true); }
    return undefined;
  }, [active]);
  useEffect(() => {
    if (!justSaved) return;
    const t = setTimeout(() => setJustSaved(false), SAVED_FOR_MS);
    return () => clearTimeout(t);
  }, [justSaved]);
  return { state: saveStateOf({ busy: active, slow, failed, offline, waiting, justSaved: justSaved && !failed }), track };
}

/** A title being changed: the words so far, and the title they started from. */
export interface TitleDraft { base: string; text: string }

/** The field a session's title is changed in, at the top of the session and on its row in the list: Enter or Save keeps it, Escape
 *  or Cancel does not. Saving waits while someone else's new title has not been looked at. */
export function TitleForm({ draft, title, input, locked = false, onInput, onSave, onCancel, children }: {
  draft: TitleDraft; /** The title as it is now. */ title: string; input: MutableRef<HTMLInputElement | null>; /** The person may only look by now. */ locked?: boolean;
  onInput: (text: string) => void; onSave: () => void; onCancel: () => void; children?: ComponentChildren;
}) {
  const changed = draft.base !== title;
  return (
    <form class="title-edit" onSubmit={(e) => { e.preventDefault(); onSave(); }}>
      {children}
      <input
        ref={input} class="inp title-input" aria-label="Session title" value={draft.text} maxLength={LIMITS.title}
        onInput={(e) => onInput(cut((e.currentTarget as HTMLInputElement).value, LIMITS.title))}
        onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); onCancel(); } }}
      />
      <Button size="sm" kind="primary" type="submit" disabled={locked || changed || draft.text.trim() === ""}>Save</Button>
      <Button size="sm" onClick={onCancel}>Cancel</Button>
      {locked ? <p class="title-changed" role="alert">You can only look at this session now, so its title stays. Copy yours if you need it.</p> : changed && <p class="title-changed" role="alert">The title changed to {title}. Copy your draft before cancelling.</p>}
    </form>
  );
}

/** From here on a title may be cut short at the top of a narrow pane, so there is a way to read it whole. */
const LONG_TITLE = 28;

interface TitleProps {
  title: string;
  /** Renames the session; absent for people who cannot write. `base` is the title the edit started from. */
  rename?: (text: string, base: string) => Promise<unknown>;
  /** A rename that failed: the draft comes back, and the session says why. */
  onError: (e: unknown) => void;
  save: SaveState;
}

export function SessionTitle({ title, rename, onError, save }: TitleProps) {
  const [draft, setDraft] = useState<TitleDraft | null>(null);
  /** Someone who can only look pressed a long title to read it whole. */
  const [whole, setWhole] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  // Focus follows the edit: into the field when it opens, back to the title when it closes.
  const moved = useRef(false);
  const editing = draft !== null && (!!rename || draft.text !== draft.base);
  const refusedFrom = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const from = refusedFrom.current;
    refusedFrom.current = null;
    const to = input.current, doc = to?.ownerDocument;
    if (!editing || !from || !to?.isConnected || doc !== from.ownerDocument || !doc.hasFocus() ||
        (doc.activeElement !== doc.body && doc.activeElement !== from)) return;
    moved.current = false;
    to.focus();
    to.setSelectionRange(to.value.length, to.value.length);
  }, [editing]);
  useEffect(() => {
    if (!moved.current) return;
    if (editing) { input.current?.focus(); input.current?.select(); }
    else { moved.current = false; button.current?.focus(); }
  }, [editing]);
  const editIntent = useRef(0);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  // Someone else renamed the session while this edit was open: the draft is kept, and saving it waits for a look.
  const changed = draft !== null && draft.base !== title;
  const begin = () => { if (!rename) return; editIntent.current++; moved.current = true; setDraft({ base: title, text: title }); };
  const cancel = () => { editIntent.current++; moved.current = true; setDraft(null); };
  const save_ = () => {
    if (!draft || changed || !rename) return;
    const text = draft.text.trim();
    moved.current = true;
    setDraft(null);
    if (text === "" || text === draft.base) return;
    const base = draft.base, intent = ++editIntent.current;
    rename(text, base).catch((e: unknown) => {
      // An older write's failure must not replace (or reopen) a newer title edit.
      if (!alive.current || editIntent.current !== intent) return;
      // A refusal replaces the title button. Only the button that still owns focus passes it to the returned draft.
      const from = button.current;
      if (from?.isConnected && from.ownerDocument.hasFocus() && from.ownerDocument.activeElement === from) {
        refusedFrom.current = from;
      }
      // Not confirmed: the person's words come back, against the title they started from.
      setDraft({ base, text });
      onError(e);
    });
  };
  const word = save ? <span class="save-state" data-state={save} title={SAVE_HINTS[save]}>{SAVE_WORDS[save]}</span> : null;

  // Someone who may only look by now has nothing to save here, unless they had typed a title.
  if (draft && editing) {
    // The screen keeps its one heading while the title is being edited, for people who move by headings.
    return (
      <TitleForm draft={draft} title={title} input={input} locked={!rename} onInput={(text) => setDraft({ ...draft, text })} onSave={save_} onCancel={cancel}>
        <h1 class="sr-only">{draft.base}</h1>
      </TitleForm>
    );
  }
  return (
    <div class="title-line">
      <h1 tabIndex={-1}>
        {rename ? (
          <button
            ref={button} type="button" class="title-button" title={title.length > LONG_TITLE ? `${title}\nRename (F2)` : "Rename (F2)"} aria-keyshortcuts="F2"
            onClick={begin} onKeyDown={(e) => { if (e.key === "F2") { e.preventDefault(); begin(); } }}
          >{title}</button>
        ) : title.length > LONG_TITLE ? (
          <button type="button" class={`title-button title-read${whole ? " whole" : ""}`} title={title} aria-expanded={whole} onClick={() => setWhole(!whole)}>{title}</button>
        ) : title}
      </h1>
      <span class="save-word" role="status">{word}</span>
    </div>
  );
}
