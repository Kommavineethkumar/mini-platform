// Settle merge conflicts, the CodeMirror half: in place of git's marker lines, each side's name in plain words with the buttons
// that keep it, over a tint of its lines. The marker line itself shows again beside them while the caret is on it, so it can be
// edited by hand. A choice is one ordinary edit with an Undo step of its own; nothing is saved. Loaded the first time a text
// holds a conflict. Only the lines on screen are drawn, and the text is read again only when an edit touched a marker.
import { isolateHistory } from "@codemirror/commands";
import { type EditorState, type Extension, Prec, RangeSetBuilder, StateEffect, StateField, type Text, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { BASE_WORDS, type Conflict, findConflicts, type Keep, markerOf, settled, sideWords, stepTo, UNSURE_NAME, UNSURE_WORDS } from "./find";
import "./conflicts.css";

export interface ConflictCallbacks {
  /** How many are left after an edit. `byHand`: it was the person's own, not the file read again from disk. */
  onCount(view: EditorView, count: number, byHand: boolean): void;
}
interface Found { list: readonly Conflict[]; branch: string | null }

const branchIs = StateEffect.define<string | null>();
/** More lines than this in one edit: reading the whole text again costs no more than looking at them twice. */
const MANY = 2000;

const holdsMarker = (doc: Text, from: number, to: number): boolean => {
  const first = doc.lineAt(from).number, last = doc.lineAt(to).number;
  if (last - first > MANY) return true;
  for (let n = first; n <= last; n++) if (markerOf(doc.line(n).text)) return true;
  return false;
};
const found = StateField.define<Found>({
  create: (state) => ({ list: findConflicts(state.doc), branch: null }),
  update(value, tr) {
    let { list, branch } = value;
    for (const e of tr.effects) if (e.is(branchIs)) branch = e.value;
    if (tr.docChanged) {
      let read = false;
      tr.changes.iterChangedRanges((fromA, toA, fromB, toB) => { read ||= holdsMarker(tr.startState.doc, fromA, toA) || holdsMarker(tr.state.doc, fromB, toB); });
      const at = (n: number) => tr.changes.mapPos(n, 1);
      list = read ? findConflicts(tr.state.doc) : list.map((c) => ({ ...c, from: at(c.from), mid: at(c.mid), end: at(c.end), to: tr.changes.mapPos(c.to, -1), ...(c.base === undefined ? {} : { base: at(c.base) }) }));
    }
    return list === value.list && branch === value.branch ? value : { list, branch };
  },
});

/** The conflicts in the text now; undefined while this is not in the buffer. */
export const conflictsIn = (state: EditorState): readonly Conflict[] | undefined => state.field(found, false)?.list;

/** `from`: go on from here, not from the caret. */
export function goToConflict(view: EditorView, dir: 1 | -1, from = view.state.selection.main.head): boolean {
  const list = conflictsIn(view.state) ?? [], c = list[stepTo(list, from, dir)];
  if (!c) return false;
  // On the first line under its name, so the name stays as it is.
  const under = view.state.doc.lineAt(c.from).to + 1;
  view.dispatch({ selection: { anchor: Math.min(under, view.state.doc.length) }, effects: EditorView.scrollIntoView(c.from, { y: "start", yMargin: 80 }) });
  view.focus();
  return true;
}

function choose(view: EditorView, from: number, keep: Keep): void {
  const c = conflictsIn(view.state)?.find((x) => x.from === from), { doc } = view.state;
  if (!c || c.unsure || view.state.readOnly) return;
  const change = settled(c, keep, (a, b) => doc.sliceString(a, b), doc.length);
  view.dispatch({ changes: change, selection: { anchor: Math.min(c.from, doc.length - (change.to - change.from) + change.insert.length) }, annotations: isolateHistory.of("full"), userEvent: "input.conflict" });
  view.focus();
}

const CHEVRON = { up: "m6 15 6-6 6 6", down: "m6 9 6 6 6-6" };
/** A side's name with its buttons. The button of the other side is at its own name. */
class Bar extends WidgetType {
  constructor(readonly part: "ours" | "base" | "theirs" | "end", readonly words: string, readonly from: number, readonly at: number, readonly of: number, readonly unsure: boolean) { super(); }
  override eq(o: Bar): boolean { return o.part === this.part && o.words === this.words && o.from === this.from && o.at === this.at && o.of === this.of && o.unsure === this.unsure; }
  override toDOM(view: EditorView): HTMLElement {
    const el = document.createElement("span"), name = document.createElement("span");
    el.className = `cm-conflict-bar ${this.part}`;
    el.contentEditable = "false";
    name.className = "cm-conflict-name";
    name.textContent = this.words;
    name.title = this.words;
    el.append(name);
    if (this.part === "base" || this.part === "end") return el;
    el.setAttribute("role", "group");
    el.setAttribute("aria-label", `Conflict ${this.at} of ${this.of}: ${this.words}`);
    const button = (words: string, title: string, press: () => void, icon?: keyof typeof CHEVRON) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = icon ? "btn sm ghost icon" : "btn sm";
      if (icon) { b.setAttribute("aria-label", words); b.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${CHEVRON[icon]}"/></svg>`; }
      else b.textContent = words;
      b.title = title;
      b.addEventListener("mousedown", (e) => e.preventDefault()); // the caret stays until the press is done
      b.addEventListener("click", press);
      el.append(b);
    };
    const keep = (words: string, title: string, which: Keep) => button(words, title, () => choose(view, this.from, which));
    if (this.unsure) { const why = document.createElement("span"); why.className = "cm-conflict-why"; why.textContent = UNSURE_WORDS; el.append(why); }
    else if (this.part === "theirs") keep("Keep incoming", "Keep these lines, and take out the ones above", "theirs");
    else { keep("Keep this", "Keep these lines, and take out the ones coming in", "ours"); keep("Keep both", "Keep these lines, and the ones coming in after them", "both"); }
    if (this.part === "ours" && this.of > 1) {
      const step = (dir: 1 | -1) => () => { goToConflict(view, dir, this.from); };
      button("Previous conflict", "Previous conflict (Shift+F8)", step(-1), "up");
      button("Next conflict", "Next conflict (F8)", step(1), "down");
    }
    return el;
  }
  // Its own buttons take the press; a press beside them puts the caret on the line.
  override ignoreEvent(e: Event): boolean { return e.target instanceof Element && !!e.target.closest("button"); }
}

const line = (name: string) => Decoration.line({ class: `cm-conflict ${name}` });
const TINT = { ours: line("ours"), base: line("base"), theirs: line("theirs"), end: line("end"), unsure: line("unsure") };
const RAW = Decoration.mark({ class: "cm-conflict-raw" });

function draw(view: EditorView): DecorationSet {
  const { list, branch } = view.state.field(found), out = new RangeSetBuilder<Decoration>(), { doc, selection } = view.state;
  if (!list.length) return Decoration.none;
  let i = 0, done = -1;
  for (const { from, to } of view.visibleRanges) {
    for (let at = Math.max(from, done + 1); at <= to;) {
      while (list[i] && (list[i] as Conflict).to < at) i++;
      const c = list[i];
      if (!c || c.from > to) break;
      if (c.from > at) { at = c.from; continue; }
      const l = doc.lineAt(at), part = l.from >= c.end ? "end" : l.from >= c.mid ? "theirs" : c.base !== undefined && l.from >= c.base ? "base" : "ours";
      const tint = TINT[c.unsure && part !== "end" ? "unsure" : part];
      out.add(l.from, l.from, tint);
      if (l.from === c.from || (!c.unsure && (l.from === c.base || l.from === c.mid || l.from === c.end))) {
        const words = c.unsure ? UNSURE_NAME : part === "ours" ? sideWords("ours", c.ours, branch) : part === "theirs" ? sideWords("theirs", c.theirs, branch) : part === "base" ? BASE_WORDS : `End of conflict ${i + 1} of ${list.length}`;
        const bar = new Bar(part, words, c.from, i + 1, list.length, !!c.unsure);
        if (!c.unsure && !selection.ranges.some((r) => r.from <= l.to && r.to >= l.from)) out.add(l.from, l.to, Decoration.replace({ widget: bar }));
        else { out.add(l.from, l.from, Decoration.widget({ widget: bar, side: -1 })); out.add(l.from, l.to, RAW); }
      }
      done = l.to;
      at = l.to + 1;
    }
  }
  return out.finish();
}
const drawn = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = draw(view); this.room(view); }
  update(u: ViewUpdate) {
    if (u.docChanged || u.viewportChanged || u.selectionSet || u.startState.field(found, false) !== u.state.field(found)) this.decorations = draw(u.view);
    if (u.geometryChanged) this.room(u.view);
  }
  /** A name with its buttons is as wide as the pane at most, however long the lines of code are, and stays put when they are scrolled. */
  room(view: EditorView) {
    view.requestMeasure({
      key: "conflict-room",
      read: () => ({ left: view.scrollDOM.querySelector<HTMLElement>(".cm-gutters")?.offsetWidth ?? 0, all: view.scrollDOM.clientWidth }),
      write: ({ left, all }) => { view.scrollDOM.style.setProperty("--conflict-left", `${left}px`); view.scrollDOM.style.setProperty("--conflict-room", `${Math.max(0, all - left)}px`); },
    });
  }
}, { decorations: (p) => p.decorations });

/** All of it for one buffer. */
export const conflicts = (cb: ConflictCallbacks): Extension => [
  found, drawn,
  // Before the other places F8 goes to (problems, the last run): most of those are only there because of the markers.
  Prec.high(keymap.of([{ key: "F8", run: (v) => goToConflict(v, 1), shift: (v) => goToConflict(v, -1) }])),
  EditorView.updateListener.of((u) => {
    if (!u.docChanged) return;
    const was = conflictsIn(u.startState)?.length ?? 0, now = conflictsIn(u.state)?.length ?? 0;
    if (was !== now) cb.onCount(u.view, now, u.transactions.some((tr) => tr.docChanged && tr.annotation(Transaction.addToHistory) !== false));
  }),
];
/** The branch the person is on, once git has said it. */
export function nameBranch(view: EditorView, branch: string | null): void {
  const now = view.state.field(found, false);
  if (now && now.branch !== branch) view.dispatch({ effects: branchIs.of(branch) });
}
