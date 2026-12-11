// Pins as places in the Editor, the light inside CodeMirror (placeLight.ts says when it shows and for how long). A state field
// holds the lines lit after going back to a place, drawn as a line decoration (`cm-place-lit`, `cm-place-lit-out` while it
// fades). It only shows: it changes no text, no selection and nothing stored. The person's own moves end it at once: any edit
// to the document, a key, a click or a touch in the editor, or the wheel. Part of the lazy editor chunk (editorCore.ts).
import { type Extension, RangeSetBuilder, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

/** What is lit: the lines from `from` to `to` (offsets), and whether it is fading. Null ends the light. */
export interface PlaceLit { from: number; to: number; out?: boolean }

/** Light lines, start their fade or (null) end the light. */
export const placeLitEffect = StateEffect.define<PlaceLit | null>();

const on = Decoration.line({ class: "cm-place-lit" });
const out = Decoration.line({ class: "cm-place-lit cm-place-lit-out" });

function decorate(doc: Text, lit: PlaceLit): DecorationSet {
  const a = Math.max(0, Math.min(doc.length, lit.from));
  const b = Math.max(a, Math.min(doc.length, lit.to));
  const first = doc.lineAt(a).number;
  // A selection that ends at the very start of a line does not light that line.
  const endLine = doc.lineAt(b);
  const last = b > a && endLine.from === b && endLine.number > first ? endLine.number - 1 : endLine.number;
  const builder = new RangeSetBuilder<Decoration>();
  for (let n = first; n <= last; n++) builder.add(doc.line(n).from, doc.line(n).from, lit.out ? out : on);
  return builder.finish();
}

/** The lit lines, if any. */
export const placeLitField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value;
    for (const e of tr.effects) {
      if (!e.is(placeLitEffect)) continue;
      // A fade never lights again what the person's own move already ended.
      if (e.value?.out && !next.size) continue;
      next = e.value ? decorate(tr.state.doc, e.value) : Decoration.none;
    }
    // Typing (or any edit) ends it: the line it named may not be the one it was.
    if (tr.docChanged && next.size) next = Decoration.none;
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Is anything lit in `view`. */
export const placeLitShows = (view: EditorView): boolean => (view.state.field(placeLitField, false)?.size ?? 0) > 0;

/** End the light in `view`, if any. */
export function endPlaceLitIn(view: EditorView): void {
  if (placeLitShows(view)) view.dispatch({ effects: placeLitEffect.of(null) });
}

const quit = (_e: Event, view: EditorView) => { endPlaceLitIn(view); };

/** The field and the person's moves that end it. In every buffer's extensions (cm.ts `baseExtensions`). */
export const placeLitExtension: Extension = [
  placeLitField,
  // Observers, so they run even when a key binding or the editor's own click handling takes the event.
  EditorView.domEventObservers({ keydown: quit, mousedown: quit, pointerdown: quit, touchstart: quit, wheel: quit }),
];
