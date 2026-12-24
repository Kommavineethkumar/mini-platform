// Errors named by something outside the Editor, in the code: a wavy line under each place, a dot beside its line number, and what is
// wrong there on hover, or under it once the person went to it (F8). The marks move with their lines; one whose own line was edited
// goes, because what named it says nothing about the new line. Nothing is in a buffer's setup while there is nothing to show (its
// `slot` is empty). Each source of errors has its own (the page being built, ../site/siteField; the last run has marks that know of a run started here, ./runErrorsField).
import { Compartment, type EditorState, type Extension, RangeSet, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, GutterMarker, gutterLineClass, hoverTooltip, keymap, showTooltip, type Tooltip } from "@codemirror/view";

/** `i`: which of the run's errors it is. `line`: where it stands in this text now. */
export interface RunMark { i: number; line: number; column?: number; words: string; warning: boolean }
interface Placed { i: number; from: number; to: number; words: string; warning: boolean }
interface Shown { run: string; list: readonly Placed[]; marks: DecorationSet; dots: RangeSet<GutterMarker>; open: Placed | null }
export interface RunCallbacks {
  /** Next or previous, from the keyboard: whether there is one to go to. */
  onStep(dir: 1 | -1): boolean;
  /** Their lines were edited. */
  onGone(run: string, which: readonly number[]): void;
  /** What the person is shown now, for a screen reader. */
  onShow(words: string | null): void;
}

class Dot extends GutterMarker { constructor(override readonly elementClass: string) { super(); } override eq(o: Dot): boolean { return o.elementClass === this.elementClass; } }
const DOT = new Dot("cm-lastrun-error"), QUIET = new Dot("cm-lastrun-error cm-lastrun-warning");
const LINE = Decoration.mark({ class: "cm-lastrun-mark" }), SOFT = Decoration.mark({ class: "cm-lastrun-mark cm-lastrun-warning" });

/** Under the word (or the text in quotes) the column points at; under the whole line when there is no column, or it is past the end. */
function placeIn(doc: Text, m: RunMark): Placed | null {
  if (m.line > doc.lines) return null;
  const l = doc.line(m.line), lead = /^\s*/.exec(l.text)?.[0].length ?? 0, at = (m.column ?? 0) - 1;
  const { i, words, warning } = m;
  if (at < 0 || at >= l.length) return { i, words, warning, from: l.from + Math.min(lead, l.length), to: l.from + l.text.trimEnd().length };
  return { i, words, warning, from: l.from + at, to: l.from + at + (/^(?:[\p{L}\p{N}_$]+|(["'`])(?:(?!\1).)*\1|.)/u.exec(l.text.slice(at))?.[0].length ?? 1) };
}
function drawn(doc: Text, run: string, list: readonly Placed[], open: Placed | null): Shown {
  const dots = new Map<number, Dot>();
  for (const p of list) { const at = doc.lineAt(p.from).from; if (!p.warning || !dots.has(at)) dots.set(at, p.warning ? QUIET : DOT); }
  return {
    run, list, open,
    marks: Decoration.set(list.flatMap((p) => (p.from < p.to ? [(p.warning ? SOFT : LINE).range(p.from, p.to)] : [])), true),
    dots: RangeSet.of([...dots].map(([at, dot]) => dot.range(at)), true),
  };
}

/**
 * `origin` says where an error (or a warning) is from, in the small line of its card. `others`: how many places F8 goes to for
 * something else in this text (../run/stops); it is theirs while there is one.
 */
export function errorField(origin: (warning: boolean) => string, others: (view: EditorView) => number) {
  const slot = new Compartment();
  const put = StateEffect.define<{ run: string; list: readonly Placed[] }>();
  const opened = StateEffect.define<Placed | null>();

  const card = (p: Placed): HTMLElement => {
    const el = document.createElement("div");
    el.className = "ed-problem";
    const words = el.appendChild(document.createElement("p")), from = el.appendChild(document.createElement("p"));
    words.textContent = p.words;
    from.className = "ed-lastrun-from";
    from.textContent = origin(p.warning);
    return el;
  };
  const tip = (p: Placed, hover: boolean): Tooltip => ({ pos: p.from, ...(hover ? { end: p.to } : {}), above: false, strictSide: false, arrow: false, create: () => ({ dom: card(p) }) });
  const inside = (p: Placed, at: number) => at >= p.from && at <= p.to;

  const field = StateField.define<Shown>({
    create: () => ({ run: "", list: [], marks: Decoration.none, dots: RangeSet.empty, open: null }),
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
      }
      return v.open && !inside(v.open, tr.state.selection.main.head) ? { ...v, open: null } : v;
    },
    provide: (f) => [
      EditorView.decorations.from(f, (v) => v.marks),
      gutterLineClass.from(f, (v) => v.dots),
      showTooltip.from(f, (v) => (v.open ? tip(v.open, false) : null)),
    ],
  });
  const shown = (state: EditorState): Shown | undefined => state.field(field, false);

  const extension = (cb: RunCallbacks): Extension => [
    field,
    hoverTooltip((view, pos) => {
      const s = shown(view.state), p = s?.list.find((x) => inside(x, pos));
      return p && p !== s?.open ? tip(p, true) : null;
    }, { hideOnChange: true }),
    keymap.of([
      { key: "Escape", run: (v) => { if (!shown(v.state)?.open) return false; v.dispatch({ effects: opened.of(null) }); return true; } },
      { key: "F8", run: (v) => others(v) === 0 && cb.onStep(1), shift: (v) => others(v) === 0 && cb.onStep(-1) },
    ]),
    EditorView.updateListener.of((u) => {
      const was = shown(u.startState), now = shown(u.state);
      if (!was || !now) return;
      if (u.docChanged && was.run === now.run && now.list.length < was.list.length) cb.onGone(now.run, was.list.filter((p) => !now.list.some((q) => q.i === p.i)).map((p) => p.i));
      if ((was.open?.words ?? null) !== (now.open?.words ?? null)) cb.onShow(now.open?.words ?? null);
    }),
  ];

  /** Which run this buffer shows, null when none. */
  const shownRun = (view: EditorView): string | null => shown(view.state)?.run ?? null;

  /** Show the marks of a run in place of the last one's, or (null) take all of this out of the buffer. */
  function show(view: EditorView, run: { id: string; marks: readonly RunMark[] } | null, cb: RunCallbacks): void {
    if (!run) { if (shown(view.state)) view.dispatch({ effects: slot.reconfigure([]) }); return; }
    if (!shown(view.state)) view.dispatch({ effects: slot.reconfigure(extension(cb)) });
    view.dispatch({ effects: put.of({ run: run.id, list: run.marks.flatMap((m) => placeIn(view.state.doc, m) ?? []) }) });
  }

  /** Where the person is among the marks here: the one that is open, else the one the caret is before. `null`: none is marked here. */
  function place(view: EditorView): { open: number | null; after: number | null; before: number | null } | null {
    const s = shown(view.state), head = view.state.selection.main.head;
    if (!s?.list.length) return null;
    return { open: s.open?.i ?? null, after: s.list.find((p) => p.to >= head)?.i ?? null, before: [...s.list].reverse().find((p) => p.from <= head)?.i ?? null };
  }

  /** Go to one and say what it is. False when its line was edited since, or it is not in this file. */
  function goTo(view: EditorView, i: number): boolean {
    const p = shown(view.state)?.list.find((x) => x.i === i);
    if (!p) return false;
    view.dispatch({ selection: { anchor: p.from }, effects: [opened.of(p), EditorView.scrollIntoView(p.from, { y: "center" })] });
    view.focus();
    return true;
  }

  /** The card over the text goes: another file is about to take this one's place. */
  const close = (view: EditorView): void => { if (shown(view.state)?.open) view.dispatch({ effects: opened.of(null) }); };

  return { slot, shown: shownRun, show, place, goTo, close };
}
export type ErrorField = Omit<ReturnType<typeof errorField>, "slot">;
