// Errors from your last run, in the code (Labs, `labsRunErrors`), the CodeMirror half: a wavy line under each place the run named,
// a dot beside its line number, and what is wrong there on hover, or under it once the person went to it (F8). The marks move with
// their lines; one whose own line was edited goes, because the run says nothing about the new line. Nothing is in a buffer's
// setup while there is no run to show (`runErrorsSlot` is empty). Part of the lazy editor chunk (editorCore.ts).
import { Compartment, type EditorState, type Extension, RangeSet, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutterLineClass, hoverTooltip, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import type { Problem } from "../problems/list";
import { openProblem, problemOpened, problemsField, problemsNow } from "../problems/problemsField";
import { sameMistake } from "../run/model";
import { openRunError, runCard, runField, runNow, type Placed as RunPlaced } from "../run/runField";

/** `i`: which of the run's errors it is. `line`: where it stands in this text now. `pass`: a warning beside errors, which nobody is taken to. */
export interface RunMark { i: number; file: string; pass?: boolean; line: number; column?: number; words: string; warning: boolean; /** A server that runs printed it: there is no run that ended. */ server?: true }
interface Placed extends Pick<RunMark, "i" | "file" | "pass" | "words" | "warning" | "server"> { from: number; to: number; column: boolean }
interface Shown { run: string; list: readonly Placed[]; dots: RangeSet<GutterMarker>; open: Placed | null }
export interface RunCallbacks {
  /** Their lines were edited. */
  onGone(run: string, which: readonly number[]): void;
  /** What the person is shown now, for a screen reader. */
  onShow(words: string | null): void;
}

export const runErrorsSlot = new Compartment();
const put = StateEffect.define<{ run: string; list: readonly Placed[] }>();
const opened = StateEffect.define<Placed | null>();

class Dot extends GutterMarker { constructor(override readonly elementClass: string) { super(); } override eq(o: Dot): boolean { return o.elementClass === this.elementClass; } }
const DOT = new Dot("cm-lastrun-error"), QUIET = new Dot("cm-lastrun-error cm-lastrun-warning");
const LINE = Decoration.mark({ class: "cm-lastrun-mark" }), SOFT = Decoration.mark({ class: "cm-lastrun-mark cm-lastrun-warning" });

/** Under the word (or the text in quotes) the column points at; under the whole line when there is no column, or it is past the end. */
function placeIn(doc: Text, m: RunMark): Placed | null {
  if (m.line > doc.lines) return null;
  const l = doc.line(m.line), lead = /^\s*/.exec(l.text)?.[0].length ?? 0, at = (m.column ?? 0) - 1;
  const { i, file, pass, words, warning, server } = m, it = { i, file, words, warning, ...(server ? { server } : {}), column: at >= 0, ...(pass ? { pass } : {}) };
  if (at < 0 || at >= l.length) return { ...it, column: false, from: l.from + Math.min(lead, l.length), to: l.from + l.text.trimEnd().length };
  return { ...it, from: l.from + at, to: l.from + at + (/^(?:[\p{L}\p{N}_$]+|(["'`])(?:(?!\1).)*\1|.)/u.exec(l.text.slice(at))?.[0].length ?? 1) };
}
function drawn(doc: Text, run: string, list: readonly Placed[], open: Placed | null): Shown {
  const dots = new Map<number, Dot>();
  for (const p of list) { const at = doc.lineAt(p.from).from; if (!p.warning || !dots.has(at)) dots.set(at, p.warning ? QUIET : DOT); }
  return {
    run, list, open,
    dots: RangeSet.of([...dots].map(([at, dot]) => dot.range(at)), true),
  };
}

function card(p: Placed): HTMLElement {
  const el = document.createElement("div");
  el.className = "ed-problem";
  const words = el.appendChild(document.createElement("p")), from = el.appendChild(document.createElement("p"));
  words.textContent = p.words;
  from.className = "ed-lastrun-from";
  from.textContent = p.server ? "From the server that is running" : p.warning ? "A warning from your last run" : "From your last run";
  return el;
}
const tip = (p: Placed, hover: boolean): Tooltip => ({ pos: p.from, ...(hover ? { end: p.to } : {}), above: false, strictSide: false, arrow: false, create: () => ({ dom: card(p) }) });
const inside = (p: Placed, at: number) => at >= p.from && at <= p.to;

const field = StateField.define<Shown>({
  create: () => ({ run: "", list: [], dots: RangeSet.empty, open: null }),
  update(value, tr) {
    let v = value;
    if (tr.docChanged && v.list.length) {
      const was = tr.startState.doc, doc = tr.state.doc;
      const list = v.list.flatMap((p): Placed[] => {
        const from = tr.changes.mapPos(p.from, 1), line = was.lineAt(p.from), now = doc.lineAt(from);
        // The very same words around it, and the place in them did not move: the line itself was left alone.
        return now.text === line.text && from - now.from === p.from - line.from ? [{ ...p, from, to: from + p.to - p.from }] : [];
      });
      v = drawn(doc, v.run, list, null);
    }
    for (const e of tr.effects) {
      if (e.is(put)) v = drawn(tr.state.doc, e.value.run, e.value.list, null);
      if (e.is(opened)) v = { ...v, open: e.value };
      // One card over the text at a time.
      if (v.open && ((e.is(problemOpened) && e.value) || (e.is(runCard) && e.value !== null))) v = { ...v, open: null };
    }
    return v.open && !inside(v.open, tr.state.selection.main.head) ? { ...v, open: null } : v;
  },
  provide: (f) => [
    EditorView.decorations.compute([f, problemsField, runField], (state) => Decoration.set(own(state).flatMap((p) => (p.from < p.to ? [(p.warning ? SOFT : LINE).range(p.from, p.to)] : [])), true)),
    gutterLineClass.from(f, (v) => v.dots),
    showTooltip.from(f, (v) => (v.open ? tip(v.open, false) : null)),
  ],
});
const shown = (state: EditorState): Shown | undefined => state.field(field, false);

/** Who else marks the same mistake in the text: Code help, which follows the text and has the repairs, or a run started in the Editor. It is shown there, once. */
function twinOf(state: EditorState, p: Placed, problems = problemsNow(state).list, runs = runNow(state).list): { problem: Problem } | { run: RunPlaced } | null {
  const line = state.doc.lineAt(p.from), here = (x: { from: number }) => x.from >= line.from && x.from <= line.to;
  const problem = problems.find((x) => here(x) && sameMistake({ kind: p.warning ? "warning" : "error", message: p.words, path: p.file }, x, p.column && x.from === p.from));
  if (problem) return { problem };
  const run = runs.find((x) => here(x) && x.error.message === p.words);
  return run ? { run } : null;
}
/** The errors only the last run tells of. */
function own(state: EditorState): readonly Placed[] {
  const list = shown(state)?.list ?? [], problems = list.length ? problemsNow(state).list : [], runs = list.length ? runNow(state).list : [];
  return problems.length || runs.length ? list.filter((p) => !twinOf(state, p, problems, runs)) : list;
}

const extension = (cb: RunCallbacks): Extension => [
  field,
  hoverTooltip((view, pos) => {
    const s = shown(view.state), p = s?.list.find((x) => inside(x, pos));
    return p && p !== s?.open && !twinOf(view.state, p) ? tip(p, true) : null;
  }, { hideOnChange: true }),
  // F8 is heard for the whole Editor (useRunErrors.ts): one walk through all there is to look at.
  keymap.of([{ key: "Escape", run: (v) => { if (!shown(v.state)?.open) return false; v.dispatch({ effects: opened.of(null) }); return true; } }]),
  EditorView.updateListener.of((u) => {
    const was = shown(u.startState), now = shown(u.state);
    if (!was || !now) return;
    if (u.docChanged && was.run === now.run && now.list.length < was.list.length) cb.onGone(now.run, was.list.filter((p) => !now.list.some((q) => q.i === p.i)).map((p) => p.i));
    if ((was.open?.words ?? null) !== (now.open?.words ?? null)) cb.onShow(now.open?.words ?? null);
  }),
];

/** Which run this buffer shows, null when none. */
export const runShown = (view: EditorView): string | null => shown(view.state)?.run ?? null;

/** What is marked in this buffer now, in the order of the text. */
export const runMarksNow = (state: EditorState): readonly { from: number; to: number; words: string }[] => shown(state)?.list ?? [];

/** Show the marks of a run in place of the last one's, or (null) take all of this out of the buffer. */
export function showRunErrors(view: EditorView, run: { id: string; marks: readonly RunMark[] } | null, cb: RunCallbacks): void {
  if (!run) { if (shown(view.state)) view.dispatch({ effects: runErrorsSlot.reconfigure([]) }); return; }
  if (!shown(view.state)) view.dispatch({ effects: runErrorsSlot.reconfigure(extension(cb)) });
  view.dispatch({ effects: put.of({ run: run.id, list: run.marks.flatMap((m) => placeIn(view.state.doc, m) ?? []) }) });
}

/** Where the person is among the marks here: the one that is open, else the one the caret is before. `null`: none is marked here. */
export function runPlace(view: EditorView): { open: number | null; after: number | null; before: number | null } | null {
  const s = shown(view.state), head = view.state.selection.main.head;
  if (!s?.list.length) return null;
  const { open } = problemsNow(view.state), run = runNow(view.state);
  // The one that is open may stand in the card of who else found it.
  const theirs = open || run.open !== null ? s.list.find((p) => { const t = twinOf(view.state, p); return t && ("problem" in t ? t.problem === open : t.run.error.id === run.open); }) : undefined;
  return { open: (s.open ?? theirs)?.i ?? null, after: s.list.find((p) => p.to >= head)?.i ?? null, before: [...s.list].reverse().find((p) => p.from <= head)?.i ?? null };
}

/** Go to one and say what it is. False when its line was edited since, or it is not in this file. */
export function goToRunError(view: EditorView, i: number): boolean {
  const p = shown(view.state)?.list.find((x) => x.i === i);
  if (!p) return false;
  const twin = twinOf(view.state, p);
  if (twin) { if ("problem" in twin) openProblem(view, twin.problem); else openRunError(view, twin.run.error.id); return true; }
  view.dispatch({ selection: { anchor: p.from }, effects: [problemOpened.of(null), runCard.of(null), opened.of(p), EditorView.scrollIntoView(p.from, { y: "center" })] });
  view.focus();
  return true;
}

/** What F8 stops at here because of the last run alone. */
export const lastRunStops = (view: EditorView): { i: number; from: number; open: boolean }[] => own(view.state).filter((p) => !p.pass).map((p) => ({ i: p.i, from: p.from, open: p === shown(view.state)?.open }));

/** The card over the text goes: another file is about to take this one's place. */
export function closeRunErrors(view: EditorView): void { if (shown(view.state)?.open) view.dispatch({ effects: opened.of(null) }); }
