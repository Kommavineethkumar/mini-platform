// Living seams (labs; src/seams.ts): the wiring between the open note and the shell's seams, moved out of App.tsx.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { SEAM_TAKE_MAX } from "@mini/types/seam";
import { createLandings, createSources, insertQuote, landedEdit, landSeams, parseSeamQuote, placeSeams, quoteAt, quoteBlock, notesCite, SEAM_CITE, SEAM_QUOTE, SEAM_SOURCE, SEAM_UNDO, SEAM_UPDATE, seamQuoteRefusal, seamUndoRefusal, sourceChangedSeam, sourceSeams, swapLanding, undoLanding } from "../seams";
import { titleOf } from "../core";
import type { Announce, NotesRefs, Ref } from "../ui/types";

type Sources = Ref<ReturnType<typeof createSources>>;

/** A copy or drag out of the open note: where it came from, and the passage followed through later edits. */
export function useSeamSources({ shownSel, taRef }: Pick<NotesRefs, "shownSel" | "taRef">): Sources {
  // Living seams (labs): a copy or drag from here names the note it came from (its id only), so the seam can bring you back.
  useEffect(() => placeSeams(() => (shownSel.current.kind === "note" ? shownSel.current.id : null)), []);
  // Living seams, a living source (labs; src/seams.ts): a passage copied or dragged out of the note being written is
  // followed through this pane's edits, in memory only; the first time it reads differently, Notes says so by its token,
  // and the seam's "Take the change" asks for it as it reads now. A cut leaves nothing to follow.
  const sources = useRef(createSources((token) => sourceChangedSeam(token)));
  useEffect(() => sourceSeams((how) => {
    const ta = taRef.current;
    const open = shownSel.current;
    if (how === "cut" || !ta || open.kind !== "note" || ta.ownerDocument.activeElement !== ta) return null;
    return sources.current.add(open.id, ta.value, ta.selectionStart, ta.selectionEnd);
  }), []);
  return sources;
}

/** A paste, drop or quote that lands in the open note, and the seam's Undo / "Take the change" for it. */
export function useSeamLandings(
  { selRef, shownSel, draftRef, notesRef, taRef, readOnlyRef, conflictRef, deletingRef, navigation }: NotesRefs,
  { viewScope, onInput, announce, sources }: { viewScope: "notes" | "trash"; onInput: (text: string) => void; announce: Announce; sources: Sources },
) {
  // Living seams, Undo one item (labs; src/seams.ts): a paste or drop that lands in the note being written is kept here,
  // in memory, with a token the shell gets in its place; the person's Undo in the seam's ledger sends the token back and
  // Notes takes it back out, through the same path as typing, while the note is open and the text is as it landed.
  const landings = useRef(createLandings());
  const seamUndoActs = useRef(async (_i: unknown): Promise<{ ok: boolean; reason?: string }> => ({ ok: false }));
  seamUndoActs.current = async (input) => {
    const token = (input as { landing?: unknown } | null | undefined)?.landing;
    const l = landings.current.get(token);
    if (!l || typeof token !== "string") return { ok: false, reason: "Notes no longer knows where that went." };
    const open = selRef.current;
    const no = seamUndoRefusal({
      readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      trash: open.kind === "trash" || (open.kind === "none" && viewScope === "trash"),
      locked: open.kind === "note" && deletingRef.current?.id === open.id,
      openNote: open.kind === "note" ? open.id : null,
    }, l.noteId);
    if (no) return { ok: false, reason: no };
    const next = undoLanding(draftRef.current, l);
    if (next === null) return { ok: false, reason: "It was changed since, so Notes left it as it is." };
    landings.current.drop(token);
    draftRef.current = next;
    onInput(next);
    announce("Took it back out of the note.");
    return { ok: true };
  };
  // Take the change into what landed here: swap it for the passage as it reads where it came from, through the same path
  // as typing, only while the note is open in this pane and what landed is still as it landed. Undo afterwards puts back
  // what the first paste replaced.
  const seamUpdateActs = useRef(async (_i: unknown): Promise<{ ok: boolean; reason?: string }> => ({ ok: false }));
  seamUpdateActs.current = async (input) => {
    const { landing: token, text } = (input ?? {}) as { landing?: unknown; text?: unknown };
    const l = landings.current.get(token);
    if (!l || typeof token !== "string") return { ok: false, reason: "Notes no longer knows where that went." };
    if (typeof text !== "string" || !text.trim() || text.length > SEAM_TAKE_MAX) return { ok: false, reason: "Notes could not take that change." };
    const open = selRef.current;
    const no = seamUndoRefusal({
      readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      trash: open.kind === "trash" || (open.kind === "none" && viewScope === "trash"),
      locked: open.kind === "note" && deletingRef.current?.id === open.id,
      openNote: open.kind === "note" ? open.id : null,
    }, l.noteId);
    if (no) return { ok: false, reason: no };
    const next = swapLanding(draftRef.current, l, text);
    if (next === null) return { ok: false, reason: "It was changed since, so Notes left it as it is." };
    l.at = next.at; l.inserted = text;
    draftRef.current = next.draft;
    onInput(next.draft);
    announce("Took the change into the note.");
    return { ok: true };
  };
  // Quote the selection (labs; src/seams.ts): the person pressed "Quote into Notes" on the Lasso card beside text selected
  // in the pane next to this one. The quote goes where they were writing in the note open here (or at its end), with its
  // source under it, through the same path as typing, and the landing token lets the seam's ledger take it back out.
  const quoteCaret = useRef<{ noteId: string; at: number; text: string } | null>(null);
  const seamQuoteActs = useRef(async (_i: unknown): Promise<{ ok: boolean; reason?: string; landing?: string }> => ({ ok: false }));
  seamQuoteActs.current = async (input) => {
    const q = parseSeamQuote(input);
    if (!q) return { ok: false, reason: "Notes could not read that quote." };
    const open = selRef.current;
    const no = seamQuoteRefusal({
      readOnly: readOnlyRef.current, conflict: !!conflictRef.current,
      trash: open.kind === "trash" || (open.kind === "none" && viewScope === "trash"),
      locked: open.kind === "note" && deletingRef.current?.id === open.id,
      openNote: open.kind === "note" ? open.id : null,
    });
    if (no || open.kind !== "note") return { ok: false, reason: no ?? "Open a note in that pane, then quote into it." };
    const draft = draftRef.current;
    const ta = taRef.current;
    const at = ta && document.activeElement === ta ? ta.selectionEnd : quoteAt(quoteCaret.current, open.id, draft);
    const put = insertQuote(draft, at, quoteBlock(q));
    draftRef.current = put.draft;
    onInput(put.draft);
    const landing = landings.current.add({ noteId: open.id, at: put.at, inserted: put.inserted, replaced: "" });
    return { ok: true, landing };
  };
  useEffect(() => {
    const offQuote = mini.handle(SEAM_QUOTE, (input: unknown) => seamQuoteActs.current(input));
    const offLand = landSeams((e) => {
      const ta = taRef.current;
      const open = selRef.current;
      if (!ta || e.target !== ta || open.kind !== "note" || readOnlyRef.current) return null;
      const noteId = open.id, before = ta.value, nav = navigation.current;
      return () => {
        // If more than one edit or a note change intervened, the diff is not a safe Undo for this landing.
        if (taRef.current !== ta || !ta.isConnected || selRef.current !== open || navigation.current !== nav + 1) return null;
        const edit = landedEdit(before, ta.value);
        return edit ? landings.current.add({ noteId, ...edit }) : null;
      };
    });
    const offUndo = mini.handle(SEAM_UNDO, (input: unknown) => seamUndoActs.current(input));
    // A living source: the passage as it reads now, only on the person's "Take the change" in the seam's ledger.
    const offSource = mini.handle(SEAM_SOURCE, (input: unknown) => {
      const open = shownSel.current;
      if (open.kind === "note") sources.current.seen(open.id, draftRef.current);
      return sources.current.take((input as { source?: unknown } | null | undefined)?.source);
    });
    const offUpdate = mini.handle(SEAM_UPDATE, (input: unknown) => seamUpdateActs.current(input));
    // A quote's source (round seventy-four): the shell asks only on the person's press of "Quote into ...", for the note a
    // selection here named; Notes answers that note's title (the open note as it reads now) and opens nothing.
    const offCite = mini.handle(SEAM_CITE, (input: unknown) => notesCite(input, (id) => {
      const open = shownSel.current;
      if (open.kind === "note" && open.id === id) return titleOf(draftRef.current);
      return notesRef.current?.find((n) => n.id === id)?.title ?? null;
    }));
    return () => { offQuote(); offLand(); offUndo(); offSource(); offUpdate(); offCite(); };
  }, []);
  /** Where the person was last writing in the open note (kept on blur), for a quote that arrives while the note is not focused. */
  return { quoteCaret };
}
