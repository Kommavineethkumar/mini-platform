// Say what is wrong in this file (Labs, `labsProblems`), the CodeMirror half: a wavy line under each problem, and the sentence
// about the one the person went to, right under its place, with its repair. The text keeps the focus, so it can be put right by
// typing. Nothing is in a buffer's setup while the lab is off (`problemsSlot` is empty). Part of the lazy editor chunk.
import { isolateHistory } from "@codemirror/commands";
import { Compartment, type EditorState, type Extension, Prec, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, hoverTooltip, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import { allFixes, type Change, type Problem } from "./list";

export interface ProblemsCallbacks {
  /** What the person is shown now, for a screen reader; null when it is put away. */
  onShow(words: string | null): void;
  /** A repair was made: look at the text again now. */
  onFixed(): void;
  /** Next or previous, from the keyboard. */
  onStep(dir: 1 | -1): void;
  /** The repair's key as people read it. */
  key: string;
}
interface Shown { list: readonly Problem[]; marks: DecorationSet; /** The one whose sentence is open. */ open: Problem | null }

export const problemsSlot = new Compartment();
const found = StateEffect.define<readonly Problem[]>();
const opened = StateEffect.define<Problem | null>();

const LINE = Decoration.mark({ class: "cm-problem" });
const marksOf = (list: readonly Problem[], length: number): DecorationSet => Decoration.set(list.flatMap((p) => (p.from < p.to && p.to <= length ? [LINE.range(p.from, p.to)] : [])), true);
/** Where the caret goes for a problem: where the missing sign belongs, or where the wrong part starts. */
const placeOf = (p: Problem): number => { const [c, more] = p.fix?.changes ?? []; return c && !more && c.from === c.to ? c.from : p.from; };
const inside = (p: Problem, at: number): boolean => at >= p.from && at <= p.to;

/** The repair as one Undo step of its own. */
function mend(view: EditorView, changes: readonly Change[], cb: ProblemsCallbacks): void {
  view.dispatch({ changes: [...changes], annotations: isolateHistory.of("full"), userEvent: "input.fix", scrollIntoView: true, effects: opened.of(null) });
  cb.onFixed();
  view.focus();
}

function card(p: Problem, list: readonly Problem[], cb: ProblemsCallbacks, view: EditorView, keys: boolean): HTMLElement {
  const el = document.createElement("div");
  el.className = "ed-problem";
  const words = el.appendChild(document.createElement("p"));
  words.textContent = p.words;
  const button = (label: string, changes: readonly Change[], key?: string) => {
    const b = acts.appendChild(document.createElement("button"));
    b.type = "button";
    b.className = "btn sm";
    b.textContent = label;
    if (key) { const k = b.appendChild(document.createElement("span")); k.className = "kbd"; k.textContent = key; }
    b.addEventListener("mousedown", (e) => e.preventDefault()); // the caret and the sentence stay until the press is done
    b.addEventListener("click", () => mend(view, changes, cb));
  };
  const acts = document.createElement("div");
  acts.className = "ed-problem-acts";
  if (p.fix) button(p.fix.label, p.fix.changes, keys ? cb.key : undefined);
  const sure = list.filter((x) => x.fix);
  if (p.fix && sure.length > 1) button(`Repair all ${sure.length}`, allFixes(sure));
  if (acts.childElementCount) el.appendChild(acts);
  return el;
}
const tip = (p: Problem, list: readonly Problem[], cb: ProblemsCallbacks, keys: boolean): Tooltip => ({
  pos: keys ? placeOf(p) : p.from, ...(keys ? {} : { end: p.to }), above: false, strictSide: false, arrow: false, create: (view) => ({ dom: card(p, list, cb, view, keys) }),
});

const fieldOf = (cb: ProblemsCallbacks) => StateField.define<Shown>({
  create: () => ({ list: [], marks: Decoration.none, open: null }),
  update(value, tr) {
    let { list, marks, open } = value;
    if (tr.docChanged) {
      // Until the text is looked at again the lines move along with it; a repair worked out for the old text is not offered.
      marks = marks.map(tr.changes);
      list = list.map((p) => ({ from: tr.changes.mapPos(p.from, 1), to: tr.changes.mapPos(p.to, -1), words: p.words }));
      open = null;
    }
    for (const e of tr.effects) {
      if (e.is(found)) {
        const was = open;
        list = e.value; marks = marksOf(list, tr.state.doc.length);
        open = was ? list.find((p) => p.words === was.words && p.from === was.from) ?? null : null;
      }
      if (e.is(opened)) open = e.value;
    }
    if (open && !inside(open, tr.state.selection.main.head)) open = null;
    return list === value.list && marks === value.marks && open === value.open ? value : { list, marks, open };
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.marks),
    showTooltip.from(f, (v) => (v.open ? tip(v.open, v.list, cb, true) : null)),
  ],
});
let field: StateField<Shown> | undefined;
const shown = (state: EditorState): Shown | undefined => (field ? state.field(field, false) : undefined);

const extension = (cb: ProblemsCallbacks): Extension => {
  field ??= fieldOf(cb);
  const f = field;
  return [
    f,
    hoverTooltip((view, pos) => {
      const s = view.state.field(f, false), p = s?.list.find((x) => pos >= x.from && pos <= x.to);
      return s && p && p !== s.open ? tip(p, s.list, cb, false) : null;
    }, { hideOnChange: true }),
    Prec.high(keymap.of([
      { key: "Escape", run: (v) => { if (!shown(v.state)?.open) return false; v.dispatch({ effects: opened.of(null) }); return true; } },
      { key: "Mod-.", run: (v) => { const p = shown(v.state)?.open; if (!p?.fix) return false; mend(v, p.fix.changes, cb); return true; } },
      { key: "F8", run: () => { cb.onStep(1); return true; }, shift: () => { cb.onStep(-1); return true; } },
    ])),
    EditorView.updateListener.of((u) => { const now = u.state.field(f, false)?.open ?? null; if (now !== (u.startState.field(f, false)?.open ?? null)) cb.onShow(now?.words ?? null); }),
  ];
};

/** Mark `list` in the text, or (null) take all of this out of the buffer. */
export function showProblems(view: EditorView, list: readonly Problem[] | null, cb: ProblemsCallbacks): void {
  const now = shown(view.state);
  if (!list) { if (now) view.dispatch({ effects: problemsSlot.reconfigure([]) }); return; }
  if (!now) view.dispatch({ effects: problemsSlot.reconfigure(extension(cb)) });
  if (now?.list.length || list.length) view.dispatch({ effects: found.of(list) });
}

/** Go to the next problem from the caret (or the one before), around the end, and say what it is. */
export function goToProblem(view: EditorView, dir: 1 | -1): void {
  const s = shown(view.state);
  if (!s?.list.length) return;
  const head = view.state.selection.main.head, { list, open } = s, at = open ? list.indexOf(open) : -1;
  const next = at >= 0 ? list[(at + dir + list.length) % list.length]
    : dir > 0 ? list.find((p) => p.to >= head) ?? list[0] : [...list].reverse().find((p) => p.from <= head) ?? list[list.length - 1];
  if (next) openProblem(view, next);
}

/** What is listed for a buffer now, and the one whose sentence is open (Run and fix steps through both, ../run). */
export const problemsNow = (state: EditorState): { list: readonly Problem[]; open: Problem | null } => { const s = shown(state); return { list: s?.list ?? [], open: s?.open ?? null }; };

/** Put an open sentence away. */
export function closeProblem(view: EditorView): void {
  if (shown(view.state)?.open) view.dispatch({ effects: opened.of(null) });
}

/** Go to one of them and say what it is. */
export function openProblem(view: EditorView, p: Problem): void {
  view.dispatch({ selection: { anchor: placeOf(p) }, effects: [opened.of(p), EditorView.scrollIntoView(placeOf(p), { y: "center" })] });
  view.focus();
}
