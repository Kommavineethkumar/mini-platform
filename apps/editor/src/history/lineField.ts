// See how a file got here (Labs, `labsHistory`), the CodeMirror half: the faint words after the line the caret rests on, and which
// line of the text that was asked about each line is, however much was typed since. Nothing is in a buffer's setup while the lab
// is off (`historySlot` is empty). Part of the lazy editor chunk, so it stays small: what the words say is worked out elsewhere.
import { isolateHistory } from "@codemirror/commands";
import { type ChangeDesc, Compartment, type EditorState, type Extension, StateEffect, StateField, type Text, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { changesBetween } from "../changes/model";

export interface HistoryCallbacks {
  /** The caret has rested, with the keyboard in the text and nothing selected. */
  onRest(view: EditorView): void;
  /** The words were pressed. */
  onPress(view: EditorView): void;
}

export const historySlot = new Compartment();

/** Edits since, each on top of the one before. They are put together only when somebody asks, so a key costs next to nothing. */
interface Trail { desc: ChangeDesc | null; prev: Trail | null }
const NO_EDITS: Trail = { desc: null, prev: null };
function together(t: Trail): ChangeDesc | null {
  if (!t.prev) return t.desc;
  const steps: ChangeDesc[] = [];
  for (let x: Trail | null = t; x; x = x.prev) if (x.desc) steps.push(x.desc);
  const all = steps.reduceRight<ChangeDesc | null>((sum, d) => (sum ? sum.composeDesc(d) : d), null);
  t.desc = all; t.prev = null; // the same meaning, said shorter
  return all;
}

/** A text git was asked about, and what was typed since. `T`: what the asker keeps with it. */
interface Known { key: unknown; doc: Text; told: unknown; edits: Trail }
interface Words { pos: number; text: string; title: string }
interface Value { known: Known | null; asked: Known | null; words: Words | null }

const ask = StateEffect.define<unknown>(), tell = StateEffect.define<{ key: unknown; told: unknown }>(), say = StateEffect.define<Words | null>(), forget = StateEffect.define<null>();

/** Another text in place of all of it, as when the file is read again from disk: git is asked about that one anew. */
const replaced = (tr: Transaction): boolean => { let all = false; tr.changes.iterChangedRanges((fromA, toA) => { all = fromA === 0 && toA > 0 && toA === tr.startState.doc.length; }); return all; };

const field = StateField.define<Value>({
  create: () => ({ known: null, asked: null, words: null }),
  update(v, tr) {
    let next = v;
    if (tr.docChanged && replaced(tr)) next = { known: null, asked: null, words: null };
    else if (tr.docChanged) {
      const on = (k: Known | null): Known | null => k && { ...k, edits: { desc: tr.changes.desc, prev: k.edits } };
      next = { known: on(v.known), asked: on(v.asked), words: null };
    } else if (tr.selection && v.words) {
      const m = tr.state.selection.main;
      if (!m.empty || tr.state.selection.ranges.length > 1 || tr.state.doc.lineAt(m.head).to !== v.words.pos) next = { ...v, words: null };
    }
    for (const e of tr.effects) {
      if (e.is(ask)) next = { ...next, asked: { key: e.value, doc: tr.state.doc, told: undefined, edits: NO_EDITS } };
      else if (e.is(tell)) { const a = next.asked; if (a && a.key === e.value.key) next = { ...next, known: { ...a, told: e.value.told }, asked: null }; }
      else if (e.is(say)) next = { ...next, words: e.value };
      else if (e.is(forget)) next = { known: null, asked: null, words: null };
    }
    return next;
  },
  provide: (f) => EditorView.decorations.from(f, (v): DecorationSet => (v.words ? Decoration.set([Decoration.widget({ widget: new WhoWords(v.words.text, v.words.title), side: 1 }).range(v.words.pos)]) : Decoration.none)),
});

/** Where line `n` of the text now was in the text that was asked about: null when it was typed or changed since. */
function lineThen(state: EditorState, k: Known, n: number): number | null {
  const edits = together(k.edits);
  if (n < 1 || n > state.doc.lines) return null;
  if (!edits || edits.empty) return n <= k.doc.lines ? n : null;
  const { from, to, text } = state.doc.line(n);
  let shift = 0, at: number | null = null, done = false;
  edits.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (done || fromB > to) return;
    // Before this line: it only moved. Lines taken out right above it end where it begins.
    if (toB < from || (toB === from && (toB === fromB || from !== to))) { shift = toA - toB; return; }
    if (toB === from && fromB < toB) {
      // An empty line right after what was put in: the old one, moved down, or a new one, if the break came after some text.
      if (k.doc.lineAt(fromA).from === fromA) { shift = toA - toB; return; }
      done = true; return;
    }
    done = true;
    // The whole line is part of what was put in. Taken out and put back the same, as Undo does, it is still the old one.
    if (toB > fromB && toB >= to && (fromB < from || (fromB === from && from !== to))) at = toA - fromA === toB - fromB ? fromA + (from - fromB) : null;
    else at = from + shift; // something in it, or after it: the texts say whether it reads the same
  });
  const pos = done ? at : from + shift;
  if (pos === null || pos < 0 || pos > k.doc.length) return null;
  const was = k.doc.lineAt(pos);
  return was.text === text ? was.number : null;
}

/** About to ask git about the text as it stands: what comes back is about these lines, however the text moves on. */
export function historyAsked(view: EditorView, key: unknown): void { if (view.state.field(field, false)) view.dispatch({ effects: ask.of(key) }); }
export function historyTold(view: EditorView, key: unknown, told: unknown): void { if (view.state.field(field, false)?.asked?.key === key) view.dispatch({ effects: tell.of({ key, told }) }); }
/** What git said of this text, and which of its lines the line `n` is (null: typed since). Null when nothing is known yet. */
export function historyOf(view: EditorView, n: number): { told: unknown; line: number | null } | null {
  const k = view.state.field(field, false)?.known;
  return k ? { told: k.told, line: lineThen(view.state, k, n) } : null;
}
/** The words after line `n`, if the caret is still on it; null takes them away. */
export function historySays(view: EditorView, n: number, words: { text: string; title: string } | null): void {
  const v = view.state.field(field, false), m = view.state.selection.main;
  if (!v) return;
  if (!words) { if (v.words) view.dispatch({ effects: say.of(null) }); return; }
  const line = view.state.doc.lineAt(m.head);
  if (!m.empty || line.number !== n || (v.words?.pos === line.to && v.words.text === words.text)) return;
  view.dispatch({ effects: say.of({ pos: line.to, ...words }) });
}
export const historyWordsUp = (view: EditorView): boolean => !!view.state.field(field, false)?.words;

/** After a move, and after a key: long enough that nothing shows up while somebody is on the way or in the middle of a word. */
const REST_MS = 450, TYPED_MS = 1_600;
/** Less room than this to the edge, and the words would say too little to be of use. */
const LEAST = 90;

class WhoWords extends WidgetType {
  constructor(readonly text: string, readonly title: string) { super(); }
  override eq(o: WhoWords): boolean { return o.text === this.text && o.title === this.title; }
  // Hidden from a screen reader: read out, it would pass for code. The same is a key away.
  override toDOM(): HTMLElement {
    const at = document.createElement("span"), b = at.appendChild(document.createElement("button"));
    at.className = "cm-who"; at.setAttribute("aria-hidden", "true");
    b.type = "button"; b.tabIndex = -1; b.className = "cm-who-words"; b.textContent = this.text; b.title = this.title;
    return at;
  }
  override ignoreEvent(): boolean { return false; } // its press is handled below, ahead of the text's own
}

const extension = (cb: HistoryCallbacks): Extension => [
  field,
  ViewPlugin.fromClass(class {
    timer: ReturnType<typeof setTimeout> | undefined;
    typed = false;
    readonly fit = { key: this, read: (view: EditorView) => this.room(view), write: (room: number | null, view: EditorView) => this.place(room, view) };
    constructor(readonly view: EditorView) { this.wait(); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.focusChanged) { this.typed = u.docChanged || (this.typed && !u.selectionSet); this.wait(); }
      if (u.state.field(field).words && (u.geometryChanged || u.startState.field(field).words !== u.state.field(field).words)) u.view.requestMeasure(this.fit);
    }
    wait() {
      clearTimeout(this.timer);
      const s = this.view.state.selection;
      if (!s.main.empty || s.ranges.length > 1) return;
      this.timer = setTimeout(() => { if (this.view.hasFocus && !this.view.composing) { this.typed = false; cb.onRest(this.view); } }, this.typed ? TYPED_MS : REST_MS);
    }
    /** How much of the text's own width is left after the line. The words take no more, so they never make the text wider. */
    room(view: EditorView): number | null {
      const el = view.contentDOM.querySelector<HTMLElement>(".cm-who-words");
      return el && view.scrollDOM.getBoundingClientRect().left + view.scrollDOM.clientLeft + view.scrollDOM.clientWidth - el.getBoundingClientRect().left - 8;
    }
    place(room: number | null, view: EditorView) {
      const b = view.contentDOM.querySelector<HTMLElement>(".cm-who-words");
      if (!b || room === null) return;
      b.style.maxWidth = `${Math.max(0, Math.floor(room))}px`;
      b.style.visibility = room < LEAST ? "hidden" : "";
    }
    destroy() { clearTimeout(this.timer); }
  }, { eventObservers: { scroll() { if (this.view.state.field(field).words) this.view.requestMeasure(this.fit); } } }),
  EditorView.domEventHandlers({
    // Not a place to put the caret, and the text keeps the keyboard.
    mousedown: (e) => { if (!(e.target instanceof Element) || !e.target.closest(".cm-who")) return false; e.preventDefault(); return true; },
    click: (e, view) => { if (!(e.target instanceof Element) || !e.target.closest(".cm-who")) return false; e.preventDefault(); cb.onPress(view); return true; },
  }),
];

/** Put this feature into the buffer in front, or (null) take all of it out. */
export function historyIn(view: EditorView, cb: HistoryCallbacks | null): void {
  const now = view.state.field(field, false) !== undefined;
  if (cb ? now : !now) return;
  view.dispatch({ effects: historySlot.reconfigure(cb ? extension(cb) : []) });
}
export function historyForgets(view: EditorView): void { if (view.state.field(field, false)?.known) view.dispatch({ effects: forget.of(null) }); }

/**
 * Give the open file other lines, as one Undo step of its own and only where they differ, so the caret, the marks and what is
 * known of the other lines stay. False when it reads like that already.
 */
export function putLines(view: EditorView, lines: readonly string[]): boolean {
  const doc = view.state.doc, now = doc.toJSON(), changes = changesBetween(now, lines).map((c) => {
    // `was` is the text now, `now` the one wanted.
    const text = lines.slice(c.now - 1, c.nowTo).join("\n");
    if (c.wasTo < c.was) return c.was > doc.lines ? { from: doc.length, insert: `\n${text}` } : { from: doc.line(c.was).from, insert: `${text}\n` };
    const from = doc.line(c.was).from, to = doc.line(c.wasTo).to;
    if (c.nowTo >= c.now) return { from, to, insert: text };
    return to < doc.length ? { from, to: to + 1 } : { from: Math.max(0, from - 1), to };
  });
  if (!changes.length) return false;
  const first = changes[0]?.from ?? 0;
  view.dispatch({ changes, annotations: isolateHistory.of("full"), userEvent: "input.putback", effects: EditorView.scrollIntoView(first, { y: "center" }) });
  return true;
}
