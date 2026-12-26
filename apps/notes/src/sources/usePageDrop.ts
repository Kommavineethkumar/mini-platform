// A Browser tab dropped on the open note (CONTRACT § 5, "Pages dropped on a view"; the tab's menu has the same). The page goes in
// as its own source line, after the paragraph the person was last writing in or at the end, through the same path as typing, so it
// saves, shows as a source and is listed in "Sources in this note" like any other. Mini never sends a private tab.
import { useEffect, useRef } from "preact/hooks";
import { mini, type MiniPages, type PagesAnswer, type TakenPage } from "@mini/sdk";
import { MAX_TEXT, provenanceLine } from "../core";
import { NOTE_FULL } from "../append";
import { insertQuote, quoteAt, undoLanding } from "../seams";
import type { Announce, NotesRefs, Ref } from "../ui/types";

/** The pages as the note keeps them: one source line each. */
export const pageLines = (pages: readonly TakenPage[]): string => pages.map((p) => provenanceLine({ app: "Browser", url: p.url, ...(p.title ? { title: p.title } : {}) })).join("\n\n");

/** Where a page goes for a caret at `at`: after its paragraph, never inside a sentence, and at the end when the caret is in a code block. */
export function afterParagraph(draft: string, at: number): number {
  const fences = draft.slice(0, at).match(/^\s*(?:`{3,}|~{3,})/gm)?.length ?? 0;
  if (fences % 2) return draft.length;
  // On an empty line already: right there.
  if ((at === 0 || draft[at - 1] === "\n") && (at === draft.length || draft[at] === "\n")) return at;
  const end = /\n[ \t]*\n/.exec(draft.slice(at));
  return end ? at + end.index : draft.length;
}

/** Why the open note cannot take a page now, in the words Mini shows, or null when it can. */
export function pageRefusal(s: { trash: boolean; open: boolean; readOnly: boolean; conflict: boolean; locked: boolean; length: number }): string | null {
  if (s.trash) return "This note is in Trash. Restore it, then add the page.";
  if (!s.open) return "Open a note first, then add the page.";
  if (s.readOnly) return "This note is view only, so the page was not added.";
  if (s.conflict) return "This note has two versions. Choose one, then add the page.";
  if (s.locked) return "This note is being deleted, so the page was not added.";
  return s.length > MAX_TEXT ? NOTE_FULL : null;
}

interface PageDropOptions { onInput: (text: string) => void; announce: Announce; quoteCaret: Ref<{ noteId: string; at: number; text: string } | null>; undoLabel: string; /** Any other change with an Undo in a toast is no longer the last one. */ onAdd?: () => void }

/** `undo` is the toast's: it takes the page that was added last back out and says so, or answers false when that is not what is there to undo. `forget`: another change has the toast now. */
export function usePageDrop({ selRef, draftRef, taRef, readOnlyRef, conflictRef, deletingRef }: NotesRefs, kind: "none" | "new" | "note" | "trash", { onInput, announce, quoteCaret, undoLabel, onAdd }: PageDropOptions): { undo: () => boolean; forget: () => void } {
  const landed = useRef<{ noteId: string | null; at: number; inserted: string } | null>(null);
  const take = useRef((_pages: readonly TakenPage[]): PagesAnswer => ({ ok: false, reason: "" }));
  take.current = (pages) => {
    const open = selRef.current, draft = draftRef.current, ta = taRef.current;
    const noteId = open.kind === "note" ? open.id : null;
    const block = pageLines(pages);
    const caret = ta && ta.ownerDocument.activeElement === ta ? ta.selectionEnd : noteId === null ? draft.length : quoteAt(quoteCaret.current, noteId, draft);
    const put = insertQuote(draft, afterParagraph(draft, caret), block);
    const no = pageRefusal({
      trash: open.kind === "trash", open: open.kind !== "none", readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      locked: noteId !== null && deletingRef.current?.id === noteId, length: put.draft.length,
    });
    if (no) return { ok: false, reason: no };
    landed.current = { noteId, at: put.at, inserted: put.inserted };
    onInput(put.draft);
    onAdd?.();
    const said = pages.length > 1 ? `${pages.length} pages added to this note` : "Page added to this note";
    mini.ui.toast(said, undoLabel);
    return { ok: true };
  };
  const api = (mini as { pages?: MiniPages }).pages;
  useEffect(() => api?.onTake(({ pages }) => take.current(pages)), []);
  useEffect(() => { api?.into(kind === "none" ? null : "note"); }, [kind]);
  useEffect(() => () => api?.into(null), []);
  const undo = (): boolean => {
    const l = landed.current, open = selRef.current;
    landed.current = null;
    if (!l || open.kind === "none" || open.kind === "trash" || (l.noteId !== null && (open.kind !== "note" || open.id !== l.noteId))) return false;
    if (readOnlyRef.current || conflictRef.current) return false;
    const next = undoLanding(draftRef.current, { at: l.at, inserted: l.inserted, replaced: "" });
    if (next === null) { mini.ui.toast("The note changed since, so the page was left in it."); return true; }
    onInput(next);
    announce("Took the page back out of the note.");
    return true;
  };
  return { undo, forget: () => { landed.current = null; } };
}
