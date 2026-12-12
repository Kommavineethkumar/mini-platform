// Half-remembered, Not it on the palette's typed "Layouts I had" rows (labs.recall; docs/design/mini-vision/command.html#recall:
// "Not it loosens your weakest clue instead of starting over"). The clue form has had Not it since round five; the rows
// people meet first, "Bring back this layout" under a typed search, had none (round fifty-seven's "not built").
//
// Now the selected row's detail has Not it, and Delete does the same when the caret is at the end of the field (where
// Delete would edit nothing). It hides that layout for the rest of this palette's search and keeps the same mark the clue
// form keeps on this device, so it ranks lower next time. Then one line names what the clue form will offer for the same
// words with the same layouts hidden (state/recallTypedNotIt.ts): "Not that one? Make “today” a maybe and 2 more layouts
// fit." Its button only opens the form, which opens with those layouts still hidden and shows the same offer; the clue
// changes only on the person's press there, with Put it back. Nothing is restored, opened, fetched or sent.
import { signal } from "@preact/signals";
import { Button } from "@mini/kit";
import { noteNotIt, notItMarks, recallAppName, recallRecord } from "../state/layoutRecallStore";
import { TYPED_NOT_IT_SAID, typedNotItLine, typedNotItLoosening } from "../state/recallTypedNotIt";
import { recallRowForget } from "./recallCommands";

/** Layouts said Not it on a typed row in this palette, and the words they were said under. Reset each time the palette opens. */
export const recallHiddenHere = signal<{ sigs: ReadonlySet<string>; query: string }>({ sigs: new Set(), query: "" });
/** A fresh search: nothing hidden. */
export const resetRecallNotIt = (): void => { recallHiddenHere.value = { sigs: new Set(), query: "" }; };

/** The layout a palette row would say Not it to: only a typed "Bring back this layout" row. */
export function recallRowNotIt(it: { id: string; data?: unknown } | undefined): { sig: string; name: string } | null {
  const f = recallRowForget(it);
  return f?.kind === "layout" ? { sig: f.sig, name: f.name } : null;
}

/** Delete with nothing held and the caret at the end of the field with nothing selected: there it would edit nothing. */
export function isRecallNotItKey(e: Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey">, field: Pick<HTMLInputElement, "value" | "selectionStart" | "selectionEnd"> | null): boolean {
  if (e.key !== "Delete" || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey || !field) return false;
  const end = field.value.length;
  return field.selectionStart === end && field.selectionEnd === end;
}

/** The person's Not it on a typed row: marked on this device and hidden for this search. The line to say. */
export function notItFromPalette(t: { sig: string }, query: string): string {
  noteNotIt(t.sig);
  const cur = recallHiddenHere.peek();
  recallHiddenHere.value = { sigs: new Set([...cur.sigs, t.sig]), query };
  return TYPED_NOT_IT_SAID;
}

/** The selected row's Not it, in its detail. */
export function RecallNotItButton({ target, onNotIt }: { target: { name: string }; onNotIt: () => void }) {
  return (
    <div class="rcl-loosen pal-recall-forget pal-recall-notit">
      <Button size="sm" onClick={onNotIt} label={`Not it: ${target.name}`} title="Not it (Delete at the end of the field)">Not it</Button>
      <span class="muted">Hides it for this search. It ranks lower next time.</span>
    </div>
  );
}

/**
 * After Not it on a typed row, while the words are the ones it was said under: what the clue form will offer to loosen.
 * The button only opens the form; nothing changes here.
 */
export function RecallNotItOffer({ query, onOpen }: { query: string; onOpen: () => void }) {
  const here = recallHiddenHere.value;
  if (!here.sigs.size || here.query !== query) return null;
  const now = Date.now();
  const l = typedNotItLoosening(recallRecord(now), query, now, { hidden: here.sigs, notIt: notItMarks(now), appName: recallAppName });
  if (!l) return null;
  return (
    <div class="pal-extra-actions pal-recall-notit-offer">
      <span class="muted">{typedNotItLine(l)}</span>
      <Button size="sm" kind="ghost" onClick={onOpen} label={`Open the form to loosen “${l.name}”`}>Loosen it in the form…</Button>
    </div>
  );
}
