// Replay's rewind drawn over the code (rewindGhost.ts works out what). A state field holds the marks: each line a rewind
// would remove gets a line decoration (`cm-rewind-gone`), and the lines it would bring back sit between the lines as a
// block widget (`cm-rewind-back`) that holds plain text only, a card or routing number in it masked in place (round two
// hundred and eighty-one, rewindGhost.ts `marksShown`). It only shows: it changes no text, no selection and nothing
// stored. A change to the document carries the marks along with their lines, so they don't jump while the person types;
// the Editor then works them out again from the new text a moment later (App.tsx `redrawGhost`) and draws them again or
// takes them away. Part of the lazy editor chunk (editorCore.ts).
import { type EditorState, type Extension, type Range, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { type GhostMarks, marksShown } from "./rewindGhost";

/** Draw these marks, or (null) take them away. */
export const rewindGhostEffect = StateEffect.define<GhostMarks | null>();

const gone = Decoration.line({ class: "cm-rewind-gone", attributes: { title: "A rewind would remove this line" } });

class BackWidget extends WidgetType {
  constructor(readonly lines: readonly string[]) { super(); }
  override eq(other: BackWidget): boolean { return other.lines.length === this.lines.length && other.lines.every((l, i) => l === this.lines[i]); }
  toDOM(): HTMLElement {
    const box = document.createElement("div");
    box.className = "cm-rewind-back";
    box.setAttribute("role", "note");
    box.setAttribute("aria-label", `Comes back with a rewind: ${this.lines.length} ${this.lines.length === 1 ? "line" : "lines"}`);
    const tag = document.createElement("div");
    tag.className = "cm-rewind-back-tag";
    tag.textContent = "Comes back";
    box.append(tag);
    for (const l of this.lines) {
      const row = document.createElement("div");
      row.className = "cm-rewind-back-line";
      // Text only, never markup: the line came from a file.
      row.textContent = l || "​";
      box.append(row);
    }
    return box;
  }
  override ignoreEvent(): boolean { return false; }
}

function decorate(doc: Text, marks: GhostMarks): DecorationSet {
  // Round two hundred and eighty-one: a line that comes back is drawn with a card or routing number masked in place, as
  // the review panel shows it (rewindGhost.ts `marksShown`); the file's own lines are left as written.
  const m = marksShown(marks);
  const out: Range<Decoration>[] = [];
  for (const n of m.gone) if (n >= 1 && n <= doc.lines) out.push(gone.range(doc.line(n).from));
  for (const b of m.back) {
    if (!b.lines.length || b.after < 0 || b.after > doc.lines) continue;
    const w = new BackWidget(b.lines);
    out.push(b.after === 0
      ? Decoration.widget({ widget: w, block: true, side: -1 }).range(0)
      : Decoration.widget({ widget: w, block: true, side: 1 }).range(doc.line(b.after).to));
  }
  return Decoration.set(out, true);
}

/** The drawn marks, if any. */
export const rewindGhostField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = tr.docChanged ? value.map(tr.changes) : value;
    for (const e of tr.effects) if (e.is(rewindGhostEffect)) next = e.value ? decorate(tr.state.doc, e.value) : Decoration.none;
    // An edit in the same step as new marks ends them: they were worked out from the text before.
    if (tr.docChanged && tr.effects.some((e) => e.is(rewindGhostEffect) && e.value)) next = Decoration.none;
    return next;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Is a rewind drawn in `state`. */
export const rewindGhostShows = (state: EditorState): boolean => (state.field(rewindGhostField, false)?.size ?? 0) > 0;

/** The field, in every buffer's extensions (cm.ts `baseExtensions`). */
export const rewindGhostExtension: Extension = rewindGhostField;
