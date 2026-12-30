// Focus reading: everything but the part the caret is in steps back, so one function or section is read at a time. Which part that
// is comes from the sections the path bar knows; where there are none, it is the lines up to the next empty one.
import { type EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { chainAt, type Section } from "../wayfinding/sections";

export const setReading = StateEffect.define<boolean>();
export const readingField = StateField.define<boolean>({
  create: () => false,
  update: (on, tr) => { for (const e of tr.effects) if (e.is(setReading)) return e.value; return on; },
});

/** A part longer than this fills the window: what is read of it is a smaller piece around the caret. */
export const LONG = 40;
/** The lines, 1-based, that stay clear around `pos`. */
export function partAt(state: EditorState, list: readonly Section[], pos: number): { from: number; to: number } {
  const { doc } = state, line = doc.lineAt(pos).number, empty = (n: number) => !doc.line(n).text.trim();
  let within = { from: 1, to: doc.lines };
  // The innermost one that is more than its own line: a small arrow on one line is no part to read.
  for (const at of chainAt(list, pos).reverse()) {
    const s = list[at];
    if (!s) continue;
    const from = doc.lineAt(Math.min(s.start, doc.length)).number, to = doc.lineAt(Math.min(s.end, doc.length)).number;
    if (to === from) continue;
    if (to - from < LONG) return { from, to };
    within = { from, to };
    break;
  }
  // Between two empty lines; from an empty one, what comes next.
  let from = line;
  while (from < within.to && empty(from)) from++;
  let to = from;
  if (empty(from)) return { from: line, to: line };
  if (from !== line) { const next = partAt(state, list, doc.line(from).from); return { from: Math.min(next.from, line), to: next.to }; }
  while (from > within.from && !empty(from - 1)) from--;
  while (to < within.to && !empty(to + 1)) to++;
  return to - from < LONG ? { from, to } : blockAt(state, line);
}
/** In code without an empty line: the block around the line by its indents, or when that is long too, the line with what belongs under it. */
function blockAt({ doc, tabSize }: EditorState, line: number): { from: number; to: number } {
  const text = (n: number) => doc.line(n).text, empty = (n: number) => !text(n).trim();
  const far = (n: number) => { let w = 0; for (const c of text(n)) { if (c === "\t") w += tabSize - (w % tabSize); else if (c === " ") w++; else break; } return w; };
  const closes = (n: number) => /^\s*[)\]}]/.test(text(n)), end = (from: number) => { let to = from + 1; while (to <= doc.lines && (empty(to) || far(to) > far(from))) to++; if (to <= doc.lines && far(to) === far(from) && closes(to)) return to; to--; while (to > from && empty(to)) to--; return to; };
  const mine = far(line);
  let up = line - 1;
  while (up > 0 && (empty(up) || far(up) >= mine)) up--;
  if (up > 0 && end(up) - up < LONG) return { from: up, to: end(up) };
  let from = line;
  if (closes(line)) { from--; while (from > 1 && (empty(from) || far(from) > mine)) from--; }
  return { from, to: Math.min(end(from), from + LONG) };
}

const AWAY = Decoration.line({ class: "cm-away" });
export const reading = (sections: (state: EditorState) => readonly Section[]) => [
  readingField,
  ViewPlugin.fromClass(class {
    away: DecorationSet;
    list: readonly Section[] | null = null;
    constructor(view: EditorView) { this.away = this.draw(view); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged || u.startState.field(readingField, false) !== u.state.field(readingField) || sections(u.state) !== this.list) this.away = this.draw(u.view);
    }
    draw(view: EditorView): DecorationSet {
      const { state } = view;
      this.list = sections(state);
      if (!state.field(readingField)) return Decoration.none;
      const { from, to } = partAt(state, this.list, state.selection.main.head), marks = [];
      for (const r of view.visibleRanges) for (let pos = r.from; pos <= r.to;) { const l = state.doc.lineAt(pos); if (l.number < from || l.number > to) marks.push(AWAY.range(l.from)); pos = l.to + 1; }
      return Decoration.set(marks, true);
    }
  }, { decorations: (p) => p.away }),
];
