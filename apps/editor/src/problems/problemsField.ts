// Say what is wrong in this file (Labs, `labsProblems`), the CodeMirror half: a wavy line under each problem, and the sentence
// about the one the person went to, right under its place, with its repair. The text keeps the focus, so it can be put right by
// typing. Nothing is in a buffer's setup while the lab is off (`problemsSlot` is empty). Part of the lazy editor chunk.
import { isolateHistory } from "@codemirror/commands";
import { type ChangeSet, Compartment, type EditorState, type Extension, Prec, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, hoverTooltip, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import { allFixes, type Change, type Problem } from "./list";

export interface ProblemsCallbacks {
  /** What the person is shown now, for a screen reader; null when it is put away. */
  onShow(words: string | null): void;
  /** A repair was made: look at the text again now. */
  onFixed(): void;
  /** Next or previous, from the keyboard. */
  onStep(dir: 1 | -1): void;
  /** How many are marked now: some go as the text is edited. */
  onCount?(n: number): void;
  /** The repair's key as people read it. */
  key: string;
}
interface Shown { /** What this Editor found, and what the project's checkers did (../checks); `list` is both, in the order of the text. */ own: readonly Problem[]; theirs: readonly Problem[]; list: readonly Problem[]; marks: DecorationSet; /** The one whose sentence is open. */ open: Problem | null }

export const problemsSlot = new Compartment();
const found = StateEffect.define<{ own?: readonly Problem[]; theirs?: readonly Problem[] }>();
const opened = StateEffect.define<Problem | null>();

const LINE = Decoration.mark({ class: "cm-problem" }), SOFT = Decoration.mark({ class: "cm-problem cm-problem-warning" });
const marksOf = (list: readonly Problem[], length: number): DecorationSet => Decoration.set(list.flatMap((p) => (p.from < p.to && p.to <= length ? [(p.warning ? SOFT : LINE).range(p.from, p.to)] : [])), true);
/** Both, once each: a text this Editor says can't be read is not said again by a checker. */
const both = (own: readonly Problem[], theirs: readonly Problem[], doc: Text): readonly Problem[] => {
  if (!theirs.length) return own;
  const lines = new Set(own.map((p) => doc.lineAt(Math.min(p.from, doc.length)).number));
  return [...own, ...theirs.filter((p) => !(p.syntax && lines.has(doc.lineAt(Math.min(p.from, doc.length)).number)))].sort((a, b) => a.from - b.from || a.to - b.to);
};
/** A checker's problem after an edit: along with its text, or null when what it is about was written anew. */
function followed(p: Problem, changes: ChangeSet, was: Text, now: Text): Problem | null {
  const from = changes.mapPos(p.from, 1), to = changes.mapPos(p.to, -1), line = was.lineAt(p.from);
  if (to < from || (to === from && p.to > p.from)) return null;
  if (!p.live && now.lineAt(from).text !== line.text) return null;
  if (!p.fix) return { ...p, from, to };
  // Its repair stays good as long as none of the lines it touches was.
  const a = was.lineAt(Math.min(...p.fix.changes.map((c) => c.from))).from, b = was.lineAt(Math.max(...p.fix.changes.map((c) => c.to))).to;
  const { fix, ...rest } = p;
  return changes.touchesRange(a, b) ? { ...rest, from, to } : { ...rest, from, to, fix: { ...fix, changes: fix.changes.map((c) => ({ ...c, from: changes.mapPos(c.from, 1), to: changes.mapPos(c.to, 1) })) } };
}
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
  if (p.source) { const from = el.appendChild(document.createElement("p")); from.className = "ed-problem-from"; from.textContent = p.source; }
  const button = (label: string, changes: readonly Change[], key?: string, says?: string) => {
    const b = acts.appendChild(document.createElement("button"));
    b.type = "button";
    b.className = "btn sm";
    b.textContent = label;
    if (says) b.title = says;
    if (key) { const k = b.appendChild(document.createElement("span")); k.className = "kbd"; k.textContent = key; }
    b.addEventListener("mousedown", (e) => e.preventDefault()); // the caret and the sentence stay until the press is done
    b.addEventListener("click", () => mend(view, changes, cb));
  };
  const acts = document.createElement("div");
  acts.className = "ed-problem-acts";
  if (p.fix) button(p.fix.label, p.fix.changes, keys ? cb.key : undefined, p.fix.says);
  // Of a checker's, those of the same sort: another sort is another decision.
  const sure = list.filter((x) => x.fix && x.kind === p.kind);
  if (p.fix && sure.length > 1) button(p.kind ? `Fix all ${sure.length} of these in this file` : `Repair all ${sure.length}`, allFixes(sure));
  if (acts.childElementCount) el.appendChild(acts);
  return el;
}
const tip = (p: Problem, list: readonly Problem[], cb: ProblemsCallbacks, keys: boolean): Tooltip => ({
  pos: keys ? placeOf(p) : p.from, ...(keys ? {} : { end: p.to }), above: false, strictSide: false, arrow: false, create: (view) => ({ dom: card(p, list, cb, view, keys) }),
});

const fieldOf = (cb: ProblemsCallbacks) => StateField.define<Shown>({
  create: () => ({ own: [], theirs: [], list: [], marks: Decoration.none, open: null }),
  update(value, tr) {
    let { own, theirs, list, marks, open } = value;
    if (tr.docChanged) {
      // Until the text is looked at again the lines move along with it; a repair worked out for the old text is not offered.
      own = own.map((p) => ({ from: tr.changes.mapPos(p.from, 1), to: tr.changes.mapPos(p.to, -1), words: p.words }));
      if (theirs.length) {
        theirs = theirs.flatMap((p) => followed(p, tr.changes, tr.startState.doc, tr.state.doc) ?? []);
        list = both(own, theirs, tr.state.doc); marks = marksOf(list, tr.state.doc.length);
      } else { list = own; marks = marks.map(tr.changes); }
      open = null;
    }
    for (const e of tr.effects) {
      if (e.is(found)) {
        const was = open;
        own = e.value.own ?? own; theirs = e.value.theirs ?? theirs;
        list = both(own, theirs, tr.state.doc); marks = marksOf(list, tr.state.doc.length);
        open = was ? list.find((p) => p.words === was.words && p.from === was.from) ?? null : null;
      }
      if (e.is(opened)) open = e.value;
    }
    if (open && !inside(open, tr.state.selection.main.head)) open = null;
    return list === value.list && marks === value.marks && open === value.open ? value : { own, theirs, list, marks, open };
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
    EditorView.updateListener.of((u) => {
      const now = u.state.field(f, false), was = u.startState.field(f, false);
      if ((now?.open ?? null) !== (was?.open ?? null)) cb.onShow(now?.open ? [now.open.words, now.open.source].filter(Boolean).join(". ") : null);
      if (now && now.list.length !== (was?.list.length ?? 0)) cb.onCount?.(now.list.length);
    }),
  ];
};

/** Mark what was found in the text (`own`), and by a checker (`theirs`); one left out stays as it is. Null takes all of this out of the buffer. */
export function showProblems(view: EditorView, what: { own?: readonly Problem[]; theirs?: readonly Problem[] } | null, cb: ProblemsCallbacks): void {
  const now = shown(view.state);
  if (!what) { if (now) view.dispatch({ effects: problemsSlot.reconfigure([]) }); return; }
  if (!now) view.dispatch({ effects: problemsSlot.reconfigure(extension(cb)) });
  if ((what.own && (now?.own.length || what.own.length)) || (what.theirs && (now?.theirs.length || what.theirs.length))) view.dispatch({ effects: found.of(what) });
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
