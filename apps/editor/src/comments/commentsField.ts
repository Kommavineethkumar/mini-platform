// Comments on a line (Labs, `labsComments`), the CodeMirror half: where each comment's lines are in the text in front, kept
// with their lines as the person types, a quiet mark in the margin for the open ones, and a band on the lines of the comment
// that is being read. Loaded with desk.ts; a buffer gets it the first time its comments are shown, and nothing is in a
// buffer's setup while the lab is off.
import { Compartment, type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { type BlockInfo, Decoration, EditorView, GutterMarker, gutter } from "@codemirror/view";

/** A comment's lines in the text now. `open`: not resolved, so it has a mark. */
export interface Placed { id: string; from: number; to: number; open: boolean; fresh: boolean }
interface Marks { list: readonly Placed[]; /** The comment being read, whose lines have a band. */ active: string | null }
export interface CommentsCallbacks {
  /** A mark was pressed: the open comments on its line. */
  onPress(ids: string[]): void;
  onEdit(): void;
  onMove(): void;
}

const slot = new Compartment();
/** Who hears of it. The Editor has one text view, and a buffer put aside keeps its marks, so this is not part of its setup. */
let calls: CommentsCallbacks | null = null;
const put = StateEffect.define<Marks>();

const marks = StateField.define<Marks>({
  create: () => ({ list: [], active: null }),
  update(value, tr) {
    let next = value;
    if (tr.docChanged && value.list.length) {
      const list: Placed[] = [];
      for (const p of value.list) {
        const from = tr.changes.mapPos(p.from, 1), to = tr.changes.mapPos(p.to, -1);
        // Its lines were taken out: no mark is better than one on what came after them. desk.ts looks for them again.
        if (from < to) list.push(from === p.from && to === p.to ? p : { ...p, from, to });
      }
      next = { ...value, list };
    }
    for (const e of tr.effects) if (e.is(put)) next = e.value;
    return next;
  },
});

class Mark extends GutterMarker {
  constructor(readonly count: number, readonly fresh: number, readonly active: boolean) { super(); }
  override eq(other: Mark): boolean { return other.count === this.count && other.fresh === this.fresh && other.active === this.active; }
  override toDOM(): Node {
    const el = document.createElement("div");
    el.className = `cm-comment${this.fresh ? " cm-comment-new" : ""}${this.active ? " cm-comment-on" : ""}`;
    el.title = `${this.count === 1 ? "1 comment" : `${this.count} comments`}${this.fresh ? ", with something new" : ""}. Press to read.`;
    return el;
  }
}

/** The open comments that begin on a drawn line (a folded one can hold several). */
const on = (state: EditorState, line: BlockInfo): Placed[] => state.field(marks).list.filter((p) => p.open && p.from >= line.from && p.from <= line.to);

const margin: Extension = gutter({
  class: "cm-comments",
  lineMarker: (view, line) => {
    const here = on(view.state, line);
    return here.length ? new Mark(here.length, here.filter((p) => p.fresh).length, here.some((p) => p.id === view.state.field(marks).active)) : null;
  },
  lineMarkerChange: (u) => u.startState.field(marks) !== u.state.field(marks),
  domEventHandlers: {
    click: (view, line) => { const here = on(view.state, line); if (!here.length) return false; calls?.onPress(here.map((p) => p.id)); return true; },
  },
});

const band = Decoration.line({ class: "cm-commented" });
const bands = EditorView.decorations.compute([marks], (state) => {
  const { list, active } = state.field(marks), p = list.find((x) => x.id === active);
  if (!p) return Decoration.none;
  const out = [], last = state.doc.lineAt(Math.min(p.to, state.doc.length)).number;
  for (let n = state.doc.lineAt(Math.min(p.from, state.doc.length)).number; n <= last && out.length < 500; n++) out.push(band.range(state.doc.line(n).from));
  return Decoration.set(out);
});

const all: Extension = [marks, bands, margin, EditorView.updateListener.of((u) => { if (u.docChanged) calls?.onEdit(); else if (u.selectionSet) calls?.onMove(); })];

const same = (a: readonly Placed[], b: readonly Placed[]): boolean => a.length === b.length && a.every((p) => b.some((q) => q.id === p.id && q.from === p.from && q.to === p.to && q.open === p.open && q.fresh === p.fresh));

/** Show these comments in `view`, or (null) take all of it out again. */
export function showComments(view: EditorView, list: readonly Placed[] | null, active: string | null, cb: CommentsCallbacks | null): void {
  calls = list ? cb : null;
  const has = view.state.field(marks, false);
  if (!list) { if (has) view.dispatch({ effects: slot.reconfigure([]) }); return; }
  if (!has) {
    view.dispatch({ effects: slot.get(view.state) === undefined ? StateEffect.appendConfig.of(slot.of(all)) : slot.reconfigure(all) });
  }
  if (has && has.active === active && same(has.list, list)) return;
  view.dispatch({ effects: put.of({ list: [...list].sort((a, b) => a.from - b.from), active }) });
}
export const placedNow = (view: EditorView): readonly Placed[] => view.state.field(marks, false)?.list ?? [];

/** Bring lines into view and put the caret on them; the focus stays where it is. */
export function showLines(view: EditorView, from: number): void {
  const at = Math.min(from, view.state.doc.length);
  view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "center" }) });
}
