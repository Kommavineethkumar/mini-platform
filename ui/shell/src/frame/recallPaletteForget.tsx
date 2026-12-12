// Half-remembered, Forget from the palette's typed rows (labs.recall; docs/design/mini-vision/command.html#recall: "a
// history of what each pane showed ... To forget: this page's Forget button"). Rounds fifty-one and fifty-three put Forget
// in the clue form and the sketch; the rows people meet first, "Bring back this layout" and "Open again" under a typed
// search, had none. Now the selected row's detail has Forget, and Shift+Delete (the key a browser's address bar uses to
// take one suggestion out) does the same:
// - on a "Layouts I had" row, every kept time of that layout comes off this device, with its "Not it" mark
//   (`forgetRecalledLayout`);
// - on a "Things I had" row whose pane kept a file, site, note or title, that thing comes out of every layout that held it,
//   the layouts keeping only the app there (`forgetRecalledThing`).
// Only on the person's press. A line says what went, with Undo while the palette stays open (held in memory only). The
// floating palette reads the record again first, so it never writes over layouts the main window noted meanwhile, and the
// main window hears the change and does not note a forgotten layout or thing again while it is still on screen
// (state/layoutRecallStore.ts `heedForgetElsewhere`). Nothing opens, is restored, fetched or sent.
import { Button } from "@mini/kit";
import { forgotLine } from "../state/layoutRecall";
import { forgetRecalledLayout, forgetRecalledThing, rereadRecall, unforgetRecalledLayout, unforgetRecalledThing, type ForgottenLayout, type ForgottenThing } from "../state/layoutRecallStore";
import { forgotThingLine } from "../state/recallForgetThing";
import type { RecallRowForget } from "./recallCommands";

/** One Forget pressed in the palette, held only by that palette so its Undo can put it back. */
export type PaletteForgot =
  | { kind: "layout"; name: string; f: ForgottenLayout; line: string }
  | { kind: "thing"; name: string; f: ForgottenThing; line: string };

/** Is this press the palette's Forget key: Shift+Delete, with nothing else held (Shift+Backspace still edits the field). */
export const isRecallForgetKey = (e: Pick<KeyboardEvent, "key" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey">): boolean =>
  e.key === "Delete" && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey;

/**
 * The person's Forget on a typed row. `floating`: this is the floating palette, which reads the record from storage first.
 * Null when there is nothing left to forget (the lab went off, or it was already forgotten elsewhere).
 */
export function forgetFromPalette(t: RecallRowForget, floating: boolean, now = Date.now()): PaletteForgot | null {
  if (floating) rereadRecall(now);
  if (t.kind === "layout") {
    const f = forgetRecalledLayout(t.sig, now);
    return f ? { kind: "layout", name: t.name, f, line: forgotLine(t.name, f.gone.length) } : null;
  }
  const f = forgetRecalledThing(t.id, t.index, now);
  return f ? { kind: "thing", name: t.name, f, line: forgotThingLine(t.name, t.app, f.before.length) } : null;
}

/** Undo on the palette's last Forget. The line to say. */
export function undoPaletteForget(p: PaletteForgot, floating: boolean, now = Date.now()): string {
  if (floating) rereadRecall(now);
  const back = p.kind === "layout" ? unforgetRecalledLayout(p.f, now) : unforgetRecalledThing(p.f, now);
  return back ? `Put ${p.name} back in your layout history.` : "That could not be put back.";
}

/** Said when the row's thing is no longer kept (forgotten in another window meanwhile). */
export const alreadyGoneLine = (t: RecallRowForget): string =>
  t.kind === "layout" ? "That layout is no longer in your layout history." : `${t.name} is no longer in your layout history.`;

/** The selected row's Forget, in its detail. */
export function RecallRowForgetButton({ target, onForget }: { target: RecallRowForget; onForget: () => void }) {
  const what = target.kind === "layout" ? "layout" : "thing";
  return (
    <div class="rcl-loosen pal-recall-forget">
      <Button size="sm" icon="trash" onClick={onForget} label={`Forget this ${what}: ${target.name}`} title="Forget (Shift+Delete)">Forget</Button>
      <span class="muted">
        {target.kind === "layout" ? "Takes every kept time of this layout off this device." : `Takes it out of every layout that held it. The layouts keep only ${target.app} there.`}
      </span>
    </div>
  );
}

/** What the last Forget took, with Undo while the palette is open (`forgot`), or what its Undo put back. */
export function RecallForgotLine({ text, forgot, onUndo }: { text: string; forgot?: PaletteForgot | null; onUndo: () => void }) {
  return (
    <div class="pal-extra-actions pal-recall-forgot">
      <span class="muted">{forgot ? `${text} Undo works while this stays open.` : text}</span>
      {forgot && <Button size="sm" kind="ghost" onClick={onUndo} label={`Undo forget: ${forgot.name}`}>Undo</Button>}
    </div>
  );
}
