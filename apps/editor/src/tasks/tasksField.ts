// The code of a task (Labs, `labsTask`), the CodeMirror half: where each place's lines are in the text in front, kept with their lines
// as the person types, and a thin line in the margin along them, in the task's colour. Loaded with the lab; a buffer gets it the
// first time it is shown with the lab on, and nothing is in a buffer's setup while it is off.
import { Compartment, type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { type BlockInfo, EditorView, GutterMarker, gutter } from "@codemirror/view";
import type { Range } from "./model";

/** A place's lines in the text now. `fresh`: just kept, so its line draws itself. */
export interface Shown { place: string; task: string; title: string; name: string; hue: number; from: number; to: number; fresh: boolean }
interface Lines { list: readonly Shown[]; /** Lines Replace in every file changed, until the person types in them too. */ others: readonly { from: number; to: number }[] }
export interface TasksCallbacks {
  /** A line in the margin was pressed: its place, and where the drawn line of text is. */
  onPress(view: EditorView, shown: Shown, line: BlockInfo): void;
  onEdit(): void;
  onMove(): void;
}

/** More tasks on one line than this are not drawn beside each other. */
const LANES = 3;
/** How long a new place's line takes to draw itself, all its lines together. */
const DRAW_MS = 200;
/** What Replace in every file names its changes (../replace/useReplaceFiles.ts). */
const REPLACED = "input.replace.all";

const slot = new Compartment();
/** Who hears of it. The Editor has one text view, and a buffer put aside keeps its places, so this is not part of its setup. */
let calls: TasksCallbacks | null = null;
const put = StateEffect.define<readonly Shown[]>();

const field = StateField.define<Lines>({
  create: () => ({ list: [], others: [] }),
  update(value, tr) {
    let { list, others } = value;
    if (tr.docChanged) {
      // Lines that were taken out have no mark: desk.ts looks for them again.
      const moved = list.map((p) => ({ ...p, from: tr.changes.mapPos(p.from, 1), to: tr.changes.mapPos(p.to, -1) }));
      if (moved.some((p, i) => p.from !== list[i]?.from || p.to !== list[i]?.to)) list = moved.filter((p) => p.from < p.to);
      const replaced = tr.isUserEvent(REPLACED);
      if (others.length) others = others.filter((o) => replaced || !tr.changes.touchesRange(o.from, o.to)).map((o) => ({ from: tr.changes.mapPos(o.from, -1), to: tr.changes.mapPos(o.to, 1) }));
      if (replaced) { const more: { from: number; to: number }[] = [], { doc } = tr.state; tr.changes.iterChanges((_a, _b, from, to) => { more.push({ from: doc.lineAt(from).from, to: doc.lineAt(to).to }); }); others = [...others, ...more]; }
    }
    for (const e of tr.effects) if (e.is(put)) list = e.value;
    return list === value.list && others === value.others ? value : { list, others };
  },
});

class Mark extends GutterMarker {
  constructor(readonly on: readonly Shown[], readonly at: readonly { n: number; of: number }[]) { super(); }
  override eq(other: Mark): boolean { return other.on.length === this.on.length && this.on.every((p, i) => { const o = other.on[i]; return o?.place === p.place && o.title === p.title && o.name === p.name && o.fresh === p.fresh; }); }
  override toDOM(): Node {
    const el = document.createElement("div");
    el.className = "cm-task";
    el.title = `${this.on.map((p) => `“${p.title}”${p.name ? `, ${p.name}` : ""}`).join("\n")}\nPress to see the task.`;
    this.on.slice(0, LANES).forEach((p, i) => {
      const line = document.createElement("i"), { n, of } = this.at[i] ?? { n: 0, of: 1 };
      line.dataset.place = p.place; line.dataset.peerHue = String(p.hue);
      if (p.fresh) { line.className = "cm-task-new"; line.style.animationDuration = `${DRAW_MS / of}ms`; line.style.animationDelay = `${(DRAW_MS / of) * n}ms`; }
      el.append(line);
    });
    return el;
  }
}

/** The places on a drawn line, one for each task (a folded line can hold several). */
function on(state: EditorState, from: number, to: number): Shown[] {
  const seen = new Set<string>();
  return state.field(field).list.filter((p) => p.from <= to && p.to >= from && !seen.has(p.task) && !!seen.add(p.task));
}

const margin: Extension = gutter({
  class: "cm-tasks",
  lineMarker: (view, line) => {
    const here = on(view.state, line.from, line.to), { doc } = view.state;
    if (!here.length) return null;
    return new Mark(here, here.map((p) => (p.fresh ? { n: doc.lineAt(line.from).number - doc.lineAt(p.from).number, of: doc.lineAt(p.to).number - doc.lineAt(p.from).number + 1 } : { n: 0, of: 1 })));
  },
  lineMarkerChange: (u) => u.startState.field(field).list !== u.state.field(field).list,
  domEventHandlers: {
    click: (view, line, e) => {
      const here = on(view.state, line.from, line.to), id = e.target instanceof HTMLElement ? e.target.dataset.place : undefined, p = view.state.field(field).list.find((x) => x.place === id) ?? here[0];
      if (!p) return false;
      calls?.onPress(view, p, line);
      return true;
    },
  },
});

const all: Extension = [field, margin, EditorView.updateListener.of((u) => { if (u.docChanged) calls?.onEdit(); if (u.docChanged || u.selectionSet) calls?.onMove(); })];

const same = (a: readonly Shown[], b: readonly Shown[]): boolean => a.length === b.length && a.every((p, i) => { const q = b[i]; return !!q && (Object.keys(p) as (keyof Shown)[]).every((k) => p[k] === q[k]); });

/** Show these places in `view`, or (null) take all of it out again. */
export function showPlaces(view: EditorView, list: readonly Shown[] | null, cb: TasksCallbacks | null): void {
  calls = list ? cb : null;
  const has = view.state.field(field, false);
  if (!list) { if (has) view.dispatch({ effects: slot.reconfigure([]) }); return; }
  if (!has) view.dispatch({ effects: slot.get(view.state) === undefined ? StateEffect.appendConfig.of(slot.of(all)) : slot.reconfigure(all) });
  const sorted = [...list].sort((a, b) => a.from - b.from || b.to - a.to);
  if (!same(view.state.field(field).list, sorted)) view.dispatch({ effects: put.of(sorted) });
}
export const shownNow = (state: EditorState): readonly Shown[] => state.field(field, false)?.list ?? [];

/** The places the caret's line is in. */
export function atCaret(state: EditorState): Shown[] {
  if (!state.field(field, false)) return [];
  const line = state.doc.lineAt(state.selection.main.head);
  return on(state, line.from, line.to);
}

/** The lines in a buffer that Replace in every file changed, and no person since. */
export function othersNow(state: EditorState | undefined): Range[] {
  return (state?.field(field, false)?.others ?? []).map((o) => ({ line: state?.doc.lineAt(o.from).number ?? 1, to: state?.doc.lineAt(o.to).number ?? 1 })).sort((a, b) => a.line - b.line);
}
/** Whether the lab is in this buffer at all. */
export const hasPlaces = (state: EditorState): boolean => !!state.field(field, false);
