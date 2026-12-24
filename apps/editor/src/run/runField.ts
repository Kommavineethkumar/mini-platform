// Run and fix (Labs, `labsRun`), the CodeMirror half: the lines the last run complained about, by their number in the margin and
// a line under the words, and what it said at the one the person went to or points at. The marks move with the text and stay until
// the next run says otherwise. Its sentences look like the ones of "Say what is wrong in this file" (../problems), which has its
// own marks beside these. Nothing is in a buffer's setup while the lab is off (`runSlot` is empty). Part of the lazy editor chunk.
import { type ChangeSet, Compartment, type EditorState, type Extension, Prec, RangeSet, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, gutterLineClass, hoverTooltip, keymap, showTooltip, type Tooltip, ViewPlugin } from "@codemirror/view";
import type { Problem } from "../problems/list";
import { closeProblem, openProblem, problemOpened, problemsField, problemsNow, toButtons } from "../problems/problemsField";
import type { DiskText } from "./desk";
import { linesMoved, partOf, type RunError, sameMistake } from "./model";

export interface RunMarks {
  /** The run they come from: the same one is not laid out twice, so marks that moved with the text stay where they are. */
  run: number;
  errors: readonly RunError[];
  /** The text the line numbers count in, when it is known; else they count in the text as it is now. */
  disk?: DiskText;
}
export interface RunCallbacks {
  /** What the person is shown now, for a screen reader; null when it is put away. */
  onShow(words: string | null): void;
  onAsk(error: RunError): void;
}
/** An error and the words it is about, as they stand in the text now. */
export interface Placed { error: RunError; from: number; to: number }
interface Shown { run: number; list: readonly Placed[]; lines: RangeSet<GutterMarker>; /** The one whose words are open, by its id. */ open: number | null }

export const runSlot = new Compartment();
const laid = StateEffect.define<{ run: number; list: readonly Placed[] }>();
const opened = StateEffect.define<number | null>();

class LineMark extends GutterMarker {
  override elementClass: string;
  constructor(kind: string) { super(); this.elementClass = `cm-run-line cm-run-${kind}`; }
}
const LINES = { error: new LineMark("error"), warning: new LineMark("warning") };
const WORDS = { error: Decoration.mark({ class: "cm-run-said cm-run-error" }), warning: Decoration.mark({ class: "cm-run-said cm-run-warning" }) };

/** In the order of the text. */
const sorted = (list: Placed[]): Placed[] => list.sort((a, b) => a.from - b.from || a.to - b.to || a.error.id - b.error.id);
function drawn(run: number, list: readonly Placed[], doc: Text, open: number | null): Shown {
  const lines = new Map<number, RunError["kind"]>();
  for (const p of list) { const at = doc.lineAt(p.from).from; if (lines.get(at) !== "error") lines.set(at, p.error.kind); }
  return {
    run, list, open: list.some((p) => p.error.id === open) ? open : null,
    lines: RangeSet.of([...lines].map(([at, kind]) => LINES[kind].range(at)), true),
  };
}

function place(errors: readonly RunError[], doc: Text, disk?: DiskText): Placed[] {
  const same = !disk || (disk as unknown) === doc, moved = same ? null : linesMoved(disk.toJSON(), doc.toJSON());
  return sorted(errors.flatMap((error) => {
    // A last line the output counts past the end of the text (an error at its very end) is the text's own last line.
    const n = moved ? moved(error.line) : Math.min(error.line, doc.lines);
    if (n === null || n < 1 || n > doc.lines) return [];
    const line = doc.line(n), part = partOf(line.text, error.col);
    return [{ error, from: line.from + part.from, to: line.from + part.to }];
  }));
}

/** The whole text was put in place of the whole text: a file read again from the disk, or laid out by Format document. */
function wholeText(changes: ChangeSet): boolean {
  let whole = false;
  changes.iterChangedRanges((from, to) => { if (from === 0 && to === changes.length && to > 0) whole = true; });
  return whole;
}

function follow(list: readonly Placed[], changes: ChangeSet, before: Text, now: Text): Placed[] {
  const moved = wholeText(changes) ? linesMoved(before.toJSON(), now.toJSON()) : null;
  return sorted(list.flatMap((p) => {
    if (moved) {
      const was = before.lineAt(p.from), n = moved(was.number);
      if (n === null) return [];
      const line = now.line(n), part = line.text === was.text ? { from: p.from - was.from, to: p.to - was.from } : partOf(line.text, p.from - was.from + 1);
      return [{ ...p, from: line.from + part.from, to: line.from + part.to }];
    }
    const from = changes.mapPos(p.from, 1), to = changes.mapPos(p.to, -1);
    if (to > from) return [{ ...p, from, to }];
    // The words themselves went. Typed anew, the line is still the one to look at; gone with its line, there is nothing left to mark.
    const was = before.lineAt(p.from), start = changes.mapPos(was.from, -1), end = changes.mapPos(was.to, 1);
    if (start === end && was.length > 0) return [];
    const line = now.lineAt(changes.mapPos(p.from, -1)), part = partOf(line.text, changes.mapPos(p.from, -1) - line.from + 1);
    return [{ ...p, from: line.from + part.from, to: line.from + part.to }];
  }));
}

function card(list: readonly Placed[], cb: RunCallbacks): HTMLElement {
  const el = document.createElement("div");
  el.className = "ed-problem ed-run-says";
  for (const p of list) {
    const words = el.appendChild(document.createElement("p"));
    words.textContent = p.error.message;
  }
  const first = list[0];
  if (!first) return el;
  const acts = el.appendChild(document.createElement("div"));
  acts.className = "ed-problem-acts";
  const b = acts.appendChild(document.createElement("button"));
  b.type = "button";
  b.className = "btn sm";
  b.textContent = "Ask the agent to fix";
  b.addEventListener("mousedown", (e) => e.preventDefault()); // the caret and the sentence stay until the press is done
  b.addEventListener("click", () => cb.onAsk(first.error));
  return el;
}
const tip = (at: { pos: number; end?: number }, list: readonly Placed[], cb: RunCallbacks): Tooltip => ({ ...at, above: false, strictSide: false, arrow: false, create: () => ({ dom: card(list, cb) }) });

/** The callbacks of the Editor that is up now: the field outlives a render, and there is one Editor to a page. */
let calls: RunCallbacks = { onShow: () => {}, onAsk: () => {} };

const field = StateField.define<Shown>({
  create: () => ({ run: -1, list: [], lines: RangeSet.empty, open: null }),
  update(value, tr) {
    let next = value;
    if (tr.docChanged && value.list.length) next = drawn(value.run, follow(value.list, tr.changes, tr.startState.doc, tr.state.doc), tr.state.doc, null);
    for (const e of tr.effects) {
      if (e.is(laid)) next = drawn(e.value.run, e.value.list, tr.state.doc, null);
      if (e.is(opened)) next = { ...next, open: e.value };
      if (e.is(problemOpened) && e.value && next.open !== null) next = { ...next, open: null };
    }
    const open = next.open === null ? undefined : next.list.find((p) => p.error.id === next.open), head = tr.state.selection.main.head;
    // The words go once the caret leaves their line.
    if (next.open !== null && (!open || tr.state.doc.lineAt(open.from).from !== tr.state.doc.lineAt(head).from)) next = { ...next, open: null };
    return next;
  },
  provide: (f) => [
    EditorView.decorations.compute([f, problemsField], (state) => Decoration.set(own(state).flatMap((p) => (p.to > p.from ? [WORDS[p.error.kind].range(p.from, p.to)] : [])), true)),
    gutterLineClass.from(f, (v) => v.lines),
    showTooltip.from(f, (v) => { const p = v.open === null ? undefined : v.list.find((x) => x.error.id === v.open); return p ? tip({ pos: p.from }, [p], calls) : null; }),
  ],
});
const shown = (state: EditorState): Shown | undefined => state.field(field, false);
/** What Code help says now about the same mistake: it follows the text and has the repairs, so it is the one that is shown. */
function twinOf(state: EditorState, p: Placed, problems = problemsNow(state).list): Problem | undefined {
  const line = state.doc.lineAt(p.from);
  return problems.find((x) => x.from >= line.from && x.from <= line.to && sameMistake(p.error, x, !!p.error.col && x.from === p.from));
}
/** The errors only the run tells of. */
function own(state: EditorState): readonly Placed[] {
  const list = shown(state)?.list ?? [], problems = list.length ? problemsNow(state).list : [];
  return problems.length ? list.filter((p) => !twinOf(state, p, problems)) : list;
}

/** A press on a marked number opens what was said there: on a touch screen nothing can be pointed at. */
const margin = ViewPlugin.define((view) => {
  const press = (e: MouseEvent) => {
    if (!(e.target instanceof Element) || !e.target.closest(".cm-run-line") || e.target.closest(".cm-run-mark")) return;
    const line = view.lineBlockAtHeight(e.clientY - view.documentTop), p = shown(view.state)?.list.find((x) => x.from >= line.from && x.from <= line.to);
    if (p) openRunError(view, p.error.id);
  };
  view.dom.addEventListener("click", press);
  return { destroy: () => { view.dom.removeEventListener("click", press); } };
});

const extension: Extension = [
  field,
  margin,
  hoverTooltip((view, pos) => {
    const s = shown(view.state), list = s?.list.filter((p) => pos >= p.from && pos <= p.to && p.error.id !== s.open && !twinOf(view.state, p)) ?? [], first = list[0];
    return first ? tip({ pos: first.from, end: first.to }, list.slice(0, 4), calls) : null;
  }, { hideOnChange: true }),
  Prec.high(keymap.of([
    { key: "Escape", run: (v) => { if (shown(v.state)?.open == null) return false; v.dispatch({ effects: opened.of(null) }); return true; } },
    { key: "Alt-Enter", run: (v) => shown(v.state)?.open != null && toButtons(v) },
  ])),
  EditorView.updateListener.of((u) => {
    const says = (s: EditorState) => { const f = shown(s); return f?.list.find((p) => p.error.id === f.open)?.error.message ?? null; };
    const now = says(u.state);
    if (now !== says(u.startState)) calls.onShow(now);
  }),
];

/** Mark what a run said about the file in `view`, or (null) take all of this out of the buffer. */
export function showRun(view: EditorView, marks: RunMarks | null, cb: RunCallbacks): void {
  calls = cb;
  const now = shown(view.state);
  if (!marks) { if (now) view.dispatch({ effects: runSlot.reconfigure([]) }); return; }
  if (now?.run === marks.run) return;
  if (!now) view.dispatch({ effects: runSlot.reconfigure(extension) });
  view.dispatch({ effects: laid.of({ run: marks.run, list: place(marks.errors, view.state.doc, marks.disk) }) });
}

/** What is marked in a buffer now, in the order of the text. */
export const runNow = (state: EditorState): { list: readonly Placed[]; open: number | null } => { const s = shown(state); return s ? { list: s.list, open: s.open } : { list: [], open: null }; };

/** What F8 stops at in this file, in the order of the text: the problems it has now, and what only the run told of. */
export function stopsNow(view: EditorView): { from: number; open: boolean; go(): void }[] {
  const { state } = view, problems = problemsNow(state), run = shown(state)?.open ?? null;
  return [
    ...problems.list.map((p) => ({ from: p.from, open: p === problems.open, go: () => { openProblem(view, p); } })),
    ...own(state).map((p) => ({ from: p.from, open: p.error.id === run, go: () => { openRunError(view, p.error.id); } })),
  ].sort((a, b) => a.from - b.from);
}

/**
 * Another file is about to take this one's place in the view: what is open over the text goes first. CodeMirror may still have a
 * look at where to draw it waiting for the next frame, and that place is not in the other file.
 */
export function putCardsAway(view: EditorView): void {
  closeProblem(view);
  if (shown(view.state)?.open != null) view.dispatch({ effects: opened.of(null) });
}

/** Go to an error and show what was said there. False when its line is gone. */
export function openRunError(view: EditorView, id: number): boolean {
  const p = shown(view.state)?.list.find((x) => x.error.id === id);
  if (!p) return false;
  const twin = twinOf(view.state, p);
  if (twin) { openProblem(view, twin); return true; }
  view.dispatch({ selection: { anchor: p.from }, effects: [problemOpened.of(null), opened.of(id), EditorView.scrollIntoView(p.from, { y: "center" })] });
  view.focus();
  return true;
}
