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
//
// Round sixty-three, Not it on typed "Open again" rows (state/recallTypedThingNotIt.ts): the same Not it, and Delete at the
// end of the field, on a "Things I had" row hides that thing for the rest of this palette's search. Nothing is kept on this
// device for it. Then one line names what the sketch the same words open will offer with those things hidden ("Not that
// one? Take “budget” out of the name and 2 more things fit."); its button only opens the sketch, which starts with those
// things hidden and shows the same offer. The clue changes only on the person's press there, with Put it back.
//
// Round sixty-five: that Not it is now also kept on this device by the thing's fingerprint (state/recallThingNotIt.ts), the
// way a layout's is, so the thing ranks lower in later searches, never left out.
//
// Take back (state/recallTakeBack.ts): a row said Not it in an earlier search says so, and its detail has Take back beside
// Not it. The press takes that mark off this device, so the row ranks as before; nothing else changes.
//
// Round sixty-nine, Undo on the typed rows (round sixty-seven's "not built"): the clue form and the sketch have had Undo
// right after a Not it or a Take back, but the palette's typed rows did not, so a Not it pressed by mistake there (Delete
// at the end of the field is one key away) left its mark until the next search's Take back. Now the line that says it was
// noted, or taken back, has Undo while this palette stays open: after Not it the row shows again in this search and its
// mark is as it was before the press; after Take back the mark is back. Held in memory only, on the person's press; the
// floating palette reads the marks from storage first. Nothing opens, is restored, fetched or sent.
import { signal } from "@preact/signals";
import { Button } from "@mini/kit";
import { layoutNotItMark, noteNotIt, noteThingNotIt, notItMarks, recallAppName, recallRecord, rereadRecall, setLayoutNotItMark, setThingNotItMark, thingNotItMark } from "../state/layoutRecallStore";
import { TAKE_BACK, takeBackLabel, takenBackLine, undoHint, undoLabel, undoLine, type NotItChange } from "../state/recallTakeBack";
import { TYPED_NOT_IT_SAID, typedNotItLine, typedNotItLoosening } from "../state/recallTypedNotIt";
import { TYPED_THING_NOT_IT_SAID, typedThingNotItLine, typedThingNotItLoosening } from "../state/recallTypedThingNotIt";
import { recallRowForget } from "./recallCommands";

/** Layouts said Not it on a typed row in this palette, and the words they were said under. Reset each time the palette opens. */
export const recallHiddenHere = signal<{ sigs: ReadonlySet<string>; query: string }>({ sigs: new Set(), query: "" });
/** Things said Not it on a typed "Open again" row in this palette (by the sketch's key), and the words they were said under. */
export const recallThingsHiddenHere = signal<{ keys: ReadonlySet<string>; query: string }>({ keys: new Set(), query: "" });
/** A fresh search: nothing hidden. */
export const resetRecallNotIt = (): void => {
  recallHiddenHere.value = { sigs: new Set(), query: "" };
  recallThingsHiddenHere.value = { keys: new Set(), query: "" };
};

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

/** One Not it or Take back pressed on a typed row, held only by that palette so its Undo can set the mark back. */
export interface PaletteNotItChange extends NotItChange {
  /** A typed "Bring back this layout" row (`key` is the layout's sig) or an "Open again" row (`key` is the sketch's key). */
  kind: "layout" | "thing";
}
/** What a press on a typed row says, and what its Undo would set back. */
export interface PaletteNotItSaid {
  line: string;
  change: PaletteNotItChange;
}

/** The person's Not it on a typed row: marked on this device and hidden for this search. The line to say, with its Undo. */
export function notItFromPalette(t: { sig: string; name: string }, query: string): PaletteNotItSaid {
  const before = layoutNotItMark(t.sig);
  noteNotIt(t.sig);
  const cur = recallHiddenHere.peek();
  recallHiddenHere.value = { sigs: new Set([...cur.sigs, t.sig]), query };
  return { line: TYPED_NOT_IT_SAID, change: { kind: "layout", key: t.sig, name: t.name, said: "noted", ...(before ? { before } : {}) } };
}

/** The person's Take back on a typed layout row said Not it before: the mark comes off this device. The line to say, or null. */
export function takeBackFromPalette(t: { sig: string; name: string }): PaletteNotItSaid | null {
  const before = layoutNotItMark(t.sig);
  if (!before) return null;
  setLayoutNotItMark(t.sig, undefined);
  return { line: takenBackLine(t.name), change: { kind: "layout", key: t.sig, name: t.name, said: "taken back", before } };
}
/** The same for a typed "Open again" row, by the sketch's key. */
export function takeBackThingFromPalette(t: { key: string; name: string }): PaletteNotItSaid | null {
  const before = thingNotItMark(t.key);
  if (!before) return null;
  setThingNotItMark(t.key, undefined);
  return { line: takenBackLine(t.name), change: { kind: "thing", key: t.key, name: t.name, said: "taken back", before } };
}

/**
 * Undo on the palette's last Not it or Take back, on the person's press: the mark is set back to what it was before that
 * press, and after a Not it the row shows again in this search. `floating`: the floating palette reads the marks first, so
 * it never writes over marks another window kept meanwhile. The line to say.
 */
export function undoNotItFromPalette(c: PaletteNotItChange, floating: boolean, now = Date.now()): string {
  if (floating) rereadRecall(now);
  if (c.kind === "layout") setLayoutNotItMark(c.key, c.before, now);
  else setThingNotItMark(c.key, c.before, now);
  if (c.said === "noted") {
    if (c.kind === "layout") {
      const cur = recallHiddenHere.peek();
      recallHiddenHere.value = { sigs: new Set([...cur.sigs].filter((s) => s !== c.key)), query: cur.query };
    } else {
      const cur = recallThingsHiddenHere.peek();
      recallThingsHiddenHere.value = { keys: new Set([...cur.keys].filter((k) => k !== c.key)), query: cur.query };
    }
  }
  return undoLine(c);
}

/** What the last Not it or Take back on a typed row did, with Undo while the palette is open. */
export function RecallNotItSaidLine({ text, change, onUndo }: { text: string; change: PaletteNotItChange; onUndo: () => void }) {
  return (
    <div class="pal-extra-actions pal-recall-forgot pal-recall-notit-said">
      <span class="muted">{`${text} ${undoHint(change)}`}</span>
      <Button size="sm" kind="ghost" onClick={onUndo} label={undoLabel(change)}>Undo</Button>
    </div>
  );
}

/** Take back, beside Not it, on a row said Not it in an earlier search. */
function TakeBack({ name, onTakeBack }: { name: string; onTakeBack?: () => void }) {
  if (!onTakeBack) return null;
  return <Button size="sm" kind="ghost" onClick={onTakeBack} label={takeBackLabel(name)}>{TAKE_BACK}</Button>;
}

/** The selected row's Not it, in its detail, with Take back when it was said Not it before. */
export function RecallNotItButton({ target, onNotIt, onTakeBack }: { target: { sig: string; name: string }; onNotIt: () => void; onTakeBack?: () => void }) {
  const marked = !!layoutNotItMark(target.sig);
  return (
    <div class="rcl-loosen pal-recall-forget pal-recall-notit">
      <Button size="sm" onClick={onNotIt} label={`Not it: ${target.name}`} title="Not it (Delete at the end of the field)">Not it</Button>
      {marked && <TakeBack name={target.name} onTakeBack={onTakeBack} />}
      <span class="muted">{marked ? "You said Not it before, so it ranks lower. Take back lets it rank as before." : "Hides it for this search. It ranks lower next time."}</span>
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

/** The person's Not it on a typed "Open again" row: marked on this device (ranks lower next time) and hidden for this search. The line to say, with its Undo. */
export function thingNotItFromPalette(t: { key: string; name: string }, query: string): PaletteNotItSaid {
  const before = thingNotItMark(t.key);
  noteThingNotIt(t.key);
  const cur = recallThingsHiddenHere.peek();
  recallThingsHiddenHere.value = { keys: new Set([...cur.keys, t.key]), query };
  return { line: TYPED_THING_NOT_IT_SAID, change: { kind: "thing", key: t.key, name: t.name, said: "noted", ...(before ? { before } : {}) } };
}

/** The selected "Open again" row's Not it, in its detail, with Take back when it was said Not it before. */
export function RecallThingNotItButton({ target, onNotIt, onTakeBack }: { target: { key: string; name: string }; onNotIt: () => void; onTakeBack?: () => void }) {
  const marked = !!thingNotItMark(target.key);
  return (
    <div class="rcl-loosen pal-recall-forget pal-recall-notit">
      <Button size="sm" onClick={onNotIt} label={`Not it: ${target.name}`} title="Not it (Delete at the end of the field)">Not it</Button>
      {marked && <TakeBack name={target.name} onTakeBack={onTakeBack} />}
      <span class="muted">{marked ? "You said Not it before, so it ranks lower. Take back lets it rank as before." : "Hides it for this search. It ranks lower next time."}</span>
    </div>
  );
}

/**
 * After Not it on a typed "Open again" row, while the words are the ones it was said under: what the sketch will offer to
 * loosen. The button only opens the sketch; nothing changes here.
 */
export function RecallThingNotItOffer({ query, onOpen }: { query: string; onOpen: () => void }) {
  const here = recallThingsHiddenHere.value;
  if (!here.keys.size || here.query !== query) return null;
  const now = Date.now();
  const l = typedThingNotItLoosening(recallRecord(now), query, now, { hidden: here.keys, appName: recallAppName });
  if (!l) return null;
  return (
    <div class="pal-extra-actions pal-recall-notit-offer pal-recall-thing-notit-offer">
      <span class="muted">{typedThingNotItLine(l)}</span>
      <Button size="sm" kind="ghost" onClick={onOpen} label={`Open the sketch to loosen “${l.name}”`}>Loosen it in the sketch…</Button>
    </div>
  );
}
