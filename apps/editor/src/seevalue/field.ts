// "See a value when it runs" (Labs, `labsSeeValue`), the CodeMirror half: which lines of this buffer Mini added, and what stands at the
// end of each. What a program printed is put there as text, never as markup. Loaded with the switch; nothing is in a buffer before.
import { type EditorState, type Extension, StateEffect, StateField, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import type { Lang } from "../langs/names";
import { type AddedLine, addedIn } from "./lines";
import type { Note } from "./words";

export interface FieldCallbacks {
  lang(): Lang;
  /** The lines are others than before. */
  onLines(): void;
  onPress(id: string, at: { x: number; y: number; top: number }): void;
}
interface Value { lines: readonly AddedLine[]; notes: ReadonlyMap<string, Note>; deco: DecorationSet }

export const setNotes = StateEffect.define<ReadonlyMap<string, Note>>();
/** Look again: the language is another one now. */
export const lookAgain = StateEffect.define<null>();
/** What is drawn of a value in the line. */
const SHOWN = 120;

class NoteWidget extends WidgetType {
  constructor(private readonly id: string, private readonly note: Note, private readonly press: FieldCallbacks["onPress"]) { super(); }
  override eq(o: NoteWidget): boolean { return o.id === this.id && o.note.value === this.note.value && o.note.words === this.note.words && o.note.title === this.note.title; }
  override toDOM(): HTMLElement {
    const el = document.createElement("span"), { value, words, title } = this.note;
    el.className = value === null ? "ed-value quiet" : "ed-value";
    el.title = title;
    // Said once by the status bar's list; in the text it would be read as part of the code.
    el.setAttribute("aria-hidden", "true");
    if (value !== null) { const v = el.appendChild(document.createElement("span")); v.className = "v"; v.textContent = value.length > SHOWN ? `${value.slice(0, SHOWN - 1)}…` : value; }
    if (words) { const w = el.appendChild(document.createElement("span")); w.className = "w"; w.textContent = words; }
    el.addEventListener("mousedown", (e) => { if (e.button !== 0) return; e.preventDefault(); const r = el.getBoundingClientRect(); this.press(this.id, { x: r.left, y: r.bottom + 4, top: r.top - 4 }); });
    return el;
  }
  override ignoreEvent(): boolean { return true; }
}

const drawn = (lines: readonly AddedLine[], notes: ReadonlyMap<string, Note>, cb: FieldCallbacks): DecorationSet => Decoration.set(lines.flatMap((l) => {
  const note = notes.get(l.id);
  return note ? [Decoration.widget({ widget: new NoteWidget(l.id, note, cb.onPress), side: 1 }).range(l.to)] : [];
}), true);

/** The lines after an edit: moved along when it was elsewhere, read again when it touched one or brought one. */
function after(v: Value, tr: Transaction, cb: FieldCallbacks): readonly AddedLine[] {
  let near = false;
  const none = !v.lines.length;
  tr.changes.iterChanges((from, to, _f, _t, put) => {
    if (none && !put.length) return;
    const text = put.length ? put.toString() : "";
    if (text.includes("mini:") || v.lines.some((l) => from <= l.to + 1 && to >= l.from - 1) || /["'`]|\/\*|\*\//.test(text) || (to > from && v.lines.length && /["'`]|\/\*|\*\//.test(tr.startState.sliceDoc(from, Math.min(to, from + 2_000))))) near = true;
  });
  if (near) return v.lines.length || tr.state.doc.length < 2_000_000 ? addedIn(tr.state.doc.toString(), cb.lang()) : [];
  return none ? v.lines : v.lines.map((l) => { const from = tr.changes.mapPos(l.from, 1); return { ...l, from, to: tr.changes.mapPos(l.to, -1), line: tr.state.doc.lineAt(from).number }; });
}

const fields = new WeakMap<FieldCallbacks, StateField<Value>>();
export function valuesExtension(cb: FieldCallbacks): Extension {
  const field = StateField.define<Value>({
    create: (state) => ({ lines: addedIn(state.doc.toString(), cb.lang()), notes: new Map(), deco: Decoration.none }),
    update(v, tr) {
      let { lines, notes } = v;
      if (tr.docChanged) lines = after(v, tr, cb);
      for (const e of tr.effects) { if (e.is(setNotes)) notes = e.value; if (e.is(lookAgain)) lines = addedIn(tr.state.doc.toString(), cb.lang()); }
      return lines === v.lines && notes === v.notes ? v : { lines, notes, deco: drawn(lines, notes, cb) };
    },
    provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
  });
  fields.set(cb, field);
  return [field, EditorView.updateListener.of((u) => { if (u.docChanged && u.startState.field(field, false)?.lines !== u.state.field(field, false)?.lines) cb.onLines(); })];
}
/** The lines Mini added to this buffer; null when the buffer does not follow them. */
export const linesNow = (state: EditorState, cb: FieldCallbacks): readonly AddedLine[] | null => { const f = fields.get(cb); return (f && state.field(f, false)?.lines) ?? null; };
