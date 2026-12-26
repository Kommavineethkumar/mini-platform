// Colours in code, the CodeMirror half: a swatch before each one in sight, and the one that the picker holds. While it is held
// each colour tried is really in the text, but none of them is a step to undo; letting go makes the way from the first to the
// last one single step. A swatch is drawn for the eye: by key and to a screen reader the colour itself is what is opened.
import { isolateHistory } from "@codemirror/commands";
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, Facet, RangeSetBuilder, StateEffect, StateField, Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import type { Lang } from "../langs/names";
import { hexOf } from "./colour";
import { coloursIn, type Found, type Part } from "./find";
import "./colours.css";

export interface ColourCallbacks { onPress(view: EditorView, found: Found): void }
/** One whole file is looked through for its habits and its own colours up to here. */
export const WHOLE_MAX = 300_000;
/** Lines around what is in sight that are read with it. */
const LINE_MAX = 20_000;

const langOf = Facet.define<Lang, Lang>({ combine: (v) => v[0] ?? null });
export const colourLang = (state: EditorState): Lang => state.facet(langOf);

function partAt(state: EditorState, pos: number): Part {
  const tree = syntaxTree(state);
  if (tree.length < pos) return "unknown";
  for (let n: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, 1); n; n = n.parent) {
    if (/comment/i.test(n.name)) return "comment";
    if (/^PropertyName$/.test(n.name)) return "code";
    if (/string|template|quasi|AttributeValue/i.test(n.name)) return "string";
    if (/^(?:Interpolation|JSXExpressionContainer)$/.test(n.name)) return "code";
  }
  return "unknown";
}
/** The colours between two places, looked at with what stands around them. */
export const coloursAt = (state: EditorState, from: number, to: number): Found[] => {
  const text = state.doc.length <= WHOLE_MAX ? state.doc.toString() : null, lang = colourLang(state), part = (p: number) => partAt(state, p);
  if (text !== null) return coloursIn(text, lang, { from, to }, part);
  // Of a very long file only the neighbourhood is read.
  const start = Math.max(0, from - LINE_MAX), end = Math.min(state.doc.length, to + LINE_MAX);
  return coloursIn(state.sliceDoc(start, end), lang, { from: from - start, to: to - start }, (p) => part(p + start)).map((f) => ({ ...f, from: f.from + start, to: f.to + start }));
};

class Swatch extends WidgetType {
  constructor(private readonly hex: string, private readonly held: boolean) { super(); }
  override eq(o: Swatch): boolean { return o.hex === this.hex && o.held === this.held; }
  override toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = `cm-colour${this.held ? " held" : ""}`;
    el.setAttribute("aria-hidden", "true");
    el.title = "Change this colour";
    el.style.setProperty("--c", this.hex);
    return el;
  }
  override updateDOM(el: HTMLElement): boolean { el.style.setProperty("--c", this.hex); el.classList.toggle("held", this.held); return true; }
  override ignoreEvent(): boolean { return false; }
}

// ---------------------------------------------------------------- the one that is held

interface Held { from: number; to: number; /** What stands there, as written from here. */ text: string; was: string }
const hold = StateEffect.define<Held | null>({ map: (v, m) => v && { ...v, from: m.mapPos(v.from, 1), to: m.mapPos(v.to, -1) } });
const heldField = StateField.define<Held | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(hold)) return e.value;
    if (!v || !tr.docChanged) return v;
    const from = tr.changes.mapPos(v.from, 1), to = tr.changes.mapPos(v.to, -1);
    // Something else wrote into it, or the file was read again: it is let go, and what stands there stays.
    return to > from && tr.state.sliceDoc(from, to) === v.text ? { ...v, from, to } : null;
  },
  provide: (f) => EditorView.decorations.from(f, (v) => (v && v.to > v.from ? Decoration.set(Decoration.mark({ class: "cm-colour-now" }).range(v.from, v.to)) : Decoration.none)),
});
export const heldNow = (state: EditorState): Held | null => state.field(heldField, false) ?? null;
export function holdColour(view: EditorView, found: Pick<Found, "from" | "to" | "text">): boolean {
  if (view.state.readOnly || view.state.field(heldField, false) === undefined || view.state.sliceDoc(found.from, found.to) !== found.text) return false;
  view.dispatch({ effects: hold.of({ from: found.from, to: found.to, text: found.text, was: found.text }) });
  return true;
}
/** Try a colour: it is in the text, and not yet a step to undo. False when it is not held any more. */
export function tryColour(view: EditorView, text: string): boolean {
  const h = heldNow(view.state);
  if (!h) return false;
  if (text === h.text) return true;
  view.dispatch({ changes: { from: h.from, to: h.to, insert: text }, effects: hold.of({ ...h, to: h.from + text.length, text }), annotations: Transaction.addToHistory.of(false), userEvent: "input.colour" });
  return heldNow(view.state)?.text === text;
}
/** Let it go: with the colour it has now, as one step to undo, or with the one it had. */
export function leaveColour(view: EditorView, keep: boolean): void {
  const h = heldNow(view.state);
  if (!h) return;
  if (h.text === h.was) { view.dispatch({ effects: hold.of(null) }); return; }
  const back = view.state.update({ changes: { from: h.from, to: h.to, insert: h.was }, effects: hold.of(null), annotations: Transaction.addToHistory.of(false) });
  if (!keep) { view.dispatch(back); return; }
  view.dispatch([back, back.state.update({ changes: { from: h.from, to: h.from + h.was.length, insert: h.text }, annotations: isolateHistory.of("full"), userEvent: "input.colour" })]);
}

// ---------------------------------------------------------------- the swatches

class Swatches {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = this.draw(view); }
  update(u: ViewUpdate): void {
    if (u.docChanged || u.viewportChanged || heldNow(u.state) !== heldNow(u.startState) || syntaxTree(u.state) !== syntaxTree(u.startState)) this.decorations = this.draw(u.view);
  }
  private draw({ state, visibleRanges }: EditorView): DecorationSet {
    const out = new RangeSetBuilder<Decoration>(), held = heldNow(state)?.from ?? -1;
    let last = -1;
    for (const { from, to } of visibleRanges) for (const c of coloursAt(state, from, to)) {
      if (c.from <= last) continue;
      last = c.from;
      out.add(c.from, c.from, Decoration.widget({ widget: new Swatch(hexOf(c.colour), c.from === held), side: 1 }));
    }
    return out.finish();
  }
}

/** The colour the caret is in or beside, else the nearest one on its line, else the next in the file. */
export function nearestColour(state: EditorState): Found | null {
  const at = state.selection.main.head, line = state.doc.lineAt(at), here = coloursAt(state, line.from, line.to);
  const far = (c: Found) => (at < c.from ? c.from - at : at > c.to ? at - c.to : 0);
  const near = here.reduce<Found | null>((best, c) => (!best || far(c) < far(best) ? c : best), null);
  if (near) return near;
  const rest = coloursAt(state, line.to, Math.min(state.doc.length, line.to + WHOLE_MAX));
  return rest[0] ?? null;
}

export const coloursExtension = (lang: Lang, cb: ColourCallbacks): Extension => [
  langOf.of(lang), heldField,
  ViewPlugin.fromClass(Swatches, { decorations: (p) => p.decorations }),
  EditorView.domEventHandlers({
    mousedown(e, view) {
      const el = e.button === 0 && e.target instanceof HTMLElement ? e.target.closest(".cm-colour") : null;
      if (!el) return false;
      e.preventDefault();
      const pos = view.posAtDOM(el), line = view.state.doc.lineAt(pos), found = coloursAt(view.state, line.from, line.to).find((c) => c.from === pos);
      if (found) cb.onPress(view, found);
      return true;
    },
  }),
];
